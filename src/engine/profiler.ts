/**
 * Run & Sweep Profiler with Critical Path analysis, concurrency lane packing,
 * and standalone SVG flamegraph export.
 * 100% browser-safe (zero `node:*` imports).
 */

import type {
  ExecutionMode,
  NodeRunRecord,
  NodeRunStatus,
  RunRecord,
  RunStatus,
  WorkflowDocument,
} from "../types/graph.js";
import { detectCyclesAndSchedule } from "./dag.js";

export interface FlamegraphSpan {
  id: string;
  runId: string;
  cellId?: string;
  cellLabel?: string;
  nodeId: string;
  nodeType: string;
  nodeLabel: string;
  status: NodeRunStatus;
  cacheHit: boolean;
  executionMode: ExecutionMode;
  verified: boolean;
  startMs: number;
  endMs: number;
  durationMs: number;
  layer: number;
  lane: number;
  isCritical: boolean;
  cacheKey: string;
  costUsd: number;
  costSavedUsd: number;
  error?: string;
}

export interface RunProfile {
  kind: "run";
  runId: string;
  workflowId: string;
  workflowName: string;
  status: RunStatus;
  startedAt: string;
  finishedAt: string;
  wallDurationMs: number;
  totalComputeMs: number;
  parallelismFactor: number;
  totalNodes: number;
  cacheHits: number;
  cacheMisses: number;
  skippedNodes: number;
  cacheHitRate: number;
  criticalPath: string[];
  criticalPathDurationMs: number;
  laneCount: number;
  spans: FlamegraphSpan[];
}

export interface SweepProfile {
  kind: "sweep";
  sweepId: string;
  workflowId: string;
  workflowName: string;
  startedAt: string;
  finishedAt: string;
  wallDurationMs: number;
  totalComputeMs: number;
  parallelismFactor: number;
  totalCombinations: number;
  totalCacheHits: number;
  totalCacheMisses: number;
  overallCacheHitRate: number;
  criticalPath: string[];
  criticalPathDurationMs: number;
  criticalCellId?: string;
  laneCount: number;
  spans: FlamegraphSpan[];
  cellProfiles: RunProfile[];
}

