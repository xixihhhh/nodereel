/**
 * Typed DAG compiler: Kahn + DFS cycle path detection, topological layer scheduling,
 * partial re-execution upstream/downstream slicing, subgraph expansion, and auto-layout.
 * 100% browser-safe (zero Node built-ins).
 */

import {
  type NodeDefinition,
  type ValidationIssue,
  type ValidationResult,
  type WorkflowDocument,
  type WorkflowEdge,
  type WorkflowNode,
  canConnectPorts,
} from "../types/graph.js";
import { inspectWorkflowModels } from "../nodes/model-catalog.js";

export interface CycleDetectionResult {
  hasCycle: boolean;
  cyclePath: string[];
  layers: string[][];
}

/**
 * Runs Kahn's algorithm to produce parallel topological execution layers.
 * If any nodes remain unscheduled, runs DFS on the residual subgraph to extract
 * a concrete human-readable cycle path (e.g., ["n1", "n2", "n3", "n1"]).
 */
export function detectCyclesAndSchedule(workflow: WorkflowDocument): CycleDetectionResult {
  const activeNodes = workflow.nodes.filter((n) => !n.disabled);
  const nodeIds = new Set(activeNodes.map((n) => n.id));
  const adjacency = new Map<string, string[]>();
  const inDegree = new Map<string, number>();

  for (const node of activeNodes) {
    adjacency.set(node.id, []);
    inDegree.set(node.id, 0);
  }

  for (const edge of workflow.edges) {
    if (!nodeIds.has(edge.source) || !nodeIds.has(edge.target)) continue;
    if (edge.source === edge.target) {
      return {
        hasCycle: true,
        cyclePath: [edge.source, edge.target],
        layers: [],
      };
    }
    const list = adjacency.get(edge.source)!;
    if (!list.includes(edge.target)) {
      list.push(edge.target);
      inDegree.set(edge.target, (inDegree.get(edge.target) ?? 0) + 1);
    }
  }

  const layers: string[][] = [];
  let frontier = activeNodes
    .map((n) => n.id)
    .filter((id) => (inDegree.get(id) ?? 0) === 0)
    .sort();
  let scheduled = 0;

  while (frontier.length > 0) {
    layers.push(frontier);
    scheduled += frontier.length;
    const nextFrontier: string[] = [];

    for (const u of frontier) {
      for (const v of adjacency.get(u) ?? []) {
        const deg = (inDegree.get(v) ?? 0) - 1;
        inDegree.set(v, deg);
        if (deg === 0) {
          nextFrontier.push(v);
        }
      }
    }
    frontier = nextFrontier.sort();
  }

  if (scheduled === activeNodes.length) {
    return { hasCycle: false, cyclePath: [], layers };
  }

  // Residual nodes contain at least one cycle — extract exact cycle path via DFS.
  const remaining = new Set(
    activeNodes.map((n) => n.id).filter((id) => (inDegree.get(id) ?? 0) > 0)
  );
  const color = new Map<string, 0 | 1 | 2>(); // 0=white, 1=gray, 2=black
  const stack: string[] = [];
  let foundCycle: string[] = [];

  function dfs(u: string): boolean {
    color.set(u, 1);
    stack.push(u);
    for (const v of adjacency.get(u) ?? []) {
      if (!remaining.has(v)) continue;
      const state = color.get(v) ?? 0;
      if (state === 1) {
        const idx = stack.indexOf(v);
        foundCycle = [...stack.slice(idx), v];
        return true;
      }
      if (state === 0 && dfs(v)) return true;
    }
    stack.pop();
    color.set(u, 2);
    return false;
  }

  for (const id of [...remaining].sort()) {
    if ((color.get(id) ?? 0) === 0 && dfs(id)) break;
  }

  return {
    hasCycle: true,
    cyclePath: foundCycle.length > 0 ? foundCycle : [...remaining],
    layers: [],
  };
}

