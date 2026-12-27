import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  LayoutGrid,
  Maximize2,
  Minus,
  Plus,
  Trash2,
} from "lucide-react";
import {
  NODE_CATEGORIES,
  type NodeDefinitionMetadata,
  type NodeRunRecord,
  PORT_COLORS,
  type PortDataType,
  type WorkflowDocument,
  canConnectPorts,
} from "../../../src/browser-engine.js";
import { type Locale, t } from "../i18n.js";
import {
  NODE_WIDTH,
  type Point,
  type Viewport,
  clampZoom,
  computeBezierPath,
  computeFitViewport,
  estimateNodeHeight,
  getPortAnchor,
  screenToWorld,
} from "../utils/geometry.js";
import { type DraftWireInfo, NodeCard } from "./NodeCard.js";

export interface NodeCanvasProps {
  workflow: WorkflowDocument;
  nodeMap: Map<string, NodeDefinitionMetadata>;
  locale: Locale;
  visible: boolean;
  selectedNodeId: string | null;
  nodeRuns: Record<string, NodeRunRecord>;
  isRunning: boolean;
  viewport: Viewport;
  onViewportChange: (vp: Viewport) => void;
  onSelectNode: (nodeId: string | null) => void;
  onMoveNodePreview: (nodeId: string, pos: Point) => void;
  onCommitNodeMove: (nodeId: string, pos: Point) => void;
  onConnectEdge: (
    sourceId: string,
    sourcePort: string,
    targetId: string,
    targetPort: string
  ) => void;
  onDeleteEdge: (edgeId: string) => void;
  onDeleteSelectedNode: () => void;
  onDropNewNode: (nodeType: string, worldPos: Point) => void;
  onAutoLayout: () => void;
  onIncompatibleWire: (fromType: PortDataType, toType: PortDataType) => void;
  fitTrigger: number;
}

