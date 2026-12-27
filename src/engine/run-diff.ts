import type { ArtifactValue, NodeRunRecord, RunRecord } from "../types/graph.js";
import { captureSnapshot, type WorkflowChange } from "./snapshots.js";
import { canonicalStringify, sha256Hex } from "./hash.js";

export interface ArtifactSummary {
  port: string;
  name: string;
  mimeType: string;
  bytes: number;
  digest?: string;
  verified: boolean;
  summary: string;
}

export interface RunSide {
  type: string;
  label: string;
  status: NodeRunRecord["status"];
  cacheHit: boolean;
  verified: boolean;
  durationMs: number;
  artifacts: ArtifactSummary[];
}

function summarize(artifact: ArtifactValue, port: string): ArtifactSummary {
  const name = artifact.filePath?.split(/[\\/]/).pop()?.replace(/^[0-9a-f]{64}_/, "") ?? port;
  const saved = artifact.data as { mimeType?: unknown; sourceType?: unknown } | undefined;
  const mimeType = saved?.sourceType && typeof saved.mimeType === "string" ? saved.mimeType : artifact.mimeType;
  return {
    port, name, mimeType, bytes: artifact.byteSize,
    digest: artifact.fileSha256 ?? sha256Hex(artifact.text ?? canonicalStringify(artifact.data)), verified: artifact.verified === true,
    // Avoid showing an absolute local path, a prompt or encoded preview bytes.
    summary: [artifact.preview.resolution, artifact.preview.durationSec != null ? `${artifact.preview.durationSec}s` : "",
      artifact.preview.fps ? `${artifact.preview.fps}fps` : "", artifact.preview.lufs != null ? `${artifact.preview.lufs} LUFS` : ""]
      .filter(Boolean).join(" · "),
  };
}

function side(node?: NodeRunRecord): RunSide | undefined {
  if (!node) return;
  return {
    type: node.nodeType, label: node.nodeLabel, status: node.status,
    verified: node.verified, durationMs: node.durationMs, cacheHit: node.cacheHit,
    artifacts: Object.entries(node.outputs ?? {}).sort(([a], [b]) => a.localeCompare(b))
      .map(([port, asset]) => summarize(asset, port)),
  };
}

/** Compare immutable effective inputs and receipts. Never use the current canvas. */
export function compareRuns(left: RunRecord, right: RunRecord) {
  const a = left.snapshot && captureSnapshot(left.snapshot);
  const b = right.snapshot && captureSnapshot(right.snapshot);
  const parameters: WorkflowChange[] = [];
  const diff = (path: string, before: unknown, after: unknown) => {
    if (before === after || (before !== undefined && after !== undefined &&
        canonicalStringify(before) === canonicalStringify(after))) return;
    if (before && after && typeof before === "object" && typeof after === "object" &&
        !Array.isArray(before) && !Array.isArray(after)) {
      for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
        diff(path ? `${path}.${key}` : key, (before as Record<string, unknown>)[key], (after as Record<string, unknown>)[key]);
      }
    } else parameters.push({ path, before, after });
  };
  if (a && b) {
    diff("", a.parameters, b.parameters);
    for (const field of ["nodeVersions", "batchRow", "batchVariant", "dryRun", "fromNodeId"] as const) diff(field, a[field], b[field]);
  }
  const oldNodes = new Map(left.nodeRuns.map(n => [n.nodeId, n]));
  const newNodes = new Map(right.nodeRuns.map(n => [n.nodeId, n]));
  const ids = new Set([...oldNodes.keys(), ...newNodes.keys()]);
  const nodes = [...ids].map(id => {
    const before = side(oldNodes.get(id)), after = side(newNodes.get(id));
    return {
      id, before, after,
      durationDeltaMs: before && after ? after.durationMs - before.durationMs : undefined,
      outputChanged: canonicalStringify(before?.artifacts) !== canonicalStringify(after?.artifacts),
    };
  });
  return {
    durationDeltaMs: right.durationMs - left.durationMs,
    snapshotsAvailable: Boolean(a && b), parameters, nodes,
  };
}
