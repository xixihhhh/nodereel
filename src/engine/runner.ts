/**
 * Parallel Topological DAG Execution Engine with SHA-256 Content-Addressed Caching (CAS),
 * per-node retry/backoff/timeout, partial re-execution (`fromNodeId`), conditional branch
 * skipping, subgraph execution, live events, and CSV/JSON Batch Matrix Fan-Out + Resume.
 * 100% browser-safe (zero Node built-ins).
 */

import type {
  AiClient,
  ComfyClient,
  ArtifactValue,
  ArtifactPreview,
  ArtifactWriter,
  BatchMatrixJobResult,
  BatchMatrixRecord,
  BatchVariant,
  MediaExecutor,
  NodeDefinition,
  NodeRunRecord,
  RunEvent,
  RunRecord,
  WorkflowDocument,
  WorkflowEdge,
  WorkflowNode,
} from "../types/graph.js";
import { type CasStore, MemoryCasStore, estimateOutputsByteSize } from "./cas-memory.js";
import { collectDownstream, expandSubgraphs, validateWorkflow } from "./dag.js";
import { canonicalStringify, computeCasKey, sha256Hex, verifyStoredFiles } from "./hash.js";
import { interpolateTemplate, parseCsvRows } from "../nodes/helpers.js";
import { captureSnapshot } from "./snapshots.js";
import { NODE_REGISTRY } from "../nodes/registry.js";

export interface ExecuteWorkflowOptions {
  runId?: string;
  cas?: CasStore;
  registry?: Map<string, NodeDefinition>;
  dryRun?: boolean;
  mode?: "local" | "browser";
  maxConcurrency?: number;
  fromNodeId?: string;
  forceRecompute?: boolean;
  defaultTimeoutMs?: number;
  simulatedNodeDelayMs?: number;
  mediaExecutor?: MediaExecutor;
  aiClient?: AiClient;
  comfyClient?: ComfyClient;
  artifactWriter?: ArtifactWriter;
  subgraphs?: Record<string, WorkflowDocument>;
  batchRow?: Record<string, unknown>;
  batchVariant?: BatchVariant;
  onEvent?: (event: RunEvent) => void;
  signal?: AbortSignal;
}

export interface BatchMatrixOptions extends Omit<ExecuteWorkflowOptions, "batchRow" | "batchVariant" | "runId"> {
  batchId?: string;
  csv?: string;
  rows?: Array<Record<string, unknown>>;
  variants?: BatchVariant[];
  previousBatch?: BatchMatrixRecord;
  onRunDone?: (run: RunRecord) => void;
  onJobDone?: (job: BatchMatrixJobResult, batch: BatchMatrixRecord) => void;
  /** Optional fault-injection hook for testing resume-from-failure deterministically. */
  shouldFailJob?: (jobKey: string, attemptIndex: number) => boolean;
}