export const NodeCanvas: React.FC<NodeCanvasProps> = ({
  workflow,
  nodeMap,
  locale,
  visible,
  selectedNodeId,
  nodeRuns,
  isRunning,
  viewport,
  onViewportChange,
  onSelectNode,
  onMoveNodePreview,
  onCommitNodeMove,
  onConnectEdge,
  onDeleteEdge,
  onDeleteSelectedNode,
  onDropNewNode,
  onAutoLayout,
  onIncompatibleWire,
  fitTrigger,
}) => {
  const stageRef = useRef<HTMLDivElement | null>(null);
  const [stageSize, setStageSize] = useState({ width: 920, height: 640 });
  const [isPanning, setIsPanning] = useState(false);
  const [spacePressed, setSpacePressed] = useState(false);
  const [draftWire, setDraftWire] = useState<(DraftWireInfo & { cursorWorld: Point }) | null>(null);

  const panStateRef = useRef<{ startX: number; startY: number; vpX: number; vpY: number } | null>(
    null
  );
  const dragNodeRef = useRef<{
    nodeId: string;
    startClientX: number;
    startClientY: number;
    origX: number;
    origY: number;
    lastPos: Point;
    moved: boolean;
  } | null>(null);

  // Measure canvas stage cleanly
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const update = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setStageSize({ width: rect.width, height: rect.height });
      }
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Auto-fit when template changes or fitTrigger increments (keeping cards legible at >= 0.56× on desktop)
  useEffect(() => {
    if (!stageRef.current) return;
    const rect = stageRef.current.getBoundingClientRect();
    const w = rect.width || stageSize.width;
    const h = rect.height || stageSize.height;
    if (w > 40 && h > 40) {
      const minReadable = workflow.tags?.includes("delivery") ? 0 : w < 600 ? 0.52 : 0.62;
      onViewportChange(computeFitViewport(workflow.nodes, w, h, w < 600 ? 20 : 38, minReadable));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fitTrigger, stageSize.width, stageSize.height]);

  // Track Spacebar for Space+Drag pan
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName)) return;
      if (e.code === "Space") setSpacePressed(true);
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === "Space") setSpacePressed(false);
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
    };
  }, []);

  const handleFitView = useCallback(() => {
    const rect = stageRef.current?.getBoundingClientRect();
    const w = rect?.width || stageSize.width;
    const h = rect?.height || stageSize.height;
    onViewportChange(computeFitViewport(workflow.nodes, w, h, w < 600 ? 28 : 60));
  }, [workflow.nodes, stageSize.width, stageSize.height, onViewportChange]);

  const handleZoomBy = useCallback(
    (factor: number, centerScreen?: Point) => {
      const cx = centerScreen?.x ?? stageSize.width / 2;
      const cy = centerScreen?.y ?? stageSize.height / 2;
      const nextZoom = clampZoom(viewport.zoom * factor);
      const scaleRatio = nextZoom / viewport.zoom;
      onViewportChange({
        zoom: nextZoom,
        x: Math.round(cx - (cx - viewport.x) * scaleRatio),
        y: Math.round(cy - (cy - viewport.y) * scaleRatio),
      });
    },
    [viewport, stageSize.width, stageSize.height, onViewportChange]
  );

  // Smooth wheel zoom anchored at cursor
  const handleWheel = useCallback(
    (e: React.WheelEvent) => {
      e.preventDefault();
      const rect = stageRef.current?.getBoundingClientRect();
      if (!rect) return;
      const cx = e.clientX - rect.left;
      const cy = e.clientY - rect.top;
      const factor = e.deltaY < 0 ? 1.1 : 0.91;
      handleZoomBy(factor, { x: cx, y: cy });
    },
    [handleZoomBy]
  );

  const handleStagePointerDown = useCallback(
    (e: React.PointerEvent) => {
      if (e.button === 1 || e.button === 0 || spacePressed) {
        if (e.target === e.currentTarget || (e.target as HTMLElement).dataset.canvasBg === "1") {
          onSelectNode(null);
        }
        panStateRef.current = {
          startX: e.clientX,
          startY: e.clientY,
          vpX: viewport.x,
          vpY: viewport.y,
        };
        setIsPanning(true);
        (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
      }
    },
    [spacePressed, viewport.x, viewport.y, onSelectNode]
  );

  const handleStagePointerMove = useCallback(
    (e: React.PointerEvent) => {
      const rect = stageRef.current?.getBoundingClientRect();
      if (draftWire && rect) {
        const worldPt = screenToWorld(e.clientX - rect.left, e.clientY - rect.top, viewport);
        setDraftWire((prev) => (prev ? { ...prev, cursorWorld: worldPt } : null));
        return;
      }

      if (dragNodeRef.current) {
        const d = dragNodeRef.current;
        const dx = (e.clientX - d.startClientX) / viewport.zoom;
        const dy = (e.clientY - d.startClientY) / viewport.zoom;
        if (Math.abs(dx) > 1 || Math.abs(dy) > 1) d.moved = true;
        const nextPos = {
          x: Math.round((d.origX + dx) / 4) * 4,
          y: Math.round((d.origY + dy) / 4) * 4,
        };
        d.lastPos = nextPos;
        onMoveNodePreview(d.nodeId, nextPos);
        return;
      }

      if (panStateRef.current) {
        const p = panStateRef.current;
        onViewportChange({
          zoom: viewport.zoom,
          x: Math.round(p.vpX + (e.clientX - p.startX)),
          y: Math.round(p.vpY + (e.clientY - p.startY)),
        });
      }
    },
    [draftWire, viewport, onMoveNodePreview, onViewportChange]
  );

  const handleStagePointerUp = useCallback(() => {
    if (dragNodeRef.current) {
      const d = dragNodeRef.current;
      dragNodeRef.current = null;
      if (d.moved) {
        onCommitNodeMove(d.nodeId, d.lastPos);
      }
    }
    if (panStateRef.current) {
      panStateRef.current = null;
      setIsPanning(false);
    }
    if (draftWire) {
      setDraftWire(null);
    }
  }, [draftWire, onCommitNodeMove]);

  const handleStartDragNode = useCallback(
    (e: React.PointerEvent, nodeId: string) => {
      if (spacePressed || e.button === 1) return;
      const target = workflow.nodes.find((n) => n.id === nodeId);
      if (!target) return;
      dragNodeRef.current = {
        nodeId,
        startClientX: e.clientX,
        startClientY: e.clientY,
        origX: target.position.x,
        origY: target.position.y,
        lastPos: { ...target.position },
        moved: false,
      };
    },
    [spacePressed, workflow.nodes]
  );

  const handleStartWire = useCallback(
    (e: React.PointerEvent, nodeId: string, portId: string, portType: PortDataType) => {
      const rect = stageRef.current?.getBoundingClientRect();
      if (!rect) return;
      const worldPt = screenToWorld(e.clientX - rect.left, e.clientY - rect.top, viewport);
      setDraftWire({
        sourceNodeId: nodeId,
        sourcePortId: portId,
        sourcePortType: portType,
        cursorWorld: worldPt,
      });
    },
    [viewport]
  );

  const handleCompleteWire = useCallback(
    (targetNodeId: string, targetPortId: string, targetPortType: PortDataType) => {
      if (!draftWire) return;
      if (draftWire.sourceNodeId === targetNodeId) {
        setDraftWire(null);
        return;
      }
      if (!canConnectPorts(draftWire.sourcePortType, targetPortType)) {
        onIncompatibleWire(draftWire.sourcePortType, targetPortType);
        setDraftWire(null);
        return;
      }
      onConnectEdge(draftWire.sourceNodeId, draftWire.sourcePortId, targetNodeId, targetPortId);
      setDraftWire(null);
    },
    [draftWire, onConnectEdge, onIncompatibleWire]
  );

  const nodeById = useMemo(
    () => new Map(workflow.nodes.map((n) => [n.id, n])),
    [workflow.nodes]
  );

  const renderedEdges = useMemo(() => {
    return workflow.edges
      .map((edge) => {
        const src = nodeById.get(edge.source);
        const dst = nodeById.get(edge.target);
        if (!src || !dst) return null;
        const srcDef = nodeMap.get(src.type);
        const dstDef = nodeMap.get(dst.type);
        const srcPort = srcDef?.outputs.find((p) => p.id === edge.sourcePort);
        const color = PORT_COLORS[srcPort?.type ?? "any"];
        const p1 = getPortAnchor(src, srcDef, "out", edge.sourcePort);
        const p2 = getPortAnchor(dst, dstDef, "in", edge.targetPort);
        const path = computeBezierPath(p1.x, p1.y, p2.x, p2.y);
        const srcStatus = nodeRuns[src.id]?.status;
        const dstStatus = nodeRuns[dst.id]?.status;
        const activeFlow = isRunning && (srcStatus === "running" || dstStatus === "running");
        return { edge, color, path, activeFlow };
      })
      .filter((item): item is NonNullable<typeof item> => item !== null);
  }, [workflow.edges, nodeById, nodeMap, nodeRuns, isRunning]);

  const draftPath = useMemo(() => {
    if (!draftWire) return null;
    const src = nodeById.get(draftWire.sourceNodeId);
    if (!src) return null;
    const srcDef = nodeMap.get(src.type);
    const p1 = getPortAnchor(src, srcDef, "out", draftWire.sourcePortId);
    return {
      path: computeBezierPath(p1.x, p1.y, draftWire.cursorWorld.x, draftWire.cursorWorld.y),
      color: PORT_COLORS[draftWire.sourcePortType],
    };
  }, [draftWire, nodeById, nodeMap]);

  // Minimap projection
  const minimap = useMemo(() => {
    const mmW = 172;
    const mmH = 110;
    const pad = 12;
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const n of workflow.nodes) {
      const h = estimateNodeHeight(nodeMap.get(n.type), Boolean(nodeRuns[n.id]?.preview));
      minX = Math.min(minX, n.position.x);
      minY = Math.min(minY, n.position.y);
      maxX = Math.max(maxX, n.position.x + NODE_WIDTH);
      maxY = Math.max(maxY, n.position.y + h);
    }
    if (!Number.isFinite(minX)) {
      minX = 0;
      minY = 0;
      maxX = 1200;
      maxY = 600;
    }
    const worldW = Math.max(400, maxX - minX + 200);
    const worldH = Math.max(240, maxY - minY + 160);
    const ox = minX - 100;
    const oy = minY - 80;
    const scale = Math.min((mmW - pad * 2) / worldW, (mmH - pad * 2) / worldH);
    const toMm = (wx: number, wy: number) => ({
      x: pad + (wx - ox) * scale,
      y: pad + (wy - oy) * scale,
    });

    const viewTopLeft = screenToWorld(0, 0, viewport);
    const viewBottomRight = screenToWorld(stageSize.width, stageSize.height, viewport);
    const vpMmTL = toMm(viewTopLeft.x, viewTopLeft.y);
    const vpMmBR = toMm(viewBottomRight.x, viewBottomRight.y);

    return { mmW, mmH, pad, ox, oy, scale, toMm, vpMmTL, vpMmBR };
  }, [workflow.nodes, nodeMap, nodeRuns, viewport, stageSize.width, stageSize.height]);

  const handleMinimapClick = (e: React.MouseEvent<SVGSVGElement>) => {
    e.stopPropagation();
    const rect = e.currentTarget.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;
    const targetWorldX = (mx - minimap.pad) / minimap.scale + minimap.ox;
    const targetWorldY = (my - minimap.pad) / minimap.scale + minimap.oy;
    onViewportChange({
      zoom: viewport.zoom,
      x: Math.round(stageSize.width / 2 - targetWorldX * viewport.zoom),
      y: Math.round(stageSize.height / 2 - targetWorldY * viewport.zoom),
    });
  };

  const gridSize = Math.max(12, Math.round(24 * viewport.zoom));

  return (
    <main
      ref={stageRef}
      className={`nr-canvas-stage${isPanning ? " panning" : ""}${visible ? "" : " mobile-hidden"}`}
      data-canvas-bg="1"
      data-testid="node-canvas-stage"
      style={{
        backgroundImage: "radial-gradient(circle, #1E232D 1.25px, transparent 1.25px)",
        backgroundSize: `${gridSize}px ${gridSize}px`,
        backgroundPosition: `${viewport.x}px ${viewport.y}px`,
      }}
      onWheel={handleWheel}
      onPointerDown={handleStagePointerDown}
      onPointerMove={handleStagePointerMove}
      onPointerUp={handleStagePointerUp}
      onPointerCancel={handleStagePointerUp}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes("application/x-nodereel-type")) {
          e.preventDefault();
          e.dataTransfer.dropEffect = "copy";
        }
      }}
      onDrop={(e) => {
        const nodeType = e.dataTransfer.getData("application/x-nodereel-type");
        if (!nodeType) return;
        e.preventDefault();
        const rect = stageRef.current?.getBoundingClientRect();
        if (!rect) return;
        const pt = screenToWorld(e.clientX - rect.left, e.clientY - rect.top, viewport);
        onDropNewNode(nodeType, { x: Math.round(pt.x - NODE_WIDTH / 2), y: Math.round(pt.y - 36) });
      }}
    >
      <div
        className="nr-canvas-world"
        style={{
          transform: `translate3d(${viewport.x}px, ${viewport.y}px, 0) scale(${viewport.zoom})`,
        }}
      >
        <svg className="nr-wires-svg" width="1" height="1" aria-label="Workflow connections">
          {renderedEdges.map(({ edge, color, path, activeFlow }) => (
            <g className="nr-wire-group" key={edge.id}>
              <path
                d={path}
                className="nr-wire-hit"
                onClick={(e) => {
                  e.stopPropagation();
                  onDeleteEdge(edge.id);
                }}
              >
                <title>{t(locale, "clickWireHint")}</title>
              </path>
              <path
                d={path}
                className="nr-wire-path"
                stroke={color}
                style={{ color }}
                opacity={0.88}
              />
              {activeFlow && (
                <path d={path} className="nr-wire-flow" stroke="#FFFFFF" opacity={0.85} />
              )}
            </g>
          ))}

          {draftPath && (
            <path
              d={draftPath.path}
              className="nr-wire-path"
              stroke={draftPath.color}
              strokeDasharray="6 6"
              opacity={0.95}
            />
          )}
        </svg>

        {workflow.nodes.map((node) => (
          <NodeCard
            key={node.id}
            node={node}
            def={nodeMap.get(node.type)}
            locale={locale}
            selected={selectedNodeId === node.id}
            runtimeRecord={nodeRuns[node.id]}
            draftWire={draftWire}
            onSelect={(id) => onSelectNode(id)}
            onStartDragNode={handleStartDragNode}
            onStartWire={handleStartWire}
            onCompleteWire={handleCompleteWire}
          />
        ))}
      </div>

      {/* Bottom-Left Canvas HUD */}
      <div
        className="nr-canvas-hud"
        onPointerDown={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          className="nr-btn nr-btn-icon"
          onClick={() => handleZoomBy(0.85)}
          title={t(locale, "zoomOut")}
          aria-label={t(locale, "zoomOut")}
        >
          <Minus size={13} />
        </button>
        <span className="mono" style={{ fontSize: 11.5, minWidth: 42, textAlign: "center" }}>
          {Math.round(viewport.zoom * 100)}%
        </span>
        <button
          type="button"
          className="nr-btn nr-btn-icon"
          onClick={() => handleZoomBy(1.18)}
          title={t(locale, "zoomIn")}
          aria-label={t(locale, "zoomIn")}
        >
          <Plus size={13} />
        </button>

        <div className="nr-divider" />

        <button
          type="button"
          className="nr-btn nr-btn-icon"
          onClick={handleFitView}
          title={`${t(locale, "fitView")} (F)`}
          aria-label={t(locale, "fitView")}
          data-testid="fit-view-btn"
        >
          <Maximize2 size={13} />
        </button>
        <button
          type="button"
          className="nr-btn nr-btn-icon"
          onClick={onAutoLayout}
          title={`${t(locale, "autoLayout")} (L)`}
          aria-label={t(locale, "autoLayout")}
          data-testid="auto-layout-btn"
        >
          <LayoutGrid size={13} />
        </button>
        {selectedNodeId && (
          <button
            type="button"
            className="nr-btn nr-btn-icon nr-btn-danger"
            onClick={onDeleteSelectedNode}
            title={`${t(locale, "deleteNode")} (Del)`}
            aria-label={t(locale, "deleteNode")}
          >
            <Trash2 size={13} />
          </button>
        )}

        <span className="nr-hud-stat mono">
          {workflow.nodes.length} {t(locale, "nodesCount")} · {workflow.edges.length}{" "}
          {t(locale, "wiresCount")}
        </span>
      </div>

      {/* Bottom-Right Interactive Minimap */}
      <svg
        className="nr-minimap"
        width={minimap.mmW}
        height={minimap.mmH}
        viewBox={`0 0 ${minimap.mmW} ${minimap.mmH}`}
        onPointerDown={(e) => e.stopPropagation()}
        onClick={handleMinimapClick}
        aria-label="Canvas minimap"
      >
        {workflow.nodes.map((n) => {
          const def = nodeMap.get(n.type);
          const color =
            NODE_CATEGORIES.find((c) => c.id === def?.category)?.accentColor ?? "#64748B";
          const pos = minimap.toMm(n.position.x, n.position.y);
          const w = Math.max(5, NODE_WIDTH * minimap.scale);
          const h = Math.max(4, 140 * minimap.scale);
          const isSel = selectedNodeId === n.id;
          return (
            <rect
              key={n.id}
              x={pos.x}
              y={pos.y}
              width={w}
              height={h}
              rx={1.5}
              fill={color}
              opacity={isSel ? 1 : 0.62}
              stroke={isSel ? "#FFFFFF" : "none"}
              strokeWidth={1}
            />
          );
        })}

        <rect
          x={minimap.vpMmTL.x}
          y={minimap.vpMmTL.y}
          width={Math.max(14, minimap.vpMmBR.x - minimap.vpMmTL.x)}
          height={Math.max(10, minimap.vpMmBR.y - minimap.vpMmTL.y)}
          fill="rgba(241, 245, 249, 0.06)"
          stroke="#94A3B8"
          strokeWidth={1}
          rx={2}
        />
      </svg>
    </main>
  );
};