export interface FlamegraphSvgOptions {
  width?: number;
  title?: string;
  locale?: "en" | "zh";
  highlightCacheHits?: boolean;
  highlightCriticalPath?: boolean;
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

function computeLayerMap(graph?: WorkflowDocument): Map<string, number> {
  const layerMap = new Map<string, number>();
  if (!graph) return layerMap;
  const schedule = detectCyclesAndSchedule(graph);
  if (schedule.hasCycle) return layerMap;
  schedule.layers.forEach((layer, idx) => {
    for (const nodeId of layer) {
      layerMap.set(nodeId, idx);
    }
  });
  return layerMap;
}

function computeNodeWeight(nr: NodeRunRecord, startMs: number, endMs: number): number {
  if (nr.status === "skipped" || nr.cacheHit) return 0;
  if (nr.durationMs > 0) return nr.durationMs;
  return Math.max(0, round1(endMs - startMs));
}

function computeCriticalPath(
  nodeRuns: NodeRunRecord[],
  spanTiming: Map<string, { startMs: number; endMs: number }>,
  graph?: WorkflowDocument
): { path: string[]; durationMs: number } {
  if (nodeRuns.length === 0) return { path: [], durationMs: 0 };

  const runByNode = new Map<string, NodeRunRecord>();
  for (const nr of nodeRuns) {
    runByNode.set(nr.nodeId, nr);
  }

  const weights = new Map<string, number>();
  for (const nr of nodeRuns) {
    const timing = spanTiming.get(nr.nodeId) ?? { startMs: 0, endMs: nr.durationMs };
    weights.set(nr.nodeId, computeNodeWeight(nr, timing.startMs, timing.endMs));
  }

  const incoming = new Map<string, string[]>();
  for (const nr of nodeRuns) {
    incoming.set(nr.nodeId, []);
  }

  let topoOrder: string[] = [];
  if (graph && graph.edges.length > 0) {
    for (const edge of graph.edges) {
      if (runByNode.has(edge.source) && runByNode.has(edge.target)) {
        const list = incoming.get(edge.target)!;
        if (!list.includes(edge.source)) list.push(edge.source);
      }
    }
    const schedule = detectCyclesAndSchedule(graph);
    if (!schedule.hasCycle) {
      for (const layer of schedule.layers) {
        for (const id of layer) {
          if (runByNode.has(id)) topoOrder.push(id);
        }
      }
    }
  }

  // Append any remaining nodes (e.g. legacy runs without snapshot) sorted by start time
  const inTopo = new Set(topoOrder);
  const remaining = [...nodeRuns]
    .filter((nr) => !inTopo.has(nr.nodeId))
    .sort((a, b) => {
      const ta = spanTiming.get(a.nodeId)?.startMs ?? 0;
      const tb = spanTiming.get(b.nodeId)?.startMs ?? 0;
      return ta - tb || a.nodeId.localeCompare(b.nodeId);
    })
    .map((nr) => nr.nodeId);
  topoOrder = [...topoOrder, ...remaining];

  const dpWeight = new Map<string, number>();
  const dpDepth = new Map<string, number>();
  const prev = new Map<string, string | null>();

  for (const nodeId of topoOrder) {
    const nr = runByNode.get(nodeId)!;
    const ownWeight = weights.get(nodeId) ?? 0;
    const preds = (incoming.get(nodeId) ?? []).filter((p) => runByNode.get(p)?.status !== "skipped");

    let bestPred: string | null = null;
    let bestWeight = -1;
    let bestDepth = -1;

    for (const pred of preds) {
      const pw = dpWeight.get(pred) ?? 0;
      const pd = dpDepth.get(pred) ?? 0;
      if (pw > bestWeight || (pw === bestWeight && pd > bestDepth)) {
        bestWeight = pw;
        bestDepth = pd;
        bestPred = pred;
      }
    }

    if (nr.status === "skipped") {
      dpWeight.set(nodeId, 0);
      dpDepth.set(nodeId, 0);
      prev.set(nodeId, null);
    } else if (bestPred !== null) {
      dpWeight.set(nodeId, round1(bestWeight + ownWeight));
      dpDepth.set(nodeId, bestDepth + 1);
      prev.set(nodeId, bestPred);
    } else {
      dpWeight.set(nodeId, round1(ownWeight));
      dpDepth.set(nodeId, 1);
      prev.set(nodeId, null);
    }
  }

  let endNode: string | null = null;
  let maxWeight = -1;
  let maxDepth = -1;
  for (const nodeId of topoOrder) {
    const nr = runByNode.get(nodeId)!;
    if (nr.status === "skipped") continue;
    const w = dpWeight.get(nodeId) ?? 0;
    const d = dpDepth.get(nodeId) ?? 0;
    if (w > maxWeight || (w === maxWeight && d > maxDepth)) {
      maxWeight = w;
      maxDepth = d;
      endNode = nodeId;
    }
  }

  if (!endNode) return { path: [], durationMs: 0 };

  const path: string[] = [];
  let cursor: string | null = endNode;
  while (cursor !== null) {
    path.push(cursor);
    cursor = prev.get(cursor) ?? null;
  }
  path.reverse();

  return {
    path,
    durationMs: Math.max(0, round1(maxWeight)),
  };
}

/**
 * Builds a structured flamegraph profile with critical path & lane packing for a single RunRecord.
 */
export function profileRun(
  run: RunRecord,
  workflow?: WorkflowDocument,
  meta?: { cellId?: string; cellLabel?: string; timeOriginOffsetMs?: number }
): RunProfile {
  const graph = workflow ?? run.snapshot?.workflow;
  const layerMap = computeLayerMap(graph);
  const runStartWall = Date.parse(run.startedAt) || 0;
  const baseOffset = meta?.timeOriginOffsetMs ?? 0;

  const spanTiming = new Map<string, { startMs: number; endMs: number }>();

  const rawSpans = run.nodeRuns.map((nr, idx) => {
    let localStart: number;
    let localEnd: number;

    if (nr.startOffsetMs !== undefined && nr.endOffsetMs !== undefined) {
      localStart = Math.max(0, round1(nr.startOffsetMs));
      localEnd = Math.max(localStart, round1(nr.endOffsetMs));
    } else {
      const parsedStart = Date.parse(nr.startedAt);
      const parsedEnd = nr.finishedAt ? Date.parse(nr.finishedAt) : parsedStart + nr.durationMs;
      localStart = Number.isFinite(parsedStart) ? Math.max(0, parsedStart - runStartWall) : idx;
      const wallSpan = Number.isFinite(parsedEnd) ? Math.max(0, parsedEnd - runStartWall) : localStart + nr.durationMs;
      localEnd = Math.max(localStart + (nr.cacheHit ? 0 : nr.durationMs), wallSpan);
    }

    spanTiming.set(nr.nodeId, { startMs: localStart, endMs: localEnd });

    return {
      nr,
      startMs: round1(baseOffset + localStart),
      endMs: round1(baseOffset + localEnd),
      layer: layerMap.get(nr.nodeId) ?? 0,
    };
  });

  const critical = computeCriticalPath(run.nodeRuns, spanTiming, graph);
  const criticalSet = new Set(critical.path);

  // Greedy interval packing into concurrency lanes
  const sorted = [...rawSpans].sort(
    (a, b) => a.startMs - b.startMs || a.layer - b.layer || a.nr.nodeId.localeCompare(b.nr.nodeId)
  );
  const laneEnds: number[] = [];

  const spans: FlamegraphSpan[] = sorted.map((item) => {
    const visualEnd = Math.max(item.endMs, item.startMs + 0.05);
    let assignedLane = -1;
    for (let i = 0; i < laneEnds.length; i++) {
      if (laneEnds[i]! <= item.startMs) {
        assignedLane = i;
        break;
      }
    }
    if (assignedLane === -1) {
      assignedLane = laneEnds.length;
      laneEnds.push(visualEnd);
    } else {
      laneEnds[assignedLane] = visualEnd;
    }

    return {
      id: item.nr.id,
      runId: run.id,
      cellId: meta?.cellId,
      cellLabel: meta?.cellLabel,
      nodeId: item.nr.nodeId,
      nodeType: item.nr.nodeType,
      nodeLabel: item.nr.nodeLabel,
      status: item.nr.status,
      cacheHit: item.nr.cacheHit,
      executionMode: item.nr.executionMode,
      verified: item.nr.verified,
      startMs: item.startMs,
      endMs: item.endMs,
      durationMs: item.nr.cacheHit ? 0 : item.nr.durationMs,
      layer: item.layer,
      lane: assignedLane,
      isCritical: criticalSet.has(item.nr.nodeId),
      cacheKey: item.nr.cacheKey,
      costUsd: item.nr.costUsd,
      costSavedUsd: item.nr.costSavedUsd,
      error: item.nr.error,
    };
  });

  const maxSpanEnd = spans.reduce((m, s) => Math.max(m, s.endMs - baseOffset), 0);
  const wallDurationMs = Math.max(run.durationMs, round1(maxSpanEnd), 0);
  const totalComputeMs = spans.reduce((sum, s) => sum + (s.cacheHit ? 0 : s.durationMs), 0);
  const skippedNodes = spans.filter((s) => s.status === "skipped").length;
  const lookups = run.cacheHits + run.cacheMisses;

  return {
    kind: "run",
    runId: run.id,
    workflowId: run.workflowId,
    workflowName: run.workflowName,
    status: run.status,
    startedAt: run.startedAt,
    finishedAt: run.finishedAt ?? run.startedAt,
    wallDurationMs,
    totalComputeMs: round1(totalComputeMs),
    parallelismFactor: wallDurationMs > 0 ? Math.max(1, Number((totalComputeMs / wallDurationMs).toFixed(2))) : 1,
    totalNodes: run.totalNodes,
    cacheHits: run.cacheHits,
    cacheMisses: run.cacheMisses,
    skippedNodes,
    cacheHitRate: lookups > 0 ? Number((run.cacheHits / lookups).toFixed(4)) : 0,
    criticalPath: critical.path,
    criticalPathDurationMs: critical.durationMs,
    laneCount: Math.max(1, laneEnds.length),
    spans,
  };
}

/**
 * Builds a unified multi-cell flamegraph profile across all combinations in a Parameter Sweep.
 */
export function profileSweep(params: {
  sweepId: string;
  workflowId: string;
  workflowName: string;
  startedAt: string;
  finishedAt: string;
  wallDurationMs: number;
  workflow?: WorkflowDocument;
  cells: Array<{
    cellId: string;
    label: string;
    run: RunRecord;
    startOffsetMs: number;
  }>;
}): SweepProfile {
  const cellProfiles: RunProfile[] = [];
  const allSpans: FlamegraphSpan[] = [];
  let nextLaneBase = 0;

  let totalComputeMs = 0;
  let totalCacheHits = 0;
  let totalCacheMisses = 0;
  let slowestProfile: RunProfile | undefined;
  let slowestCellId: string | undefined;

  for (const cell of params.cells) {
    const prof = profileRun(cell.run, params.workflow, {
      cellId: cell.cellId,
      cellLabel: cell.label,
      timeOriginOffsetMs: cell.startOffsetMs,
    });
    cellProfiles.push(prof);
    totalComputeMs += prof.totalComputeMs;
    totalCacheHits += prof.cacheHits;
    totalCacheMisses += prof.cacheMisses;

    if (
      !slowestProfile ||
      prof.criticalPathDurationMs > slowestProfile.criticalPathDurationMs ||
      (prof.criticalPathDurationMs === slowestProfile.criticalPathDurationMs &&
        prof.wallDurationMs > slowestProfile.wallDurationMs)
    ) {
      slowestProfile = prof;
      slowestCellId = cell.cellId;
    }

    for (const span of prof.spans) {
      allSpans.push({
        ...span,
        lane: nextLaneBase + span.lane,
      });
    }
    nextLaneBase += prof.laneCount;
  }

  const maxSpanEnd = allSpans.reduce((m, s) => Math.max(m, s.endMs), 0);
  const wallDurationMs = Math.max(params.wallDurationMs, round1(maxSpanEnd), 0);
  const lookups = totalCacheHits + totalCacheMisses;

  return {
    kind: "sweep",
    sweepId: params.sweepId,
    workflowId: params.workflowId,
    workflowName: params.workflowName,
    startedAt: params.startedAt,
    finishedAt: params.finishedAt,
    wallDurationMs,
    totalComputeMs: round1(totalComputeMs),
    parallelismFactor: wallDurationMs > 0 ? Math.max(1, Number((totalComputeMs / wallDurationMs).toFixed(2))) : 1,
    totalCombinations: params.cells.length,
    totalCacheHits,
    totalCacheMisses,
    overallCacheHitRate: lookups > 0 ? Number((totalCacheHits / lookups).toFixed(4)) : 0,
    criticalPath: slowestProfile?.criticalPath ?? [],
    criticalPathDurationMs: slowestProfile?.criticalPathDurationMs ?? 0,
    criticalCellId: slowestCellId,
    laneCount: Math.max(1, nextLaneBase),
    spans: allSpans,
    cellProfiles,
  };
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function spanColors(
  span: FlamegraphSpan,
  highlightCacheHits: boolean,
  highlightCriticalPath: boolean
): { fill: string; stroke: string; text: string } {
  if (span.status === "failed") {
    return { fill: "#7F1D1D", stroke: "#EF4444", text: "#FECACA" };
  }
  if (span.status === "skipped") {
    return { fill: "#1E293B", stroke: "#475569", text: "#94A3B8" };
  }
  if (span.cacheHit) {
    return highlightCacheHits
      ? { fill: "#065F46", stroke: "#10B981", text: "#A7F3D0" }
      : { fill: "#134E4A", stroke: "#2DD4BF", text: "#CCFBF1" };
  }
  if (span.isCritical && highlightCriticalPath) {
    return { fill: "#9A3412", stroke: "#FF4D2E", text: "#FED7AA" };
  }
  return { fill: "#1E3A5F", stroke: "#3B82F6", text: "#DBEAFE" };
}

/**
 * Renders a self-contained, interactive-tooltip SVG flamegraph for either a RunProfile or SweepProfile.
 * Safe to open directly in any browser or embed in reports.
 */
export function renderFlamegraphSvg(
  profile: RunProfile | SweepProfile,
  options: FlamegraphSvgOptions = {}
): string {
  const width = Math.max(480, Math.round(options.width ?? 960));
  const padX = 20;
  const headerHeight = 68;
  const axisHeight = 24;
  const laneHeight = 26;
  const laneGap = 6;
  const footerHeight = 30;
  const chartWidth = width - padX * 2;
  const lanesHeight = profile.laneCount * (laneHeight + laneGap) + 8;
  const totalHeight = headerHeight + axisHeight + lanesHeight + footerHeight;

  const highlightCache = options.highlightCacheHits !== false;
  const highlightCritical = options.highlightCriticalPath !== false;
  const zh = options.locale === "zh";

  const hitPct = Math.round(
    (profile.kind === "run" ? profile.cacheHitRate : profile.overallCacheHitRate) * 100
  );
  const hits = profile.kind === "run" ? profile.cacheHits : profile.totalCacheHits;
  const misses = profile.kind === "run" ? profile.cacheMisses : profile.totalCacheMisses;

  const title =
    options.title ??
    (profile.kind === "sweep"
      ? `${profile.workflowName} · Sweep (${profile.totalCombinations} variants)`
      : `${profile.workflowName} · Run ${profile.runId}`);

  const subtitle = zh
    ? `总耗时 ${profile.wallDurationMs}ms · CAS 命中率 ${hitPct}% (${hits}H/${misses}M) · 关键路径 ${profile.criticalPathDurationMs}ms (${profile.criticalPath.join(" → ") || "—"})`
    : `Wall ${profile.wallDurationMs}ms · CAS Hit ${hitPct}% (${hits}H/${misses}M) · Critical Path ${profile.criticalPathDurationMs}ms (${profile.criticalPath.join(" → ") || "—"})`;

  const domainMs = Math.max(profile.wallDurationMs, ...profile.spans.map((s) => s.endMs), 1);
  const scaleX = (ms: number) => padX + (ms / domainMs) * chartWidth;

  const ticks = 5;
  const gridLines: string[] = [];
  for (let i = 0; i <= ticks; i++) {
    const ratio = i / ticks;
    const x = round1(padX + ratio * chartWidth);
    const msLabel = `${round1(ratio * domainMs)}ms`;
    gridLines.push(
      `<line x1="${x}" y1="${headerHeight + axisHeight}" x2="${x}" y2="${headerHeight + axisHeight + lanesHeight}" stroke="#1F2530" stroke-width="1" />`
    );
    gridLines.push(
      `<text x="${x}" y="${headerHeight + 16}" fill="#64748B" font-size="10" text-anchor="${
        i === 0 ? "start" : i === ticks ? "end" : "middle"
      }" font-family="ui-monospace,SFMono-Regular,Menlo,monospace">${escapeXml(msLabel)}</text>`
    );
  }

  const barElements = profile.spans.map((span) => {
    const rawX = scaleX(span.startMs);
    const rawEnd = scaleX(span.endMs);
    const barW = Math.max(8, round1(rawEnd - rawX));
    const x = Math.min(round1(rawX), padX + chartWidth - barW);
    const y = headerHeight + axisHeight + 4 + span.lane * (laneHeight + laneGap);
    const colors = spanColors(span, highlightCache, highlightCritical);
    const prefix = span.cellLabel ? `[${span.cellLabel}] ` : "";
    const tag = span.cacheHit ? "CAS HIT" : `${span.durationMs}ms`;
    const shortText = `${span.nodeId} · ${tag}`;
    const maxChars = Math.max(0, Math.floor((barW - 10) / 6.2));
    const visibleLabel =
      maxChars >= 4
        ? shortText.length > maxChars
          ? `${shortText.slice(0, maxChars - 1)}…`
          : shortText
        : "";
    const tooltip = `${prefix}${span.nodeLabel} (${span.nodeId} · ${span.nodeType}) | ${
      span.cacheHit ? "CAS CACHE HIT (0ms)" : `${span.status.toUpperCase()} · ${span.durationMs}ms`
    } | ${span.startMs}ms → ${span.endMs}ms${span.isCritical ? " | CRITICAL PATH" : ""}`;

    return [
      `<g data-node-id="${escapeXml(span.nodeId)}" data-cache-hit="${span.cacheHit}" data-critical="${span.isCritical}">`,
      `<title>${escapeXml(tooltip)}</title>`,
      `<rect x="${x}" y="${y}" width="${barW}" height="${laneHeight}" rx="4" fill="${colors.fill}" stroke="${colors.stroke}" stroke-width="${
        span.isCritical && highlightCritical ? "1.6" : "1"
      }" />`,
      visibleLabel
        ? `<text x="${round1(x + 5)}" y="${round1(y + 16.5)}" fill="${colors.text}" font-size="10.5" font-family="ui-monospace,SFMono-Regular,Menlo,monospace">${escapeXml(visibleLabel)}</text>`
        : "",
      `</g>`,
    ].join("");
  });

  const legendY = totalHeight - 11;
  const legendItems = [
    { color: "#10B981", label: zh ? "CAS 缓存命中" : "CAS Cache Hit" },
    { color: "#FF4D2E", label: zh ? "关键路径" : "Critical Path" },
    { color: "#3B82F6", label: zh ? "并行计算节点" : "Computed Node" },
    { color: "#EF4444", label: zh ? "失败" : "Failed" },
  ];
  let lx = padX;
  const legendSvg = legendItems
    .map((item) => {
      const part = `<rect x="${lx}" y="${legendY - 9}" width="10" height="10" rx="2" fill="${item.color}" /><text x="${lx + 14}" y="${legendY}" fill="#94A3B8" font-size="10.5" font-family="Inter,system-ui,sans-serif">${escapeXml(item.label)}</text>`;
      lx += item.label.length * 8 + 44;
      return part;
    })
    .join("");

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${totalHeight}" viewBox="0 0 ${width} ${totalHeight}" role="img" aria-label="${escapeXml(title)}">`,
    `<rect width="${width}" height="${totalHeight}" fill="#0B0D10" />`,
    `<rect x="0" y="0" width="${width}" height="${headerHeight}" fill="#14171D" />`,
    `<line x1="0" y1="${headerHeight}" x2="${width}" y2="${headerHeight}" stroke="#262E3C" stroke-width="1" />`,
    `<text x="${padX}" y="26" fill="#F1F5F9" font-size="14" font-weight="700" font-family="Inter,system-ui,sans-serif">${escapeXml(title)}</text>`,
    `<text x="${padX}" y="48" fill="#94A3B8" font-size="11" font-family="ui-monospace,SFMono-Regular,Menlo,monospace">${escapeXml(subtitle)}</text>`,
    ...gridLines,
    ...barElements,
    `<line x1="0" y1="${totalHeight - footerHeight}" x2="${width}" y2="${totalHeight - footerHeight}" stroke="#1F2530" stroke-width="1" />`,
    legendSvg,
    `</svg>`,
  ].join("\n");
}
