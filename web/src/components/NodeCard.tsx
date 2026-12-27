import { progressLabel } from "../utils/demo-nodes.js";
import React from "react";
import {
  AudioLines,
  Box,
  Cpu,
  FileCode2,
  Film,
  GitBranch,
  Image as ImageIcon,
  Layers,
  PackageCheck,
  Sparkles,
  Table2,
  Type,
  Zap,
} from "lucide-react";
import {
  NODE_CATEGORIES,
  type NodeDefinitionMetadata,
  type NodeRunRecord,
  PORT_COLORS,
  type PortDataType,
  type WorkflowNode,
  canConnectPorts,
} from "../../../src/browser-engine.js";
import type { Locale } from "../i18n.js";

export interface DraftWireInfo {
  sourceNodeId: string;
  sourcePortId: string;
  sourcePortType: PortDataType;
}

export interface NodeCardProps {
  node: WorkflowNode;
  def: NodeDefinitionMetadata | undefined;
  locale: Locale;
  selected: boolean;
  runtimeRecord?: NodeRunRecord;
  draftWire: DraftWireInfo | null;
  onSelect: (nodeId: string) => void;
  onStartDragNode: (e: React.PointerEvent, nodeId: string) => void;
  onStartWire: (e: React.PointerEvent, nodeId: string, portId: string, portType: PortDataType) => void;
  onCompleteWire: (targetNodeId: string, targetPortId: string, targetPortType: PortDataType) => void;
}

function getNodeIcon(def: NodeDefinitionMetadata | undefined) {
  if (!def) return <Box size={13} color="#94A3B8" />;
  const color =
    NODE_CATEGORIES.find((c) => c.id === def.category)?.accentColor ?? "#94A3B8";
  if (def.type.startsWith("video.")) return <Film size={13} color={color} />;
  if (def.type.startsWith("audio.") || def.type === "tts.synthesize" || def.type === "asr.transcribe") {
    return <AudioLines size={13} color={color} />;
  }
  if (def.type.startsWith("image.")) return <ImageIcon size={13} color={color} />;
  if (def.type.startsWith("llm.") || def.type === "prompt.expand" || def.type === "vision.analyze") {
    return <Sparkles size={13} color={color} />;
  }
  if (def.type.startsWith("flow.")) return <GitBranch size={13} color={color} />;
  if (def.type.startsWith("ecosystem.")) return <Layers size={13} color={color} />;
  if (def.type.startsWith("output.")) return <PackageCheck size={13} color={color} />;
  if (def.type.includes("csv") || def.type.startsWith("data.")) return <Table2 size={13} color={color} />;
  if (def.type === "input.text") return <Type size={13} color={color} />;
  return <Cpu size={13} color={color} />;
}