export function topologicalLayers(workflow: WorkflowDocument): string[][] {
  const result = detectCyclesAndSchedule(workflow);
  if (result.hasCycle) {
    throw new Error(`Cycle detected in workflow graph: ${result.cyclePath.join(" -> ")}`);
  }
  return result.layers;
}

export function validateWorkflow(
  workflow: WorkflowDocument,
  registry?: Map<string, NodeDefinition> | Record<string, NodeDefinition>
): ValidationResult {
  const issues: ValidationIssue[] = [];
  const lookup = (type: string): NodeDefinition | undefined => {
    if (!registry) return undefined;
    return registry instanceof Map ? registry.get(type) : registry[type];
  };

  if (!workflow.nodes || workflow.nodes.length === 0) {
    issues.push({
      severity: "error",
      code: "EMPTY_WORKFLOW",
      message: "Workflow has no nodes.",
    });
    return { valid: false, issues, layers: [] };
  }

  const nodeMap = new Map<string, WorkflowNode>();
  for (const node of workflow.nodes) {
    if (nodeMap.has(node.id)) {
      issues.push({
        severity: "error",
        code: "DUPLICATE_NODE_ID",
        nodeId: node.id,
        message: `Duplicate node id "${node.id}".`,
      });
      continue;
    }
    nodeMap.set(node.id, node);

    if (registry && !lookup(node.type)) {
      issues.push({
        severity: "error",
        code: "UNKNOWN_NODE_TYPE",
        nodeId: node.id,
        message: `Unknown node type "${node.type}" on node "${node.id}".`,
      });
    }
  }

  const incomingByTargetPort = new Map<string, Set<string>>();

  for (const edge of workflow.edges) {
    if (edge.source === edge.target) {
      issues.push({
        severity: "error",
        code: "SELF_LOOP",
        edgeId: edge.id,
        nodeId: edge.source,
        message: `Edge "${edge.id}" forms a self-loop on node "${edge.source}".`,
      });
      continue;
    }

    const srcNode = nodeMap.get(edge.source);
    const dstNode = nodeMap.get(edge.target);

    if (!srcNode) {
      issues.push({
        severity: "error",
        code: "MISSING_SOURCE_NODE",
        edgeId: edge.id,
        message: `Edge "${edge.id}" references missing source node "${edge.source}".`,
      });
      continue;
    }
    if (!dstNode) {
      issues.push({
        severity: "error",
        code: "MISSING_TARGET_NODE",
        edgeId: edge.id,
        message: `Edge "${edge.id}" references missing target node "${edge.target}".`,
      });
      continue;
    }

    const dstPorts = incomingByTargetPort.get(dstNode.id) ?? new Set<string>();
    dstPorts.add(edge.targetPort);
    incomingByTargetPort.set(dstNode.id, dstPorts);

    if (registry) {
      const srcDef = lookup(srcNode.type);
      const dstDef = lookup(dstNode.type);
      const srcPort = srcDef?.outputs.find((p) => p.id === edge.sourcePort);
      const dstPort = dstDef?.inputs.find((p) => p.id === edge.targetPort);

      if (srcDef && !srcPort) {
        issues.push({
          severity: "error",
          code: "UNKNOWN_SOURCE_PORT",
          edgeId: edge.id,
          nodeId: srcNode.id,
          message: `Node "${srcNode.id}" (${srcNode.type}) has no output port "${edge.sourcePort}".`,
        });
      }
      if (dstDef && !dstPort) {
        issues.push({
          severity: "error",
          code: "UNKNOWN_TARGET_PORT",
          edgeId: edge.id,
          nodeId: dstNode.id,
          message: `Node "${dstNode.id}" (${dstNode.type}) has no input port "${edge.targetPort}".`,
        });
      }
      if (srcPort && dstPort && !canConnectPorts(srcPort.type, dstPort.type)) {
        issues.push({
          severity: "error",
          code: "INCOMPATIBLE_PORT_TYPES",
          edgeId: edge.id,
          message: `Incompatible wire "${edge.id}": ${srcNode.id}.${srcPort.id} (${srcPort.type}) cannot connect to ${dstNode.id}.${dstPort.id} (${dstPort.type}).`,
        });
      }
    }
  }

  // Warn on unconnected required inputs (keeps validation helpful without blocking partial drafts unless error)
  if (registry) {
    for (const node of workflow.nodes) {
      if (node.disabled) continue;
      const def = lookup(node.type);
      if (!def) continue;
      const connectedPorts = incomingByTargetPort.get(node.id) ?? new Set<string>();
      for (const inputPort of def.inputs) {
        if (inputPort.required && !connectedPorts.has(inputPort.id)) {
          issues.push({
            severity: "warning",
            code: "MISSING_REQUIRED_INPUT",
            nodeId: node.id,
            message: `Node "${node.id}" (${node.type}) required input "${inputPort.id}" is not wired.`,
          });
        }
      }
    }
  }

  // Warn on retired/deprecated AI models (keeps historical workflow JSON loadable and dry-run compatible)
  const modelAudit = inspectWorkflowModels(workflow);
  for (const finding of modelAudit.deprecated) {
    issues.push({
      severity: "warning",
      code: "DEPRECATED_MODEL",
      nodeId: finding.nodeId,
      message: finding.message,
    });
  }

  const schedule = detectCyclesAndSchedule(workflow);
  if (schedule.hasCycle) {
    issues.push({
      severity: "error",
      code: "CYCLE_DETECTED",
      cyclePath: schedule.cyclePath,
      message: `Cycle detected in workflow graph: ${schedule.cyclePath.join(" -> ")}.`,
    });
  }

  const hasError = issues.some((i) => i.severity === "error");
  return {
    valid: !hasError,
    issues,
    layers: schedule.layers,
    cyclePath: schedule.hasCycle ? schedule.cyclePath : undefined,
  };
}

