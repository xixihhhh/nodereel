/**
 * Multi-Dimensional Batch Parameter Sweep Matrix Runner (`src/engine/sweep.ts`).
 * Expands Cartesian product grids across arbitrary DAG node parameters / template variables,
 * schedules runs in parallel or serial mode, shares a single SHA-256 CAS cache so common
 * upstream nodes execute once (100% cache hit across sibling variants), and emits structured
 * sweep telemetry + flamegraph profiles.
 * 100% browser-safe (zero `node:*` imports).
 */

import type {
  NodeDefinition,
  RunRecord,
  RunStatus,
  WorkflowDocument,
} from "../types/graph.js";
import { type CasStore, MemoryCasStore } from "./cas-memory.js";
import { canonicalStringify, sha256Hex } from "./hash.js";
import { type RunProfile, type SweepProfile, profileRun, profileSweep } from "./profiler.js";
import { type ExecuteWorkflowOptions, executeWorkflow } from "./runner.js";
import { NODE_REGISTRY } from "../nodes/registry.js";

export interface SweepAxis {
  /** Parameter identifier: "nodeId.paramKey", global "paramKey", or template variable "var:name". */
  key: string;
  /** Optional explicit target node ID. Overrides any prefix in `key`. */
  nodeId?: string;
  /** Optional human-readable axis label. */
  label?: string;
  /** Discrete values to sweep along this axis. */
  values: unknown[];
}

export interface SweepConfig {
  axes: SweepAxis[];
  /** Execution mode: parallel worker pool (default) or deterministic serial order. */
  schedule?: "parallel" | "serial";
  /** Maximum concurrent workflow runs when `schedule === "parallel"` (default 4). */
  maxConcurrency?: number;
  /** Hard guard against accidental combinatorial explosions (default 128). */
  maxCombinations?: number;
}

export interface SweepCombination {
  cellIndex: number;
  cellId: string;
  label: string;
  params: Record<string, unknown>;
}

export interface SweepCellResult {
  cellIndex: number;
  cellId: string;
  label: string;
  params: Record<string, unknown>;
  appliedOverrides: Record<string, Record<string, unknown>>;
  runId: string;
  status: RunStatus;
  verified: boolean;
  durationMs: number;
  totalNodes: number;
  cacheHits: number;
  cacheMisses: number;
  cacheHitRate: number;
  costUsd: number;
  costSavedUsd: number;
  artifactHashes: Record<string, string>;
  outputHash: string;
  profile: RunProfile;
  run: RunRecord;
  error?: string;
}

export interface SweepNodeReuse {
  nodeId: string;
  nodeType: string;
  nodeLabel: string;
  executions: number;
  cacheHits: number;
  cacheMisses: number;
  skipped: number;
  hitRate: number;
  totalDurationMs: number;
}

export interface SweepMatrixResult {
  id: string;
  workflowId: string;
  workflowName: string;
  status: RunStatus;
  schedule: "parallel" | "serial";
  maxConcurrency: number;
  axes: SweepAxis[];
  totalCombinations: number;
  completedCombinations: number;
  failedCombinations: number;
  startedAt: string;
  finishedAt: string;
  wallDurationMs: number;
  sumCellDurationMs: number;
  totalNodeExecutions: number;
  totalCacheHits: number;
  totalCacheMisses: number;
  overallCacheHitRate: number;
  nodeReuseSummary: SweepNodeReuse[];
  costUsd: number;
  costSavedUsd: number;
  cells: SweepCellResult[];
  profile: SweepProfile;
}

export interface RunParameterSweepOptions
  extends Omit<ExecuteWorkflowOptions, "runId" | "batchRow" | "batchVariant" | "maxConcurrency"> {
  sweepId?: string;
  /** Max concurrent nodes inside each cell's DAG run (default 4). */
  nodeConcurrency?: number;
  onRunDone?: (run: RunRecord) => void;
  onCellDone?: (cell: SweepCellResult, completedCount: number, totalCombinations: number) => void;
}

