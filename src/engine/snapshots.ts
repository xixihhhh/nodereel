import type { RunSnapshot, WorkflowDocument } from "../types/graph.js";
import { canonicalStringify } from "./hash.js";

// Workflow documents can contain user-supplied extension parameters. Do not
// copy credentials into history, comparisons or restored graphs.
function clean<T>(value: T): T {
  return JSON.parse(JSON.stringify(value, (key, item) => {
    if (/^(?:api[_-]?key|authorization|access[_-]?token|refresh[_-]?token|password|secret|token|webhook[_-]?secret)$/i.test(key)) return undefined;
    if ((key === "workflow" || key === "objectInfo") && typeof item === "string" && item.trim().startsWith("{")) {
      // The ComfyUI editor accepts both objects and pasted JSON. Feed the
      // latter through this same field filter before preserving a snapshot.
      try { return JSON.parse(item); } catch { return undefined; }
    }
    if (typeof item === "string" && /^https?:\/\//i.test(item)) {
      try {
        const url = new URL(item);
        const privateParams = [...url.searchParams.keys()].filter((name) => /token|api[_-]?key|signature|secret|password|^sig$/i.test(name));
        if (privateParams.length || url.username || url.password) {
          url.username = url.password = "";
          for (const name of privateParams) url.searchParams.delete(name);
          return url.toString();
        }
      } catch { /* Keep non-URL text as written. */ }
    }
    return item;
  })) as T;
}

export function captureSnapshot(snapshot: RunSnapshot): RunSnapshot {
  return clean(snapshot);
}

export interface WorkflowChange {
  path: string;
  before?: unknown;
  after?: unknown;
}

/** Match nodes and edges by ID so layout-only array reordering stays quiet. */
export function compareWorkflow(snapshot: RunSnapshot, current: WorkflowDocument): WorkflowChange[] {
  const changes: WorkflowChange[] = [];
  const compare = (path: string, before: unknown, after: unknown) => {
    if (canonicalStringify(before) === canonicalStringify(after)) return;
    if (before && after && typeof before === "object" && typeof after === "object" &&
        !Array.isArray(before) && !Array.isArray(after)) {
      for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
        compare(path ? `${path}.${key}` : key,
          (before as Record<string, unknown>)[key], (after as Record<string, unknown>)[key]);
      }
      return;
    }
    changes.push({ path, before, after });
  };
  const indexed = ({ nodes, edges, createdAt: _c, updatedAt: _u, ...rest }: WorkflowDocument) => ({
    ...rest,
    nodes: Object.fromEntries(nodes.map((node) => [node.id, node])),
    edges: Object.fromEntries(edges.map((edge) => [edge.id, edge])),
  });
  compare("", indexed(snapshot.workflow), indexed(clean(current)));
  return changes;
}