/** Collects a node and all downstream descendants reachable via outgoing edges. */
export function collectDownstream(workflow: WorkflowDocument, fromNodeId: string): Set<string> {
  const result = new Set<string>();
  const adj = new Map<string, string[]>();
  for (const edge of workflow.edges) {
    const list = adj.get(edge.source) ?? [];
    list.push(edge.target);
    adj.set(edge.source, list);
  }
  const queue = [fromNodeId];
  while (queue.length > 0) {
    const curr = queue.shift()!;
    if (result.has(curr)) continue;
    result.add(curr);
    for (const next of adj.get(curr) ?? []) {
      if (!result.has(next)) queue.push(next);
    }
  }
  return result;
}

/** Collects target nodes and all upstream ancestors required to compute them. */
export function collectUpstream(workflow: WorkflowDocument, targetNodeIds: string[]): Set<string> {
  const result = new Set<string>();
  const revAdj = new Map<string, string[]>();
  for (const edge of workflow.edges) {
    const list = revAdj.get(edge.target) ?? [];
    list.push(edge.source);
    revAdj.set(edge.target, list);
  }
  const queue = [...targetNodeIds];
  while (queue.length > 0) {
    const curr = queue.shift()!;
    if (result.has(curr)) continue;
    result.add(curr);
    for (const prev of revAdj.get(curr) ?? []) {
      if (!result.has(prev)) queue.push(prev);
    }
  }
  return result;
}

/**
 * Expands any `flow.subgraph` nodes that declare an inline `subgraphWorkflow` or match
 * an entry in `subgraphs` into a flat DAG with namespaced node IDs (`<parentId>__<childId>`).
 */