function makeSweepId(): string {
  return `sweep_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

function formatAxisValue(value: unknown): string {
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return JSON.stringify(value);
}

/**
 * Parses a CLI axis shorthand such as `trim.endSec=0.6,1.0` or `aspect=16:9,9:16`.
 */
export function parseAxisSpec(spec: string): SweepAxis {
  const eq = spec.indexOf("=");
  if (eq <= 0 || eq === spec.length - 1) {
    throw new Error(`Invalid axis spec "${spec}". Expected format: key=val1,val2`);
  }
  const key = spec.slice(0, eq).trim();
  const rawValues = spec
    .slice(eq + 1)
    .split(",")
    .map((v) => v.trim())
    .filter((v) => v.length > 0);
  if (!key || rawValues.length === 0) {
    throw new Error(`Axis "${spec}" must specify a non-empty key and at least one value.`);
  }
  const values = rawValues.map((token): unknown => {
    if (token === "true") return true;
    if (token === "false") return false;
    if (/^-?\d+(?:\.\d+)?$/.test(token)) return Number(token);
    return token;
  });
  return { key, values };
}

/**
 * Deterministically expands multi-dimensional sweep axes into their Cartesian product.
 */
export function expandParameterGrid(
  axes: SweepAxis[],
  maxCombinations = 128
): SweepCombination[] {
  if (!Array.isArray(axes) || axes.length === 0) {
    throw new Error("Parameter sweep requires at least one axis.");
  }

  let estimated = 1;
  const seenKeys = new Set<string>();
  for (const axis of axes) {
    const cleanKey = axis.nodeId ? `${axis.nodeId}.${axis.key}` : axis.key;
    if (!axis.key || typeof axis.key !== "string" || !axis.key.trim()) {
      throw new Error("Every sweep axis must have a non-empty key.");
    }
    if (!Array.isArray(axis.values) || axis.values.length === 0) {
      throw new Error(`Sweep axis "${cleanKey}" must provide at least one value.`);
    }
    if (seenKeys.has(cleanKey)) {
      throw new Error(`Duplicate sweep axis key "${cleanKey}".`);
    }
    seenKeys.add(cleanKey);
    estimated *= axis.values.length;
    if (estimated > maxCombinations) {
      throw new Error(
        `Sweep grid has ${estimated} combinations, exceeding maxCombinations (${maxCombinations}).`
      );
    }
  }

  let tuples: Array<Array<{ axis: SweepAxis; value: unknown }>> = [[]];
  for (const axis of axes) {
    const next: Array<Array<{ axis: SweepAxis; value: unknown }>> = [];
    for (const prefix of tuples) {
      for (const value of axis.values) {
        next.push([...prefix, { axis, value }]);
      }
    }
    tuples = next;
  }

  return tuples.map((entries, cellIndex) => {
    const params: Record<string, unknown> = {};
    const labelParts: string[] = [];
    for (const { axis, value } of entries) {
      const fullKey =
        axis.nodeId && !axis.key.startsWith(`${axis.nodeId}.`)
          ? `${axis.nodeId}.${axis.key}`
          : axis.key;
      params[fullKey] = value;
      labelParts.push(`${axis.label || fullKey}=${formatAxisValue(value)}`);
    }
    return {
      cellIndex,
      cellId: `cell_${cellIndex}`,
      label: labelParts.join(" × "),
      params,
    };
  });
}

function replaceTemplateVarInNode(
  node: WorkflowDocument["nodes"][number],
  varName: string,
  value: unknown
): Record<string, unknown> | null {
  const pattern = new RegExp(`\\{\\{\\s*${varName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*\\}\\}`, "g");
  const replacement = formatAxisValue(value);
  let changed = false;
  const overrides: Record<string, unknown> = {};

  for (const [paramKey, paramVal] of Object.entries(node.params)) {
    if (typeof paramVal === "string" && pattern.test(paramVal)) {
      pattern.lastIndex = 0;
      const updated = paramVal.replace(pattern, replacement);
      node.params[paramKey] = updated;
      overrides[paramKey] = updated;
      changed = true;
    }
  }
  return changed ? overrides : null;
}

/**
 * Applies a single Sweep cell's parameter assignments onto a cloned WorkflowDocument,
 * mutating ONLY targeted nodes so shared upstream nodes keep identical CAS keys.
 */
export function applySweepAssignments(
  workflow: WorkflowDocument,
  axes: SweepAxis[],
  cellParams: Record<string, unknown>,
  registry: Map<string, NodeDefinition> = NODE_REGISTRY
): { workflow: WorkflowDocument; appliedOverrides: Record<string, Record<string, unknown>> } {
  const cloned = structuredClone(workflow);
  const nodeById = new Map(cloned.nodes.map((n) => [n.id, n]));
  const appliedOverrides: Record<string, Record<string, unknown>> = {};

  const recordOverride = (nodeId: string, paramKey: string, val: unknown) => {
    appliedOverrides[nodeId] = { ...(appliedOverrides[nodeId] ?? {}), [paramKey]: val };
  };

  for (const axis of axes) {
    const fullKey =
      axis.nodeId && !axis.key.startsWith(`${axis.nodeId}.`)
        ? `${axis.nodeId}.${axis.key}`
        : axis.key;
    const value = cellParams[fullKey];

    // 1. Explicit nodeId targeting
    if (axis.nodeId) {
      const targetNode = nodeById.get(axis.nodeId);
      if (targetNode) {
        const paramKey = axis.key.startsWith(`${axis.nodeId}.`)
          ? axis.key.slice(axis.nodeId.length + 1)
          : axis.key;
        targetNode.params[paramKey] = structuredClone(value);
        recordOverride(targetNode.id, paramKey, value);
      }
      continue;
    }

    // 2. Explicit template variable substitution: `var:name` or `{{name}}`
    if (axis.key.startsWith("var:") || (axis.key.startsWith("{{") && axis.key.endsWith("}}"))) {
      const varName = axis.key.startsWith("var:")
        ? axis.key.slice(4).trim()
        : axis.key.slice(2, -2).trim();
      if (varName) {
        for (const node of cloned.nodes) {
          const replaced = replaceTemplateVarInNode(node, varName, value);
          if (replaced) {
            for (const [k, v] of Object.entries(replaced)) recordOverride(node.id, k, v);
          }
        }
      }
      continue;
    }

    // 3. Qualified `nodeId.paramKey`
    const dot = axis.key.indexOf(".");
    if (dot > 0) {
      const candidateNodeId = axis.key.slice(0, dot);
      const paramKey = axis.key.slice(dot + 1);
      const targetNode = nodeById.get(candidateNodeId);
      if (targetNode && paramKey) {
        targetNode.params[paramKey] = structuredClone(value);
        recordOverride(targetNode.id, paramKey, value);
        continue;
      }
    }

    // 4. Unqualified global parameter key: apply to nodes declaring that param key
    let matchedAny = false;
    for (const node of cloned.nodes) {
      const def = registry.get(node.type);
      const hasSchemaKey = def?.params.some((p) => p.key === axis.key) ?? false;
      const hasParamKey = Object.prototype.hasOwnProperty.call(node.params, axis.key);
      if (hasSchemaKey || hasParamKey) {
        node.params[axis.key] = structuredClone(value);
        recordOverride(node.id, axis.key, value);
        matchedAny = true;
      }
    }

    // Fallback: interpolate `{{key}}` in any string params if no node schema declared `key`
    if (!matchedAny) {
      for (const node of cloned.nodes) {
        const replaced = replaceTemplateVarInNode(node, axis.key, value);
        if (replaced) {
          for (const [k, v] of Object.entries(replaced)) recordOverride(node.id, k, v);
        }
      }
    }
  }

  return { workflow: cloned, appliedOverrides };
}

/**
 * Generates sensible default 2×2 parameter sweep axes for any workflow so upstream nodes
 * are demonstrably shared via CAS across combinations.
 */
export function suggestSweepAxes(
  workflow: WorkflowDocument,
  registry: Map<string, NodeDefinition> = NODE_REGISTRY
): SweepAxis[] {
  const byId = new Map(workflow.nodes.map((n) => [n.id, n]));

  if (workflow.id === "local-delivery" && byId.has("trim") && byId.has("save")) {
    return [
      { key: "trim.endSec", label: "Trim End (s)", values: [0.6, 1.0] },
      { key: "save.filename", label: "Output Name", values: ["cut-a.mp4", "cut-b.mp4"] },
    ];
  }
  if (workflow.id === "podcast-chapter-cut" && byId.has("burn") && byId.has("level")) {
    return [
      { key: "burn.stylePreset", label: "Caption Style", values: ["clean_box", "cinema_gold"] },
      { key: "level.targetLufs", label: "Target LUFS", values: [-14, -16] },
    ];
  }
  if (workflow.id === "social-multi-aspect-pack" && byId.has("portrait") && byId.has("brand")) {
    return [
      { key: "portrait.fitMode", label: "Fit Mode", values: ["cover", "contain"] },
      { key: "brand.text", label: "Watermark", values: ["NODEREEL", "STUDIO"] },
    ];
  }
  if (workflow.id === "ai-short-drama" && byId.has("shot_video") && byId.has("burn_captions")) {
    return [
      { key: "shot_video.model", label: "Video Model", values: ["seedance-2.6", "meta/muse-video-2"] },
      { key: "burn_captions.stylePreset", label: "Caption Style", values: ["cinema_gold", "reels_bold"] },
    ];
  }
  if (workflow.id === "ecommerce-batch-ads" && byId.has("brand_stamp") && byId.has("ctr_audit")) {
    return [
      { key: "brand_stamp.corner", label: "Badge Corner", values: ["bottom-right", "top-right"] },
      { key: "ctr_audit.platform", label: "Platform", values: ["xiaohongshu", "youtube"] },
    ];
  }

  // Generic heuristic: pick up to 2 downstream parameters from non-root nodes
  const targets = new Set(workflow.edges.map((e) => e.target));
  const candidates = [...workflow.nodes].sort((a, b) => {
    const aDown = targets.has(a.id) ? 1 : 0;
    const bDown = targets.has(b.id) ? 1 : 0;
    return bDown - aDown;
  });

  const axes: SweepAxis[] = [];
  for (const node of candidates) {
    if (axes.length >= 2) break;
    const def = registry.get(node.type);
    if (!def) continue;
    for (const schema of def.params) {
      if (axes.length >= 2) break;
      if (schema.type === "select" && schema.options && schema.options.length >= 2) {
        axes.push({
          key: `${node.id}.${schema.key}`,
          label: schema.labelEn,
          values: [schema.options[0]!.value, schema.options[1]!.value],
        });
        break;
      }
      if (schema.type === "number") {
        const cur = Number(node.params[schema.key] ?? schema.defaultValue ?? 1);
        const step = schema.step ?? 1;
        const alt =
          schema.max !== undefined && cur + step > schema.max
            ? Math.max(schema.min ?? cur - step, cur - step)
            : cur + step;
        if (alt !== cur) {
          axes.push({
            key: `${node.id}.${schema.key}`,
            label: schema.labelEn,
            values: [cur, alt],
          });
          break;
        }
      }
    }
  }

  if (axes.length === 0 && workflow.nodes[0]) {
    const first = workflow.nodes[0];
    const key = Object.keys(first.params)[0] ?? "text";
    const cur = first.params[key] ?? "variant-a";
    axes.push({ key: `${first.id}.${key}`, values: [cur, `${String(cur)}-b`] });
  }
  return axes;
}

function collectArtifactHashes(run: RunRecord): {
  artifactHashes: Record<string, string>;
  outputHash: string;
} {
  const artifactHashes: Record<string, string> = {};
  for (const nr of [...run.nodeRuns].sort((a, b) => a.nodeId.localeCompare(b.nodeId))) {
    const outputs = nr.outputs ? Object.entries(nr.outputs).sort(([a], [b]) => a.localeCompare(b)) : [];
    const primary = outputs[0]?.[1];
    if (primary) {
      artifactHashes[nr.nodeId] =
        primary.fileSha256 ?? primary.hash ?? nr.cacheKey ?? sha256Hex(canonicalStringify(primary.data));
    } else if (nr.cacheKey) {
      artifactHashes[nr.nodeId] = nr.cacheKey;
    }
  }
  const outputHash = sha256Hex(canonicalStringify(artifactHashes));
  return { artifactHashes, outputHash };
}

async function runPool<T>(
  items: T[],
  concurrency: number,
  worker: (item: T, idx: number) => Promise<void>
): Promise<void> {
  const limit = Math.max(1, Math.min(concurrency, items.length));
  let cursor = 0;
  async function next(): Promise<void> {
    while (cursor < items.length) {
      const idx = cursor++;
      await worker(items[idx]!, idx);
    }
  }
  await Promise.all(Array.from({ length: limit }, () => next()));
}

/**
 * Executes a multi-dimensional parameter sweep across a DAG workflow with full CAS deduplication.
 */
export async function runParameterSweep(
  workflow: WorkflowDocument,
  config: SweepConfig,
  options: RunParameterSweepOptions = {}
): Promise<SweepMatrixResult> {
  const registry = options.registry ?? NODE_REGISTRY;
  const cas: CasStore = options.cas ?? new MemoryCasStore();
  const schedule = config.schedule ?? "parallel";
  const maxConcurrency =
    schedule === "serial" ? 1 : Math.max(1, config.maxConcurrency ?? 4);
  const combinations = expandParameterGrid(config.axes, config.maxCombinations ?? 128);
  const sweepId = options.sweepId ?? makeSweepId();

  const startedMs = Date.now();
  const perfOrigin = typeof performance !== "undefined" ? performance.now() : startedMs;
  const elapsedMs = () => {
    const raw = typeof performance !== "undefined" ? performance.now() - perfOrigin : Date.now() - startedMs;
    return Math.max(0, Math.round(raw * 10) / 10);
  };
  const startedAt = new Date(startedMs).toISOString();

  const cellResults = new Array<SweepCellResult>(combinations.length);
  const cellOffsets = new Array<number>(combinations.length);
  let completedDoneCount = 0;

  await runPool(combinations, maxConcurrency, async (combo) => {
    const cellStartOffset = elapsedMs();
    cellOffsets[combo.cellIndex] = cellStartOffset;

    const { workflow: variantWorkflow, appliedOverrides } = applySweepAssignments(
      workflow,
      config.axes,
      combo.params,
      registry
    );

    const run = await executeWorkflow(variantWorkflow, {
      ...options,
      cas,
      registry,
      maxConcurrency: options.nodeConcurrency ?? 4,
      runId: `${sweepId}_c${combo.cellIndex}`,
    });

    options.onRunDone?.(run);

    const lookups = run.cacheHits + run.cacheMisses;
    const cacheHitRate = lookups > 0 ? Number((run.cacheHits / lookups).toFixed(4)) : 0;
    const { artifactHashes, outputHash } = collectArtifactHashes(run);
    const cellProfile = profileRun(run, variantWorkflow, {
      cellId: combo.cellId,
      cellLabel: combo.label,
      timeOriginOffsetMs: 0,
    });

    const cellResult: SweepCellResult = {
      cellIndex: combo.cellIndex,
      cellId: combo.cellId,
      label: combo.label,
      params: combo.params,
      appliedOverrides,
      runId: run.id,
      status: run.status,
      verified: run.verified,
      durationMs: run.durationMs,
      totalNodes: run.totalNodes,
      cacheHits: run.cacheHits,
      cacheMisses: run.cacheMisses,
      cacheHitRate,
      costUsd: run.costUsd,
      costSavedUsd: run.costSavedUsd,
      artifactHashes,
      outputHash,
      profile: cellProfile,
      run,
      error: run.error,
    };

    cellResults[combo.cellIndex] = cellResult;
    completedDoneCount += 1;
    options.onCellDone?.(cellResult, completedDoneCount, combinations.length);
  });

  const finishedMs = Date.now();
  const finishedAt = new Date(finishedMs).toISOString();
  const wallDurationMs = Math.max(0, finishedMs - startedMs);

  let completedCombinations = 0;
  let failedCombinations = 0;
  let sumCellDurationMs = 0;
  let totalCacheHits = 0;
  let totalCacheMisses = 0;
  let costUsd = 0;
  let costSavedUsd = 0;

  const nodeReuseMap = new Map<string, SweepNodeReuse>();
  for (const node of workflow.nodes) {
    const def = registry.get(node.type);
    nodeReuseMap.set(node.id, {
      nodeId: node.id,
      nodeType: node.type,
      nodeLabel: node.label || def?.labelEn || node.type,
      executions: 0,
      cacheHits: 0,
      cacheMisses: 0,
      skipped: 0,
      hitRate: 0,
      totalDurationMs: 0,
    });
  }

  for (const cell of cellResults) {
    if (cell.status === "completed") completedCombinations += 1;
    else failedCombinations += 1;
    sumCellDurationMs += cell.durationMs;
    totalCacheHits += cell.cacheHits;
    totalCacheMisses += cell.cacheMisses;
    costUsd = Number((costUsd + cell.costUsd).toFixed(6));
    costSavedUsd = Number((costSavedUsd + cell.costSavedUsd).toFixed(6));

    for (const nr of cell.run.nodeRuns) {
      const bucket = nodeReuseMap.get(nr.nodeId) ?? {
        nodeId: nr.nodeId,
        nodeType: nr.nodeType,
        nodeLabel: nr.nodeLabel,
        executions: 0,
        cacheHits: 0,
        cacheMisses: 0,
        skipped: 0,
        hitRate: 0,
        totalDurationMs: 0,
      };
      if (nr.status === "skipped") {
        bucket.skipped += 1;
      } else if (nr.cacheHit) {
        bucket.cacheHits += 1;
      } else {
        bucket.cacheMisses += 1;
        bucket.executions += 1;
        bucket.totalDurationMs += nr.durationMs;
      }
      nodeReuseMap.set(nr.nodeId, bucket);
    }
  }

  const nodeReuseSummary = [...nodeReuseMap.values()].map((item) => {
    const denom = item.cacheHits + item.cacheMisses;
    return {
      ...item,
      hitRate: denom > 0 ? Number((item.cacheHits / denom).toFixed(4)) : 0,
    };
  });

  const totalLookups = totalCacheHits + totalCacheMisses;
  const overallCacheHitRate =
    totalLookups > 0 ? Number((totalCacheHits / totalLookups).toFixed(4)) : 0;

  const sweepProfile = profileSweep({
    sweepId,
    workflowId: workflow.id,
    workflowName: workflow.name,
    startedAt,
    finishedAt,
    wallDurationMs,
    workflow,
    cells: cellResults.map((cell, idx) => ({
      cellId: cell.cellId,
      label: cell.label,
      run: cell.run,
      startOffsetMs: cellOffsets[idx] ?? 0,
    })),
  });

  return {
    id: sweepId,
    workflowId: workflow.id,
    workflowName: workflow.name,
    status: failedCombinations > 0 ? "failed" : "completed",
    schedule,
    maxConcurrency,
    axes: structuredClone(config.axes),
    totalCombinations: combinations.length,
    completedCombinations,
    failedCombinations,
    startedAt,
    finishedAt,
    wallDurationMs,
    sumCellDurationMs,
    totalNodeExecutions: totalLookups,
    totalCacheHits,
    totalCacheMisses,
    overallCacheHitRate,
    nodeReuseSummary,
    costUsd,
    costSavedUsd,
    cells: cellResults,
    profile: sweepProfile,
  };
}