function makeId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}_${Date.now().toString(36)}_${rand}`;
}

function normalizeNodeParams(
  node: WorkflowNode,
  def: NodeDefinition,
  batchRow?: Record<string, unknown>,
  batchVariant?: BatchVariant
): Record<string, unknown> {
  const merged: Record<string, unknown> = {};
  for (const schema of def.params) {
    merged[schema.key] = node.params[schema.key] !== undefined ? node.params[schema.key] : schema.defaultValue;
  }
  for (const [k, v] of Object.entries(node.params)) {
    if (merged[k] === undefined && v !== undefined) {
      merged[k] = v;
    }
  }
  // Apply matching variant overrides cleanly to node params when keys match this node's schema
  if (batchVariant?.overrides) {
    const schemaKeys = new Set(def.params.map((p) => p.key));
    for (const [k, v] of Object.entries(batchVariant.overrides)) {
      if (schemaKeys.has(k)) {
        merged[k] = v;
      }
    }
  }
  if (node.type === "input.media" && typeof merged.filePath === "string" && batchRow) {
    merged.filePath = interpolateTemplate(merged.filePath, { ...batchRow, ...batchVariant?.overrides });
  }
  return merged;
}

function isBatchSensitiveNode(node: WorkflowNode, params: Record<string, unknown>): boolean {
  if (node.type === "input.csv_batch" || node.type === "data.template") return true;
  if (node.type === "input.text") {
    const text = typeof params.text === "string" ? params.text : "";
    return text.includes("{{");
  }
  return false;
}

async function runWithConcurrency<T>(
  items: T[],
  maxConcurrency: number,
  worker: (item: T, index: number) => Promise<void>
): Promise<void> {
  const limit = Math.max(1, Math.min(maxConcurrency, items.length));
  let cursor = 0;

  async function next(): Promise<void> {
    while (cursor < items.length) {
      const idx = cursor++;
      await worker(items[idx]!, idx);
    }
  }

  await Promise.all(Array.from({ length: limit }, () => next()));
}

class NodeTimeoutError extends Error {}

async function withTimeout<T>(
  execute: (signal: AbortSignal) => Promise<T>, timeoutMs: number, label: string, parent?: AbortSignal
): Promise<T> {
  const controller = new AbortController();
  const cancel = () => controller.abort(parent?.reason);
  if (parent?.aborted) cancel();
  else parent?.addEventListener("abort", cancel, { once: true });
  const timer = timeoutMs > 0 ? setTimeout(() => {
    controller.abort(new NodeTimeoutError(`Node "${label}" timed out after ${timeoutMs}ms`));
  }, timeoutMs) : undefined;
  const { signal } = controller;
  try {
    signal.throwIfAborted();
    const interrupted = new Promise<never>((_, reject) =>
      signal.addEventListener("abort", () => reject(signal.reason), { once: true })
    );
    return await Promise.race([execute(signal), interrupted]);
  } finally {
    if (timer) clearTimeout(timer);
    parent?.removeEventListener("abort", cancel);
  }
}

// Serialize identical live work inside a workspace. Waiters re-check the completed receipt.
const pendingKeys = new WeakMap<CasStore, Map<string, Promise<void>>>();
async function acquireKey(cas: CasStore, key: string): Promise<() => void> {
  const pending = pendingKeys.get(cas) ?? new Map<string, Promise<void>>();
  pendingKeys.set(cas, pending);
  const previous = pending.get(key);
  let finish!: () => void;
  const current = new Promise<void>((resolve) => { finish = resolve; });
  pending.set(key, current);
  if (previous) await previous;
  return () => {
    finish();
    if (pending.get(key) === current) pending.delete(key);
  };
}

function backendScope(client: AiClient | undefined, provider: string): string {
  if (!client?.hasLiveCredentials(provider)) return "offline";
  return client.cacheScope?.(provider) ?? provider;
}

export async function executeWorkflow(
  rawWorkflow: WorkflowDocument,
  options: ExecuteWorkflowOptions = {}
): Promise<RunRecord> {
  const registry = options.registry ?? NODE_REGISTRY;
  const cas: CasStore = options.cas ?? new MemoryCasStore();
  const dryRun = options.dryRun ?? true;
  const fingerprint = cas.fingerprintFile ?? options.mediaExecutor?.fingerprintFile ?? options.artifactWriter?.fingerprintFile;
  const mode = options.mode ?? "browser";
  const maxConcurrency = Math.max(1, options.maxConcurrency ?? 4);
  const runId = options.runId ?? makeId("run");
  const startedMs = Date.now();
  const runPerfStart = typeof performance !== "undefined" ? performance.now() : startedMs;
  const elapsedMs = () => {
    const raw = typeof performance !== "undefined" ? performance.now() - runPerfStart : Date.now() - startedMs;
    return Math.max(0, Math.round(raw * 10) / 10);
  };
  const startedAt = new Date(startedMs).toISOString();

  const emit = (event: RunEvent) => {
    options.onEvent?.(event);
  };

  // Expand inline/referenced subgraphs before compiling DAG
  const workflow = expandSubgraphs(rawWorkflow, options.subgraphs ?? {});
  const snapshot = captureSnapshot({
    workflow: rawWorkflow, dryRun, fromNodeId: options.fromNodeId,
    batchRow: options.batchRow, batchVariant: options.batchVariant, subgraphs: options.subgraphs,
    parameters: Object.fromEntries(workflow.nodes.map((node) => {
      const def = registry.get(node.type);
      return [node.id, def ? normalizeNodeParams(node, def, options.batchRow, options.batchVariant) : node.params];
    })),
    nodeVersions: Object.fromEntries(workflow.nodes.map((n) => [n.id, registry.get(n.type)?.version ?? "unknown"])),
  });
  const validation = validateWorkflow(workflow, registry);
  if (!validation.valid) {
    const errText = validation.issues
      .filter((i) => i.severity === "error")
      .map((i) => i.message)
      .join("; ");
    const failedRun: RunRecord = {
      snapshot,
      id: runId,
      workflowId: workflow.id,
      workflowName: workflow.name,
      status: "failed",
      verified: false,
      mode,
      dryRun,
      fromNodeId: options.fromNodeId,
      startedAt,
      finishedAt: new Date().toISOString(),
      durationMs: Date.now() - startedMs,
      totalNodes: workflow.nodes.length,
      cacheHits: 0,
      cacheMisses: 0,
      costUsd: 0,
      costSavedUsd: 0,
      error: `Workflow validation failed: ${errText}`,
      nodeRuns: [],
    };
    emit({
      type: "run:done",
      runId,
      status: "failed",
      verified: false,
      durationMs: failedRun.durationMs,
      cacheHits: 0,
      cacheMisses: 0,
      costUsd: 0,
      costSavedUsd: 0,
      error: failedRun.error,
      timestamp: failedRun.finishedAt!,
    });
    return failedRun;
  }

  const previews = new Map<string, Pick<ArtifactPreview, "thumbnailDataUrl" | "waveform">>();
  const nodeMap = new Map(workflow.nodes.map((n) => [n.id, n]));
  const incomingEdgesByNode = new Map<string, WorkflowEdge[]>();
  for (const edge of workflow.edges) {
    const list = incomingEdgesByNode.get(edge.target) ?? [];
    list.push(edge);
    incomingEdgesByNode.set(edge.target, list);
  }

  const invalidateSet = options.fromNodeId
    ? collectDownstream(workflow, options.fromNodeId)
    : null;

  emit({
    type: "run:start",
    runId,
    workflowId: workflow.id,
    workflowName: workflow.name,
    totalNodes: workflow.nodes.filter((n) => !n.disabled).length,
    layers: validation.layers,
    dryRun,
    timestamp: startedAt,
  });

  const nodeOutputs = new Map<string, Record<string, ArtifactValue>>();
  const nodeActivePorts = new Map<string, Set<string> | null>();
  const skippedNodes = new Set<string>();
  const nodeRuns: NodeRunRecord[] = [];
  let cacheHits = 0;
  let cacheMisses = 0;
  let totalCostUsd = 0;
  let totalCostSavedUsd = 0;
  let fatalError: string | undefined;

  for (const layer of validation.layers) {
    if (fatalError || options.signal?.aborted) break;

    await runWithConcurrency(layer, maxConcurrency, async (nodeId) => {
      if (fatalError || options.signal?.aborted) return;

      const node = nodeMap.get(nodeId)!;
      const def = registry.get(node.type)!;
      const nodeLabel = node.label || def.labelEn;
      const incoming = incomingEdgesByNode.get(nodeId) ?? [];

      // Determine whether conditional upstream branches deactivated every incoming wire
      if (incoming.length > 0) {
        const anyActiveIncoming = incoming.some((edge) => {
          if (skippedNodes.has(edge.source)) return false;
          const activeSet = nodeActivePorts.get(edge.source);
          if (activeSet && !activeSet.has(edge.sourcePort)) return false;
          return true;
        });

        if (!anyActiveIncoming) {
          skippedNodes.add(nodeId);
          const ts = new Date().toISOString();
          const skipOffset = elapsedMs();
          nodeRuns.push({
            id: makeId("nrun"),
            runId,
            nodeId,
            nodeType: node.type,
            nodeLabel,
            status: "skipped",
            executionMode: dryRun ? "simulated" : "real",
            verified: false,
            cacheHit: false,
            cacheKey: "",
            startedAt: ts,
            finishedAt: ts,
            startOffsetMs: skipOffset,
            endOffsetMs: skipOffset,
            durationMs: 0,
            costUsd: 0,
            costSavedUsd: 0,
            attempts: 0,
          });
          emit({
            type: "node:skipped",
            executionMode: dryRun ? "simulated" : "real",
            verified: false,
            runId,
            nodeId,
            nodeType: node.type,
            reason: "Upstream conditional branch not taken",
            timestamp: ts,
          });
          return;
        }
      }

      // Assemble upstream artifacts & deterministic upstream hashes
      const inputs: Record<string, ArtifactValue> = {};
      const inputLists: Record<string, ArtifactValue[]> = {};
      const upstreamArtifactHashes: Record<string, string | string[]> = {};

      for (const edge of incoming) {
        if (skippedNodes.has(edge.source)) continue;
        const activeSet = nodeActivePorts.get(edge.source);
        if (activeSet && !activeSet.has(edge.sourcePort)) continue;

        const srcOuts = nodeOutputs.get(edge.source);
        const artifact = srcOuts?.[edge.sourcePort];
        if (!artifact) continue;

        if (!inputs[edge.targetPort]) {
          inputs[edge.targetPort] = artifact;
        }
        const list = inputLists[edge.targetPort] ?? [];
        list.push(artifact);
        inputLists[edge.targetPort] = list;

        const artHash = artifact.hash ?? sha256Hex(JSON.stringify(artifact.data ?? null)).slice(0, 32);
        const existingHash = upstreamArtifactHashes[edge.targetPort];
        if (!existingHash) {
          upstreamArtifactHashes[edge.targetPort] = artHash;
        } else if (Array.isArray(existingHash)) {
          existingHash.push(artHash);
        } else {
          upstreamArtifactHashes[edge.targetPort] = [existingHash, artHash];
        }
      }

      const normalizedParams = normalizeNodeParams(
        node,
        def,
        options.batchRow,
        options.batchVariant
      );
      const casParams: Record<string, unknown> = { ...normalizedParams };
      if (isBatchSensitiveNode(node, normalizedParams)) {
        if (options.batchRow) casParams.__batchRow = options.batchRow;
        if (options.batchVariant) casParams.__batchVariant = options.batchVariant;
      }

      const provider = String(normalizedParams.provider ?? "openai");
      let providerScope = def.requiresByok && !dryRun ? backendScope(options.aiClient, provider) : undefined;
      const simulatedInput = Object.values(inputLists).flat().some((input) => input.verified === false);
      const preview = dryRun || simulatedInput || def.capability === "demo" || providerScope === "offline";
      const plannedMode = preview ? "simulated" : "real";
      let sourceSha256: string | undefined;
      let inputError: Error | undefined;
      const nodeStartMs = Date.now();
      if (!preview && node.type === "image.generate" && provider === "muxgate" && options.aiClient?.gatewayMode) {
        try {
          providerScope += ":" + await options.aiClient.gatewayMode(options.signal);
        } catch (error) {
          inputError = error instanceof Error ? error : new Error("Cannot check the image gateway.");
        }
      }
      if (!dryRun) {
        const missing = def.inputs.find((p) => p.required && !inputs[p.id]);
        if (missing) inputError = new Error(`Missing required input: ${missing.id}`);
        if (node.type === "input.media") {
          try {
            if (!fingerprint) throw new Error("Local file access is required. Start NodeReel Studio locally.");
            let source = String(normalizedParams.filePath ?? "");
            if (options.mediaExecutor?.resolveSource) {
              source = await options.mediaExecutor.resolveSource(source, options.signal);
              normalizedParams.filePath = source;
            }
            if (!source) throw new Error("Choose a local media file.");
            sourceSha256 = (await fingerprint(source)).sha256;
          } catch (err) {
            inputError = new Error(`Cannot read media file "${String(normalizedParams.filePath)}": ${err instanceof Error ? err.message : err}`);
          }
        }
      }
      // A local ComfyUI server is mutable. Never replay a stale model
      // inventory or let a later job overwrite a previous image receipt.
      const liveComfy = node.type === "comfyui.validate_and_run" && !preview && normalizedParams.mode !== "offline";
      if (liveComfy) casParams.__run = runId;
      const keyFor = (executionMode: "real" | "simulated") => computeCasKey({
        nodeType: def.type,
        nodeVersion: def.version,
        normalizedParams: casParams,
        upstreamArtifactHashes,
        modeTag: dryRun ? "dry" : "live",
        executionMode,
        sourceSha256,
        providerScope,
      });
      let cacheKey = keyFor(plannedMode);
      const nodeStartedAt = new Date(nodeStartMs).toISOString();
      const bypassCache =
        Boolean(options.forceRecompute) || Boolean(invalidateSet && invalidateSet.has(nodeId)) ||
        liveComfy || (!dryRun && node.type === "flow.delay");

      const release = !bypassCache && !inputError ? await acquireKey(cas, cacheKey) : undefined;
      try {
        if (!bypassCache && !inputError) {
          const cached = await cas.recordHit(cacheKey, async (entry) => {
            if (entry.executionMode !== plannedMode || entry.verified !== !preview) return false;
            // Disk CAS already checked every file. An injected memory CAS needs the same check.
            return preview || !!cas.fingerprintFile || verifyStoredFiles(Object.values(entry.outputs), fingerprint);
          });
          if (cached) {
            cacheHits += 1;
            const verified = cached.verified === true && cached.executionMode === "real";
            const saved = verified ? cached.costUsd : 0;
            totalCostSavedUsd = Number((totalCostSavedUsd + saved).toFixed(6));
            for (const output of Object.values(cached.outputs)) output.executionMode = "cached";
            nodeOutputs.set(nodeId, cached.outputs);
            // Reconstruct activePorts for cached branch/switch nodes
            if (node.type === "flow.branch_if" || node.type === "flow.switch") {
              nodeActivePorts.set(nodeId, new Set(Object.keys(cached.outputs)));
            }
            const firstPreview = Object.values(cached.outputs)[0]?.preview;
            const finishedAt = new Date().toISOString();
            const hitOffset = elapsedMs();
            nodeRuns.push({
              id: makeId("nrun"),
              runId,
              nodeId,
              nodeType: node.type,
              nodeLabel,
              status: "cached",
              cacheHit: true,
              cacheKey,
              startedAt: nodeStartedAt,
              finishedAt,
              startOffsetMs: hitOffset,
              endOffsetMs: hitOffset,
              durationMs: 0,
              costUsd: 0,
              executionMode: "cached",
              verified,
              costSavedUsd: saved,
              attempts: 0,
              remoteJobId: (cached.outputs.image?.data as { jobId?: string } | undefined)?.jobId,
              outputs: cached.outputs,
              preview: firstPreview,
            });
            emit({
              type: "node:cache_hit",
              runId,
              nodeId,
              nodeType: node.type,
              cacheKey,
              executionMode: "cached",
              verified,
              costSavedUsd: saved,
              preview: firstPreview,
              outputs: cached.outputs,
              timestamp: finishedAt,
            });
            return;
          }
        }

        // Cache miss — execute with retry/backoff & timeout
        await cas.recordMiss();
        cacheMisses += 1;
        const execStartOffset = elapsedMs();
        const execStartWallMs = Date.now();

        const maxRetries = liveComfy ? 0 : Math.max(0, node.retry?.maxRetries ?? 0);
        const retryDelayMs = Math.max(0, node.retry?.retryDelayMs ?? 100);
        const timeoutMs = node.timeoutMs ?? options.defaultTimeoutMs ?? 60_000;
        let attempts = 0;
        let lastError: Error | null = null;
        let remoteJobId: string | undefined;

        while (attempts <= maxRetries) {
          attempts += 1;
          emit({
            type: "node:start",
            executionMode: plannedMode,
            verified: false,
            runId,
            nodeId,
            nodeType: node.type,
            attempt: attempts,
            cacheKey,
            timestamp: new Date().toISOString(),
          });

          try {
            if (inputError) throw inputError;
            if (!dryRun && simulatedInput && (def.category === "output" || def.usesFfmpeg)) {
              throw new Error("A preview cannot be rendered or exported. Connect a verified input.");
            }
            if (options.simulatedNodeDelayMs && options.simulatedNodeDelayMs > 0) {
              await new Promise((r) => setTimeout(r, options.simulatedNodeDelayMs));
            }

            const execResult = await withTimeout(
              (signal) => def.execute({
                runId,
                node,
                inputs,
                inputLists,
                params: normalizedParams,
                dryRun: preview,
                cacheKey,
                batchRow: options.batchRow,
                batchVariant: options.batchVariant,
                mediaExecutor: options.mediaExecutor,
                aiClient: options.aiClient,
                comfyClient: options.comfyClient,
                onRemoteJob: (id) => { remoteJobId = id; },
                artifactWriter: options.artifactWriter,
                subgraphs: options.subgraphs,
                executeSubgraph: async (subWorkflow, injectedInputs) => {
                  // Inject upstream input into subgraph's first node if present
                  const subRun = await executeWorkflow(subWorkflow, {
                    ...options,
                    signal,
                    runId: makeId("sub"),
                    fromNodeId: undefined,
                  });
                  if (subRun.status === "failed") {
                    throw new Error(subRun.error ?? "Subgraph failed");
                  }
                  const lastNodeRun = subRun.nodeRuns[subRun.nodeRuns.length - 1];
                  return lastNodeRun?.outputs ?? injectedInputs;
                },
                reportProgress: (progress, message) => {
                  if (signal.aborted) return;
                  emit({
                    type: "node:progress",
                    runId,
                    nodeId,
                    progress: Math.max(0, Math.min(100, progress)),
                    message,
                    timestamp: new Date().toISOString(),
                  });
                },
                signal,
              }),
              timeoutMs,
              nodeId,
              options.signal
            );

            const verified = !preview && execResult.executionMode !== "simulated" && execResult.verified !== false;
            const executionMode = verified ? "real" : "simulated";
            if (executionMode !== plannedMode) cacheKey = keyFor(executionMode);
            const charge = execResult.costUsd ?? 0;
            const nodeCost = verified && Number.isFinite(charge) && charge > 0 ? Number(charge.toFixed(6)) : 0;
            const stampedOutputs: Record<string, ArtifactValue> = {};
            const files = new Map<string, { sha256: string; byteSize: number }>();
            for (const [portId, val] of Object.entries(execResult.outputs)) {
              let file;
              if (val.filePath && (verified || remoteJobId)) {
                if (!fingerprint) throw new Error("Cannot verify the output file in this runtime.");
                file = files.get(val.filePath) ?? await fingerprint(val.filePath);
                files.set(val.filePath, file);
                if (sourceSha256 && sourceSha256 !== file.sha256) throw new Error("The media source changed during import.");
              }
              let artifactPreview = val.preview;
              const kind = node.type === "output.save_asset"
                ? (val.data as { sourceType?: string }).sourceType : val.type;
              if (file && val.filePath && options.mediaExecutor?.previewFile &&
                  (kind === "audio" || kind === "video" || kind === "image")) {
                const key = `${kind}:${file.sha256}`;
                const decoded = previews.get(key) ?? await options.mediaExecutor.previewFile(val.filePath, kind, options.signal)
                  .catch(() => { options.signal?.throwIfAborted(); return {}; });
                previews.set(key, decoded);
                artifactPreview = { ...val.preview, kind, ...decoded, svgDataUrl: undefined };
              }
              stampedOutputs[portId] = {
                ...val,
                preview: artifactPreview,
                executionMode,
                verified,
                fileSha256: file?.sha256,
                byteSize: file?.byteSize ?? val.byteSize,
                hash: sha256Hex(`${cacheKey}:${portId}:${val.hash ?? ""}:${file?.sha256 ?? ""}`),
              };
            }
            const primaryArtifact = Object.values(stampedOutputs)[0];
            options.signal?.throwIfAborted();
            await cas.set({
              hash: cacheKey,
              executionMode,
              verified,
              nodeType: def.type,
              nodeVersion: def.version,
              mimeType: primaryArtifact?.mimeType ?? "application/json",
              byteSize: estimateOutputsByteSize(stampedOutputs),
              filePath: primaryArtifact?.filePath,
              outputs: stampedOutputs,
              costUsd: nodeCost,
            });

            totalCostUsd = Number((totalCostUsd + nodeCost).toFixed(6));
            nodeOutputs.set(nodeId, stampedOutputs);
            if (execResult.activePorts) {
              nodeActivePorts.set(nodeId, new Set(execResult.activePorts));
            }

            const finishedAt = new Date().toISOString();
            const endOffset = Math.max(execStartOffset + 0.1, elapsedMs());
            const durationMs = Math.max(1, Date.now() - execStartWallMs);
            nodeRuns.push({
              id: makeId("nrun"),
              runId,
              nodeId,
              nodeType: node.type,
              nodeLabel,
              status: "completed",
              executionMode,
              verified,
              cacheHit: false,
              cacheKey,
              startedAt: nodeStartedAt,
              finishedAt,
              startOffsetMs: execStartOffset,
              endOffsetMs: endOffset,
              durationMs,
              costUsd: nodeCost,
              costSavedUsd: 0,
              attempts,
              remoteJobId,
              outputs: stampedOutputs,
              preview: primaryArtifact?.preview,
            });
            emit({
              type: "node:done",
              executionMode,
              verified,
              runId,
              nodeId,
              nodeType: node.type,
              cacheKey,
              durationMs,
              costUsd: nodeCost,
              preview: primaryArtifact?.preview,
              outputs: stampedOutputs,
              timestamp: finishedAt,
            });
            lastError = null;
            break;
          } catch (err) {
            lastError = err instanceof Error ? err : new Error(String(err));
            emit({
              type: "node:error",
              executionMode: plannedMode,
              verified: false,
              runId,
              nodeId,
              nodeType: node.type,
              error: lastError.message,
              attempt: attempts,
              timestamp: new Date().toISOString(),
            });
            // A timed-out or paid submission can have an unknown outcome. Never automatically resubmit.
            if (lastError instanceof NodeTimeoutError || options.signal?.aborted || (def.requiresByok && !preview)) break;
            if (attempts <= maxRetries) {
              const backoff = retryDelayMs * Math.pow(2, attempts - 1);
              if (backoff > 0) {
                await new Promise((r) => setTimeout(r, backoff));
              }
            }
          }
        }

        if (lastError) {
          fatalError = `Node "${nodeId}" (${node.type}) failed after ${attempts} attempt(s): ${lastError.message}`;
          const finishedAt = new Date().toISOString();
          const endOffset = Math.max(execStartOffset + 0.1, elapsedMs());
          nodeRuns.push({
            id: makeId("nrun"),
            runId,
            nodeId,
            nodeType: node.type,
            nodeLabel,
            status: "failed",
            executionMode: plannedMode,
            verified: false,
            cacheHit: false,
            cacheKey,
            startedAt: nodeStartedAt,
            finishedAt,
            startOffsetMs: execStartOffset,
            endOffsetMs: endOffset,
            durationMs: Date.now() - execStartWallMs,
            costUsd: 0,
            costSavedUsd: 0,
            attempts,
            remoteJobId,
            error: lastError.message,
          });
        }
      } finally {
        release?.();
      }
    });
  }

  const finishedMs = Date.now();
  const finishedAt = new Date(finishedMs).toISOString();
  const status = options.signal?.aborted ? "cancelled" : fatalError ? "failed" : "completed";
  const durationMs = finishedMs - startedMs;

  const record: RunRecord = {
    snapshot,
    id: runId,
    workflowId: workflow.id,
    workflowName: workflow.name,
    status,
    verified: status === "completed" && !dryRun && nodeRuns.some((n) => n.verified) &&
      nodeRuns.every((n) => n.status === "skipped" || n.verified),
    mode,
    dryRun,
    fromNodeId: options.fromNodeId,
    startedAt,
    finishedAt,
    durationMs,
    totalNodes: workflow.nodes.filter((n) => !n.disabled).length,
    cacheHits,
    cacheMisses,
    costUsd: Number(totalCostUsd.toFixed(6)),
    costSavedUsd: Number(totalCostSavedUsd.toFixed(6)),
    error: fatalError,
    nodeRuns,
  };

  emit({
    type: "run:done",
    runId,
    status,
    verified: record.verified,
    durationMs,
    cacheHits,
    cacheMisses,
    costUsd: record.costUsd,
    costSavedUsd: record.costSavedUsd,
    error: fatalError,
    timestamp: finishedAt,
  });

  return record;
}

/**
 * CSV / JSON Batch Matrix Fan-Out Engine with resume-from-failure support.
 * Executes `rows × variants` combinations concurrently with shared CAS deduplication.
 */
export async function runBatchMatrix(
  workflow: WorkflowDocument,
  options: BatchMatrixOptions = {}
): Promise<BatchMatrixRecord> {
  const cas: CasStore = options.cas ?? new MemoryCasStore();
  const batchId = options.batchId ?? options.previousBatch?.id ?? makeId("batch");
  const now = new Date().toISOString();

  const rows: Array<Record<string, unknown>> =
    options.rows !== undefined
      ? options.rows
      : options.csv
        ? parseCsvRows(options.csv)
        : workflow.batchSampleCsv
          ? parseCsvRows(workflow.batchSampleCsv)
          : [{ item: "default" }];

  const variants: BatchVariant[] =
    options.variants && options.variants.length > 0
      ? options.variants
      : workflow.batchSampleVariants && workflow.batchSampleVariants.length > 0
        ? workflow.batchSampleVariants
        : [{ id: "default", label: "Default", overrides: {} }];

  const previousByHash = new Map<string, BatchMatrixJobResult>();
  const dryRun = options.dryRun ?? true;
  const fingerprint = cas.fingerprintFile ?? options.mediaExecutor?.fingerprintFile ?? options.artifactWriter?.fingerprintFile;
  if (options.previousBatch && !options.forceRecompute && !options.fromNodeId) {
    for (const r of options.previousBatch.results) {
      if (r.status === "completed" && r.inputHash && (dryRun || r.verified)) {
        previousByHash.set(r.inputHash, r);
      }
    }
  }

  const registry = options.registry ?? NODE_REGISTRY;
  const hasGatewayImage = !dryRun && options.aiClient?.hasLiveCredentials("muxgate") &&
    workflow.nodes.some(n => n.type === "image.generate" && !n.disabled &&
      variants.some(v => (v.overrides.provider ?? n.params.provider) === "muxgate"));
  const gatewayMode = hasGatewayImage ? await options.aiClient?.gatewayMode?.(options.signal) : undefined;
  const revision = sha256Hex(canonicalStringify({
    gatewayMode,
    id: workflow.id, version: workflow.version, schema: workflow.schemaVersion,
    nodes: workflow.nodes.map(({ id, type, params, disabled }) => ({
      id, type, params, disabled, version: registry.get(type)?.version,
    })),
    edges: workflow.edges, subgraphs: options.subgraphs, dryRun, mode: options.mode ?? "browser",
  }));

  interface PendingJob {
    inputHash: string;
    jobKey: string;
    rowIndex: number;
    row: Record<string, unknown>;
    variant: BatchVariant;
  }

  const jobs: PendingJob[] = [];
  const occurrences = new Map<string, number>();
  const previousCompleted = new Map<string, BatchMatrixJobResult>();
  for (let rowIndex = 0; rowIndex < rows.length; rowIndex++) {
    const row = rows[rowIndex]!;
    const variantOccurrences = new Map<string, number>();
    for (const variant of variants) {
      const scopes = dryRun ? [] : workflow.nodes.filter((n) => registry.get(n.type)?.requiresByok)
        .map((n) => backendScope(options.aiClient, String(variant.overrides.provider ?? n.params.provider ?? "openai")));
      const signature = sha256Hex(canonicalStringify({ revision, row, variant, scopes }));
      const occurrence = occurrences.get(signature) ?? 0;
      occurrences.set(signature, occurrence + 1);
      const inputHash = sha256Hex(`${signature}:${occurrence}`);
      // Keep positional display keys for existing clients. Only the content hash can resume a job.
      const variantIndex = variantOccurrences.get(variant.id) ?? 0;
      variantOccurrences.set(variant.id, variantIndex + 1);
      const jobKey = `row_${rowIndex}__${variant.id}${variantIndex ? "__" + variantIndex : ""}`;
      jobs.push({ jobKey, inputHash, rowIndex, row, variant });
      const previous = previousByHash.get(inputHash);
      if (previous && (dryRun || await verifyStoredFiles(previous.files ?? [], fingerprint))) {
        previousCompleted.set(jobKey, { ...previous, jobKey, rowIndex, row });
      }
    }
  }

  const resultsByKey = new Map<string, BatchMatrixJobResult>(previousCompleted);
  const record: BatchMatrixRecord = {
    id: batchId,
    workflowId: workflow.id,
    workflowName: workflow.name,
    status: "running",
    totalJobs: jobs.length,
    completedJobs: previousCompleted.size,
    failedJobs: 0,
    cacheHits: [...previousCompleted.values()].reduce((s, r) => s + r.cacheHits, 0),
    cacheMisses: [...previousCompleted.values()].reduce((s, r) => s + r.cacheMisses, 0),
    costUsd: Number([...previousCompleted.values()].reduce((s, r) => s + r.costUsd, 0).toFixed(6)),
    costSavedUsd: Number([...previousCompleted.values()].reduce((s, r) => s + r.costSavedUsd, 0).toFixed(6)),
    rows,
    variants,
    results: [],
    createdAt: options.previousBatch?.createdAt ?? now,
    updatedAt: now,
  };

  const toRun = jobs.filter((j) => !previousCompleted.has(j.jobKey));
  const maxConcurrency = Math.max(1, options.maxConcurrency ?? 4);

  await runWithConcurrency(toRun, maxConcurrency, async (job, idx) => {
    const startMs = Date.now();
    if (options.shouldFailJob?.(job.jobKey, idx)) {
      const failedResult: BatchMatrixJobResult = {
        jobKey: job.jobKey,
        inputHash: job.inputHash,
        verified: false,
        rowIndex: job.rowIndex,
        variantId: job.variant.id,
        variantLabel: job.variant.label,
        row: job.row,
        status: "failed",
        cacheHits: 0,
        cacheMisses: 1,
        costUsd: 0,
        costSavedUsd: 0,
        durationMs: Date.now() - startMs,
        error: `Injected failure on job ${job.jobKey}`,
      };
      resultsByKey.set(job.jobKey, failedResult);
      record.failedJobs += 1;
      record.updatedAt = new Date().toISOString();
      record.results = jobs.map((j) => resultsByKey.get(j.jobKey)).filter(Boolean) as BatchMatrixJobResult[];
      options.onJobDone?.(failedResult, record);
      return;
    }

    const run = await executeWorkflow(workflow, {
      ...options,
      cas,
      batchRow: job.row,
      batchVariant: job.variant,
      runId: makeId("brun"),
    });

    options.onRunDone?.(run);
    const outputsSummary: Record<string, string> = {};
    for (const nr of run.nodeRuns) {
      if (nr.preview?.summary) {
        outputsSummary[nr.nodeId] = nr.preview.summary;
      }
    }

    const jobResult: BatchMatrixJobResult = {
      jobKey: job.jobKey,
      inputHash: job.inputHash,
      verified: run.verified,
      files: run.nodeRuns.flatMap((nr) => Object.values(nr.outputs ?? {}).flatMap((artifact) =>
        artifact.filePath && artifact.fileSha256 ? [{ filePath: artifact.filePath, fileSha256: artifact.fileSha256 }] : []
      )),
      rowIndex: job.rowIndex,
      variantId: job.variant.id,
      variantLabel: job.variant.label,
      row: job.row,
      status: run.status === "completed" ? "completed" : "failed",
      runId: run.id,
      cacheHits: run.cacheHits,
      cacheMisses: run.cacheMisses,
      costUsd: run.costUsd,
      costSavedUsd: run.costSavedUsd,
      durationMs: run.durationMs,
      error: run.error,
      outputsSummary,
    };

    resultsByKey.set(job.jobKey, jobResult);
    if (jobResult.status === "completed") record.completedJobs += 1;
    else record.failedJobs += 1;
    record.cacheHits += run.cacheHits;
    record.cacheMisses += run.cacheMisses;
    record.costUsd = Number((record.costUsd + run.costUsd).toFixed(6));
    record.costSavedUsd = Number((record.costSavedUsd + run.costSavedUsd).toFixed(6));
    record.updatedAt = new Date().toISOString();
    record.results = jobs.map((j) => resultsByKey.get(j.jobKey)).filter(Boolean) as BatchMatrixJobResult[];
    options.onJobDone?.(jobResult, record);
  });

  record.results = jobs.map((j) => resultsByKey.get(j.jobKey)!);
  record.status = record.failedJobs > 0 ? "failed" : "completed";
  record.updatedAt = new Date().toISOString();
  return record;
}

export class WorkflowRunner {
  constructor(
    public readonly cas: CasStore = new MemoryCasStore(),
    public readonly registry: Map<string, NodeDefinition> = NODE_REGISTRY
  ) {}

  execute(workflow: WorkflowDocument, options: Omit<ExecuteWorkflowOptions, "cas" | "registry"> = {}) {
    return executeWorkflow(workflow, { ...options, cas: this.cas, registry: this.registry });
  }

  runBatch(workflow: WorkflowDocument, options: Omit<BatchMatrixOptions, "cas" | "registry"> = {}) {
    return runBatchMatrix(workflow, { ...options, cas: this.cas, registry: this.registry });
  }
}