export function expandSubgraphs(
  workflow: WorkflowDocument,
  subgraphs: Record<string, WorkflowDocument> = {}
): WorkflowDocument {
  const newNodes: WorkflowNode[] = [];
  const newEdges: WorkflowEdge[] = [];
  const expandedMap = new Map<
    string,
    { entryNodeId: string; exitNodeId: string; entryPort: string; exitPort: string }
  >();

  for (const node of workflow.nodes) {
    if (node.type !== "flow.subgraph" || node.disabled) {
      newNodes.push(node);
      continue;
    }

    const refId = typeof node.params.subgraphId === "string" ? node.params.subgraphId : "";
    const inlineSub =
      node.params.subgraphWorkflow &&
      typeof node.params.subgraphWorkflow === "object" &&
      Array.isArray((node.params.subgraphWorkflow as WorkflowDocument).nodes)
        ? (node.params.subgraphWorkflow as WorkflowDocument)
        : subgraphs[refId];

    if (!inlineSub || inlineSub.nodes.length === 0) {
      // Keep as pass-through executable node if no concrete subgraph body is attached.
      newNodes.push(node);
      continue;
    }

    const layers = topologicalLayers(inlineSub);
    const firstLayer = layers[0] ?? [];
    const lastLayer = layers[layers.length - 1] ?? [];
    const entryChildId = firstLayer[0] ?? inlineSub.nodes[0]!.id;
    const exitChildId = lastLayer[lastLayer.length - 1] ?? inlineSub.nodes[inlineSub.nodes.length - 1]!.id;

    for (const child of inlineSub.nodes) {
      newNodes.push({
        ...child,
        id: `${node.id}__${child.id}`,
        position: {
          x: node.position.x + child.position.x * 0.5,
          y: node.position.y + child.position.y * 0.5,
        },
      });
    }
    for (const edge of inlineSub.edges) {
      newEdges.push({
        ...edge,
        id: `${node.id}__${edge.id}`,
        source: `${node.id}__${edge.source}`,
        target: `${node.id}__${edge.target}`,
      });
    }

    const entryPort =
      typeof node.params.entryPort === "string" && node.params.entryPort
        ? node.params.entryPort
        : "in";
    const exitPort =
      typeof node.params.exitPort === "string" && node.params.exitPort
        ? node.params.exitPort
        : "out";

    expandedMap.set(node.id, {
      entryNodeId: `${node.id}__${entryChildId}`,
      exitNodeId: `${node.id}__${exitChildId}`,
      entryPort,
      exitPort,
    });
  }

  for (const edge of workflow.edges) {
    const srcExpanded = expandedMap.get(edge.source);
    const dstExpanded = expandedMap.get(edge.target);
    newEdges.push({
      ...edge,
      source: srcExpanded ? srcExpanded.exitNodeId : edge.source,
      sourcePort: srcExpanded ? srcExpanded.exitPort : edge.sourcePort,
      target: dstExpanded ? dstExpanded.entryNodeId : edge.target,
      targetPort: dstExpanded ? dstExpanded.entryPort : edge.targetPort,
    });
  }

  return {
    ...workflow,
    nodes: newNodes,
    edges: newEdges,
  };
}

/**
 * Computes clean left-to-right topological column coordinates for Auto-Layout DAG tidy.
 */
export function autoLayoutWorkflow(
  workflow: WorkflowDocument,
  options: { columnGap?: number; rowGap?: number; startX?: number; startY?: number } = {}
): WorkflowDocument {
  const columnGap = options.columnGap ?? 340;
  const rowGap = options.rowGap ?? 210;
  const startX = options.startX ?? 80;
  const startY = options.startY ?? 90;

  const schedule = detectCyclesAndSchedule(workflow);
  const layers =
    !schedule.hasCycle && schedule.layers.length > 0
      ? schedule.layers
      : [workflow.nodes.map((n) => n.id)];

  const maxRows = Math.max(1, ...layers.map((l) => l.length));
  const totalHeight = (maxRows - 1) * rowGap;
  const positions = new Map<string, { x: number; y: number }>();

  layers.forEach((layer, colIdx) => {
    const layerHeight = (layer.length - 1) * rowGap;
    const offsetY = startY + Math.round((totalHeight - layerHeight) / 2);
    layer.forEach((nodeId, rowIdx) => {
      positions.set(nodeId, {
        x: startX + colIdx * columnGap,
        y: offsetY + rowIdx * rowGap,
      });
    });
  });

  return {
    ...workflow,
    nodes: workflow.nodes.map((node) => ({
      ...node,
      position: positions.get(node.id) ?? node.position,
    })),
  };
}
