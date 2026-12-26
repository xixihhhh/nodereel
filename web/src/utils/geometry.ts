/**
 * Pure canvas geometry, Bezier wire routing, viewport math, and undo/redo stack helpers.
 * Zero DOM globals required — 100% unit-testable in Node & Vitest.
 */

import type { NodeDefinitionMetadata, WorkflowDocument, WorkflowNode } from "../../../src/types/graph.js";

export const NODE_WIDTH = 264;
export const NODE_ACCENT_HEIGHT = 3;
export const NODE_HEADER_HEIGHT = 44;
export const NODE_PORTS_PADDING_TOP = 6;
export const NODE_PORT_ROW_HEIGHT = 24;
export const MIN_ZOOM = 0.25;
export const MAX_ZOOM = 2.0;

export interface Viewport {
  x: number;
  y: number;
  zoom: number;
}

export interface Point {
  x: number;
  y: number;
}

export function clampZoom(zoom: number): number {
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Number(zoom.toFixed(3))));
}

export function screenToWorld(screenX: number, screenY: number, viewport: Viewport): Point {
  return {
    x: (screenX - viewport.x) / viewport.zoom,
    y: (screenY - viewport.y) / viewport.zoom,
  };
}

export function worldToScreen(worldX: number, worldY: number, viewport: Viewport): Point {
  return {
    x: worldX * viewport.zoom + viewport.x,
    y: worldY * viewport.zoom + viewport.y,
  };
}

/**
 * Computes exact port socket center in world coordinates matching NodeCard CSS layout.
 */
export function getPortAnchor(
  node: WorkflowNode,
  def: NodeDefinitionMetadata | undefined,
  direction: "in" | "out",
  portId: string
): Point {
  const list = direction === "in" ? def?.inputs ?? [] : def?.outputs ?? [];
  const idx = Math.max(
    0,
    list.findIndex((p) => p.id === portId)
  );
  const y =
    node.position.y +
    NODE_ACCENT_HEIGHT +
    NODE_HEADER_HEIGHT +
    NODE_PORTS_PADDING_TOP +
    idx * NODE_PORT_ROW_HEIGHT +
    NODE_PORT_ROW_HEIGHT / 2;
  const x = direction === "in" ? node.position.x : node.position.x + NODE_WIDTH;
  return { x, y };
}

/**
 * Estimates node card height for fit-to-viewport & minimap calculations.
 */
export function estimateNodeHeight(
  def: NodeDefinitionMetadata | undefined,
  hasPreview: boolean
): number {
  const rows = Math.max(1, def?.inputs.length ?? 1, def?.outputs.length ?? 1);
  const base = NODE_ACCENT_HEIGHT + NODE_HEADER_HEIGHT + NODE_PORTS_PADDING_TOP * 2 + rows * NODE_PORT_ROW_HEIGHT;
  return base + (hasPreview ? 112 : 24);
}

/**
 * Smooth horizontal cubic Bezier wire path (`M ... C ...`).
 */
export function computeBezierPath(x1: number, y1: number, x2: number, y2: number): string {
  const dx = Math.abs(x2 - x1);
  const offset = Math.max(54, Math.min(220, dx * 0.48 + (x2 < x1 ? 65 : 0)));
  const c1x = x1 + offset;
  const c2x = x2 - offset;
  return `M ${x1.toFixed(1)} ${y1.toFixed(1)} C ${c1x.toFixed(1)} ${y1.toFixed(1)}, ${c2x.toFixed(1)} ${y2.toFixed(1)}, ${x2.toFixed(1)} ${y2.toFixed(1)}`;
}

/**
 * Fits all workflow nodes cleanly inside the visible canvas rectangle.
 * When `minReadableZoom` is set (initial load), ensures cards stay legible while framing
 * the core pipeline nicely instead of shrinking wide DAGs to microscopic scale.
 */
export function computeFitViewport(
  nodes: WorkflowNode[],
  canvasWidth: number,
  canvasHeight: number,
  padding = 48,
  minReadableZoom = 0
): Viewport {
  if (nodes.length === 0 || canvasWidth <= 0 || canvasHeight <= 0) {
    return { x: 40, y: 40, zoom: 0.9 };
  }
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  for (const n of nodes) {
    minX = Math.min(minX, n.position.x);
    minY = Math.min(minY, n.position.y);
    maxX = Math.max(maxX, n.position.x + NODE_WIDTH);
    maxY = Math.max(maxY, n.position.y + 215);
  }

  const graphW = Math.max(200, maxX - minX);
  const graphH = Math.max(160, maxY - minY);
  const availW = Math.max(120, canvasWidth - padding * 2);
  const availH = Math.max(120, canvasHeight - padding * 2);
  const fitZoom = Math.min(availW / graphW, availH / graphH, 1.0);
  const zoom = clampZoom(Math.max(fitZoom, minReadableZoom));

  // If zoomed in past full graph width, frame the hero middle-left pipeline cleanly
  const x =
    graphW * zoom > availW
      ? Math.round(padding - minX * zoom - Math.min(260 * zoom, (graphW * zoom - availW) * 0.32))
      : Math.round((canvasWidth - graphW * zoom) / 2 - minX * zoom);
  const y = Math.round((canvasHeight - graphH * zoom) / 2 - minY * zoom);
  return { x, y, zoom };
}

export function formatByteSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * Immutable bounded undo/redo stack for WorkflowDocument edits.
 */
export interface HistoryStack<T> {
  past: T[];
  present: T;
  future: T[];
  limit: number;
}

export function createHistoryStack<T>(initial: T, limit = 40): HistoryStack<T> {
  return {
    past: [],
    present: structuredClone(initial),
    future: [],
    limit,
  };
}

export function pushHistory<T>(stack: HistoryStack<T>, next: T): HistoryStack<T> {
  const past = [...stack.past, structuredClone(stack.present)].slice(-stack.limit);
  return {
    past,
    present: structuredClone(next),
    future: [],
    limit: stack.limit,
  };
}

export function undoHistory<T>(stack: HistoryStack<T>): HistoryStack<T> {
  if (stack.past.length === 0) return stack;
  const previous = stack.past[stack.past.length - 1]!;
  return {
    past: stack.past.slice(0, -1),
    present: structuredClone(previous),
    future: [structuredClone(stack.present), ...stack.future].slice(0, stack.limit),
    limit: stack.limit,
  };
}

export function redoHistory<T>(stack: HistoryStack<T>): HistoryStack<T> {
  if (stack.future.length === 0) return stack;
  const next = stack.future[0]!;
  return {
    past: [...stack.past, structuredClone(stack.present)].slice(-stack.limit),
    present: structuredClone(next),
    future: stack.future.slice(1),
    limit: stack.limit,
  };
}

export function cloneWorkflow(wf: WorkflowDocument): WorkflowDocument {
  return structuredClone(wf);
}