export const NodeCard: React.FC<NodeCardProps> = React.memo(
  ({
    node,
    def,
    locale,
    selected,
    runtimeRecord,
    draftWire,
    onSelect,
    onStartDragNode,
    onStartWire,
    onCompleteWire,
  }) => {
    const categoryMeta = NODE_CATEGORIES.find((c) => c.id === def?.category);
    const accent = categoryMeta?.accentColor ?? "#64748B";
    const status = runtimeRecord?.status;
    const preview = runtimeRecord?.preview;

    const title =
      node.label ||
      (def ? (locale === "zh" ? def.labelZh : def.labelEn) : node.type);

    const statusBadge = (() => {
      if (!runtimeRecord) return def?.capability === "demo"
        ? <span className="nr-status-chip preview">{locale === "zh" ? "演示" : "DEMO"}</span> : null;
      if (runtimeRecord.status === "running") {
        return <span className="nr-status-chip running">
          {runtimeRecord.progress !== undefined ? `${Math.round(runtimeRecord.progress)}%` : locale === "zh" ? "运行中" : "RUNNING"}
        </span>;
      }
      if (runtimeRecord.status === "failed") {
        return <span title={runtimeRecord.error} className="nr-status-chip failed">{locale === "zh" ? "失败" : "ERROR"}</span>;
      }
      if (!runtimeRecord.verified && ["completed", "cached"].includes(runtimeRecord.status)) {
        return <span className="nr-status-chip preview">{locale === "zh" ? "预览" : "PREVIEW"}{runtimeRecord.cacheHit ? " · CAS" : ""}</span>;
      }
      if (runtimeRecord.cacheHit || runtimeRecord.status === "cached") {
        return <span className="nr-status-chip cached">CACHED</span>;
      }
      if (runtimeRecord.status === "completed") {
        return (
          <span className="nr-status-chip completed">
            DONE · {runtimeRecord.durationMs}ms
          </span>
        );
      }
      if (runtimeRecord.status === "skipped") {
        return <span className="nr-status-chip skipped">SKIP</span>;
      }
      return null;
    })();

    const inputs = def?.inputs ?? [];
    const outputs = def?.outputs ?? [];

    return (
      <div
        className={`nr-node${selected ? " selected" : ""}${status ? ` status-${status}` : ""}`}
        style={{
          transform: `translate3d(${node.position.x}px, ${node.position.y}px, 0)`,
        }}
        data-node-id={node.id}
        data-node-status={status ?? "idle"}
        onPointerDown={(e) => {
          e.stopPropagation();
          onSelect(node.id);
        }}
      >
        <div className="nr-node-accent" style={{ background: accent }} />

        <div
          className="nr-node-header"
          onPointerDown={(e) => {
            e.stopPropagation();
            onSelect(node.id);
            onStartDragNode(e, node.id);
          }}
        >
          <div className="nr-node-head-left">
            <div className="nr-node-icon-box">{getNodeIcon(def)}</div>
            <div className="nr-node-title-wrap">
              <div className="nr-node-title" title={title}>
                {title}
              </div>
              <div className="nr-node-sub mono">{node.type}</div>
            </div>
          </div>
          {statusBadge}
        </div>

        <div className="nr-node-ports">
          <div className="nr-port-col">
            {inputs.map((port) => {
              const color = PORT_COLORS[port.type];
              const isDraftTarget =
                draftWire !== null && draftWire.sourceNodeId !== node.id;
              const isCompatible =
                isDraftTarget && canConnectPorts(draftWire.sourcePortType, port.type);
              const isIncompatible = isDraftTarget && !isCompatible;
              return (
                <div className="nr-port-row in" key={port.id}>
                  <button
                    type="button"
                    aria-label={`Input port ${port.id} (${port.type})`}
                    title={`${locale === "zh" ? port.labelZh : port.labelEn} · ${port.type}`}
                    className={`nr-port-dot in${isCompatible ? " compatible" : ""}${
                      isIncompatible ? " incompatible" : ""
                    }`}
                    style={{ background: color, color }}
                    onPointerUp={(e) => {
                      e.stopPropagation();
                      if (draftWire) {
                        onCompleteWire(node.id, port.id, port.type);
                      }
                    }}
                  />
                  <span className="nr-port-label">
                    {locale === "zh" ? port.labelZh : port.labelEn}
                  </span>
                </div>
              );
            })}
          </div>

          <div className="nr-port-col">
            {outputs.map((port) => {
              const color = PORT_COLORS[port.type];
              return (
                <div className="nr-port-row out" key={port.id}>
                  <span className="nr-port-label">
                    {locale === "zh" ? port.labelZh : port.labelEn}
                  </span>
                  <button
                    type="button"
                    aria-label={`Output port ${port.id} (${port.type})`}
                    title={`${locale === "zh" ? port.labelZh : port.labelEn} · ${port.type}`}
                    className="nr-port-dot out"
                    style={{ background: color, color }}
                    onPointerDown={(e) => {
                      e.stopPropagation();
                      onStartWire(e, node.id, port.id, port.type);
                    }}
                  />
                </div>
              );
            })}
          </div>
        </div>

        {runtimeRecord?.status === "running" && runtimeRecord.progress !== undefined && (
          <div className="nr-node-progress">
            <div className="nr-audit-label">{progressLabel(runtimeRecord.progressMessage ?? "", locale)}</div>
            <progress max={100} value={runtimeRecord.progress} aria-label={title} />
          </div>
        )}

        {preview && (
          <div className="nr-node-preview">
            {(preview.thumbnailDataUrl || (!runtimeRecord?.verified && preview.svgDataUrl)) && (preview.kind === "image" || preview.kind === "video") ? (
              <div className="nr-preview-media-wrap">
                <img
                  src={preview.thumbnailDataUrl ?? preview.svgDataUrl}
                  data-source={preview.thumbnailDataUrl ? "decoded" : "demo"}
                  alt={preview.summary}
                  className="nr-preview-media-img"
                  draggable={false}
                />
                <span className="nr-preview-badge-overlay">
                  {preview.resolution || preview.badge || preview.kind.toUpperCase()}
                  {preview.durationSec ? ` · ${preview.durationSec}s` : ""}
                </span>
              </div>
            ) : preview.kind === "audio" && preview.waveform && preview.waveform.length > 0 ? (
              <div className="nr-waveform-box">
                <div className="nr-waveform-bars" aria-hidden="true">
                  {preview.waveform.slice(0, 32).map((val, idx) => (
                    <span
                      key={idx}
                      className="nr-waveform-bar"
                      style={{ height: `${Math.max(0, Math.round(Math.sqrt(val) * 100))}%` }}
                    />
                  ))}
                </div>
                <div className="nr-preview-meta-row mono">
                  <span>{preview.lufs !== undefined ? `${preview.lufs.toFixed(1)} LUFS` : (runtimeRecord?.verified ? (locale === "zh" ? "音频波形" : "Audio waveform") : "DEMO")}</span>
                  <span>{preview.durationSec ? `${preview.durationSec}s` : preview.badge ?? "AUDIO"}</span>
                </div>
              </div>
            ) : preview.kind === "timeline" || preview.badge?.includes("FCPXML") || preview.badge?.includes("MANIFEST") ? (
              <div className="nr-preview-badge-card mono">
                <span style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
                  <FileCode2 size={12} />
                  {preview.badge ?? "TIMELINE"}
                </span>
                <span style={{ fontSize: 10, opacity: 0.9 }}>
                  {preview.summary.slice(0, 26)}
                </span>
              </div>
            ) : (
              <div className="nr-preview-snippet mono">
                {preview.textSnippet || preview.summary}
              </div>
            )}

            {runtimeRecord && runtimeRecord.costSavedUsd > 0 && (
              <div className="nr-saved-pill">
                <Zap size={10} />
                <span>${runtimeRecord.costSavedUsd.toFixed(3)} saved</span>
              </div>
            )}
          </div>
        )}
      </div>
    );
  }
);
