/**
 * Parallel Topological DAG Execution Engine with SHA-256 Content-Addressed Caching (CAS),
 * per-node retry/backoff/timeout, partial re-execution (`fromNodeId`), conditional branch
 * skipping, subgraph execution, live events, and CSV/JSON Batch Matrix Fan-Out + Resume.
 * 100% browser-safe (zero Node built-ins).
 */

import type {
  AiClient,
  ArtifactValue,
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
import { computeCasKey, sha256Hex } from "./hash.js";
import { parseCsvRows } from "../nodes/helpers.js";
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
  return merged;
}

function isBatchSensitiveNode(node: WorkflowNode): boolean {
  if (node.type === "input.csv_batch" || node.type === "data.template") return true;
  if (node.type === "input.text") {
    const text = typeof node.params.text === "string" ? node.params.text : "";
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

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  if (timeoutMs <= 0) return promise;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<T>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error(`Node "${label}" timed out after ${timeoutMs}ms`)), timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function executeWorkflow(
  rawWorkflow: WorkflowDocument,
  options: ExecuteWorkflowOptions = {}
): Promise<RunRecord> {
  const registry = options.registry ?? NODE_REGISTRY;
  const cas = options.cas ?? new MemoryCasStore();
  const dryRun = options.dryRun ?? true;
  const mode = options.mode ?? "browser";
  const maxConcurrency = Math.max(1, options.maxConcurrency ?? 4);
  const runId = options.runId ?? makeId("run");
  const startedMs = Date.now();
  const startedAt = new Date(startedMs).toISOString();

  const emit = (event: RunEvent) => {
    options.onEvent?.(event);
  };

  // Expand inline/referenced subgraphs before compiling DAG
  const workflow = expandSubgraphs(rawWorkflow, options.subgraphs ?? {});
  const validation = validateWorkflow(workflow, registry);
  if (!validation.valid) {
    const errText = validation.issues
      .filter((i) => i.severity === "error")
      .map((i) => i.message)
      .join("; ");
    const failedRun: RunRecord = {
      id: runId,
      workflowId: workflow.id,
      workflowName: workflow.name,
      status: "failed",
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
          nodeRuns.push({
            id: makeId("nrun"),
            runId,
            nodeId,
            nodeType: node.type,
            nodeLabel,
            status: "skipped",
            cacheHit: false,
            cacheKey: "",
            startedAt: ts,
            finishedAt: ts,
            durationMs: 0,
            costUsd: 0,
            costSavedUsd: 0,
            attempts: 0,
          });
          emit({
            type: "node:skipped",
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
      if (isBatchSensitiveNode(node)) {
        if (options.batchRow) casParams.__batchRow = options.batchRow;
        if (options.batchVariant) casParams.__batchVariant = options.batchVariant;
      }

      const cacheKey = computeCasKey({
        nodeType: def.type,
        nodeVersion: def.version,
        normalizedParams: casParams,
        upstreamArtifactHashes,
        modeTag: dryRun ? "dry" : "live",
      });

      const nodeStartMs = Date.now();
      const nodeStartedAt = new Date(nodeStartMs).toISOString();
      const bypassCache =
        Boolean(options.forceRecompute) || Boolean(invalidateSet && invalidateSet.has(nodeId));

      // Check Content-Addressed Artifact Cache
      if (!bypassCache) {
        const cached = await cas.recordHit(cacheKey);
        if (cached) {
          cacheHits += 1;
          totalCostSavedUsd = Number((totalCostSavedUsd + cached.costUsd).toFixed(6));
          nodeOutputs.set(nodeId, cached.outputs);
          // Reconstruct activePorts for cached branch/switch nodes
          if (node.type === "flow.branch_if" || node.type === "flow.switch") {
            nodeActivePorts.set(nodeId, new Set(Object.keys(cached.outputs)));
          }
          const firstPreview = Object.values(cached.outputs)[0]?.preview;
          const finishedAt = new Date().toISOString();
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
            durationMs: 0,
            costUsd: 0,
            costSavedUsd: cached.costUsd,
            attempts: 0,
            outputs: cached.outputs,
            preview: firstPreview,
          });
          emit({
            type: "node:cache_hit",
            runId,
            nodeId,
            nodeType: node.type,
            cacheKey,
            costSavedUsd: cached.costUsd,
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

      const maxRetries = Math.max(0, node.retry?.maxRetries ?? 0);
      const retryDelayMs = Math.max(0, node.retry?.retryDelayMs ?? 100);
      const timeoutMs = node.timeoutMs ?? options.defaultTimeoutMs ?? 60_000;
      let attempts = 0;
      let lastError: Error | null = null;

      while (attempts <= maxRetries) {
        attempts += 1;
        emit({
          type: "node:start",
          runId,
          nodeId,
          nodeType: node.type,
          attempt: attempts,
          cacheKey,
          timestamp: new Date().toISOString(),
        });

        try {
          if (options.simulatedNodeDelayMs && options.simulatedNodeDelayMs > 0) {
            await new Promise((r) => setTimeout(r, options.simulatedNodeDelayMs));
          }

          const execResult = await withTimeout(
            def.execute({
              runId,
              node,
              inputs,
              inputLists,
              params: normalizedParams,
              dryRun,
              cacheKey,
              batchRow: options.batchRow,
              batchVariant: options.batchVariant,
              mediaExecutor: options.mediaExecutor,
              aiClient: options.aiClient,
              artifactWriter: options.artifactWriter,
              subgraphs: options.subgraphs,
              executeSubgraph: async (subWorkflow, injectedInputs) => {
                // Inject upstream input into subgraph's first node if present
                const subRun = await executeWorkflow(subWorkflow, {
                  ...options,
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
                emit({
                  type: "node:progress",
                  runId,
                  nodeId,
                  progress: Math.max(0, Math.min(100, progress)),
                  message,
                  timestamp: new Date().toISOString(),
                });
              },
              signal: options.signal,
            }),
            timeoutMs,
            nodeId
          );

          const nodeCost = Number((execResult.costUsd ?? def.estimatedCostUsd).toFixed(6));
          totalCostUsd = Number((totalCostUsd + nodeCost).toFixed(6));

          // Stamp CAS hash onto outputs so downstream keys chain cleanly
          const stampedOutputs: Record<string, ArtifactValue> = {};
          for (const [portId, val] of Object.entries(execResult.outputs)) {
            stampedOutputs[portId] = {
              ...val,
              hash: sha256Hex(`${cacheKey}:${portId}:${val.hash ?? ""}`).slice(0, 32),
            };
          }

          const primaryArtifact = Object.values(stampedOutputs)[0];
          await cas.set({
            hash: cacheKey,
            nodeType: def.type,
            nodeVersion: def.version,
            mimeType: primaryArtifact?.mimeType ?? "application/json",
            byteSize: estimateOutputsByteSize(stampedOutputs),
            filePath: primaryArtifact?.filePath,
            outputs: stampedOutputs,
            costUsd: nodeCost,
          });

          nodeOutputs.set(nodeId, stampedOutputs);
          if (execResult.activePorts) {
            nodeActivePorts.set(nodeId, new Set(execResult.activePorts));
          }

          const finishedAt = new Date().toISOString();
          const durationMs = Math.max(1, Date.now() - nodeStartMs);
          nodeRuns.push({
            id: makeId("nrun"),
            runId,
            nodeId,
            nodeType: node.type,
            nodeLabel,
            status: "completed",
            cacheHit: false,
            cacheKey,
            startedAt: nodeStartedAt,
            finishedAt,
            durationMs,
            costUsd: nodeCost,
            costSavedUsd: 0,
            attempts,
            outputs: stampedOutputs,
            preview: primaryArtifact?.preview,
          });
          emit({
            type: "node:done",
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
            runId,
            nodeId,
            nodeType: node.type,
            error: lastError.message,
            attempt: attempts,
            timestamp: new Date().toISOString(),
          });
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
        nodeRuns.push({
          id: makeId("nrun"),
          runId,
          nodeId,
          nodeType: node.type,
          nodeLabel,
          status: "failed",
          cacheHit: false,
          cacheKey,
          startedAt: nodeStartedAt,
          finishedAt,
          durationMs: Date.now() - nodeStartMs,
          costUsd: 0,
          costSavedUsd: 0,
          attempts,
          error: lastError.message,
        });
      }
    });
  }

  const finishedMs = Date.now();
  const finishedAt = new Date(finishedMs).toISOString();
  const status = options.signal?.aborted ? "cancelled" : fatalError ? "failed" : "completed";
  const durationMs = finishedMs - startedMs;

  const record: RunRecord = {
    id: runId,
    workflowId: workflow.id,
    workflowName: workflow.name,
    status,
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
  const cas = options.cas ?? new MemoryCasStore();
  const batchId = options.batchId ?? options.previousBatch?.id ?? makeId("batch");
  const now = new Date().toISOString();

  const rows: Array<Record<string, unknown>> =
    options.rows && options.rows.length > 0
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

  const previousCompleted = new Map<string, BatchMatrixJobResult>();
  if (options.previousBatch) {
    for (const r of options.previousBatch.results) {
      if (r.status === "completed") {
        previousCompleted.set(r.jobKey, r);
      }
    }
  }

  interface PendingJob {
    jobKey: string;
    rowIndex: number;
    row: Record<string, unknown>;
    variant: BatchVariant;
  }

  const jobs: PendingJob[] = [];
  for (let rowIndex = 0; rowIndex < rows.length; rowIndex++) {
    const row = rows[rowIndex]!;
    for (const variant of variants) {
      jobs.push({
        jobKey: `row_${rowIndex}__${variant.id}`,
        rowIndex,
        row,
        variant,
      });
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

    const outputsSummary: Record<string, string> = {};
    for (const nr of run.nodeRuns) {
      if (nr.preview?.summary) {
        outputsSummary[nr.nodeId] = nr.preview.summary;
      }
    }

    const jobResult: BatchMatrixJobResult = {
      jobKey: job.jobKey,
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
