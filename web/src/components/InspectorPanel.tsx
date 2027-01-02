import { demoHint, demoNodes } from "../utils/demo-nodes.js";
import { BatchSweepPanel } from "./BatchSweepPanel.js";
import { FlamegraphPanel } from "./FlamegraphPanel.js";
import { RunDiffInspector } from "./RunDiffInspector.js";
import { RunSnapshotPanel } from "./RunSnapshotPanel.js";
import { readableError, runNotice } from "../utils/run-notice.js";
import React, { useEffect, useMemo, useState } from "react";
import {
  Activity,
  CheckCircle2,
  Copy,
  CopyPlus,
  Layers,
  Package,
  Play,
  Plus,
  RotateCcw,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
  AlertTriangle,
  Zap,
} from "lucide-react";
import {
  type BatchMatrixRecord,
  type BatchVariant,
  type ComfyReport,
  type ComplianceStatus,
  type CacheStats,
  MODEL_CATALOG_AS_OF,
  NODE_CATEGORIES,
  NODE_REGISTRY,
  type NodeDefinitionMetadata,
  type NodeParamSchema,
  type NodeRunRecord,
  type RunRecord,
  type SweepAxis,
  type SweepConfig,
  type SweepMatrixResult,
  type ValidationResult,
  type WorkflowDocument,
  type WorkflowNode,
  checkModelDeprecation,
  getComfyWorkflowPreset,
  parseCsvRows,
  profileRun,
  resolveModelLicenseTier,
} from "../../../src/browser-engine.js";
import { type Locale, t } from "../i18n.js";
import { formatByteSize } from "../utils/geometry.js";

export type RightTab = "inspect" | "runs" | "batch";

export interface InspectorPanelProps {
  locale: Locale;
  visible: boolean;
  activeTab: RightTab;
  onTabChange: (tab: RightTab) => void;
  workflow: WorkflowDocument;
  validation: ValidationResult;
  selectedNode: WorkflowNode | null;
  selectedDef: NodeDefinitionMetadata | undefined;
  selectedNodeRun?: NodeRunRecord;
  onUpdateNodeLabel: (nodeId: string, label: string) => void;
  onUpdateNodeParam: (nodeId: string, key: string, value: unknown) => void;
  onUpdateNodeParams?: (nodeId: string, patch: Record<string, unknown>) => void;
  onRerunFromNode: (nodeId: string) => void;
  onDuplicateNode: (nodeId: string) => void;
  onDeleteNode: (nodeId: string) => void;
  runs: RunRecord[];
  activeRunId: string | null;
  onSelectRun: (runId: string) => void;
  onRestoreRun: (run: RunRecord) => void;
  local: boolean;
  onChooseVideo: (file: File) => void;
  importing: boolean;
  onFocusNode: (nodeId: string) => void;
  cacheStats: CacheStats;
  onClearCache: () => void;
  isRunning: boolean;
  batches: BatchMatrixRecord[];
  isRunningBatch: boolean;
  batchProgress: { completed: number; total: number } | null;
  onRunBatch: (csv: string, variants: BatchVariant[], resumeBatchId?: string) => void;
  sweepAxes: SweepAxis[];
  sweepSchedule: "parallel" | "serial";
  onChangeSweepAxes: (axes: SweepAxis[]) => void;
  onChangeSweepSchedule: (schedule: "parallel" | "serial") => void;
  sweeps: SweepMatrixResult[];
  isRunningSweep: boolean;
  sweepProgress: { completed: number; total: number } | null;
  onRunSweep: (config: SweepConfig, dryRun?: boolean) => void;
  onExportPack: (sweep?: SweepConfig) => void;
  complianceStatus: ComplianceStatus;
  onOpenProvenance: () => void;
}

const DEFAULT_BATCH_CSV =
  "sku,product,benefit\nNR-01,AeroBrew Titanium Kettle,Boils in 45s precision pour\nNR-02,LumenDesk Key Light,CRI 98 flicker-free cinema bar\nNR-03,PulsePod Pocket Mic,32-bit float wireless studio audio";

const DEFAULT_BATCH_VARIANTS: BatchVariant[] = [
  { id: "cinematic_16_9", label: "16:9 Cinema", overrides: { aspect: "16:9", aspectRatio: "16:9" } },
  { id: "vertical_9_16", label: "9:16 Reels", overrides: { aspect: "9:16", aspectRatio: "9:16" } },
];

export const InspectorPanel: React.FC<InspectorPanelProps> = ({
  locale,
  visible,
  activeTab,
  onTabChange,
  workflow,
  validation,
  selectedNode,
  selectedDef,
  selectedNodeRun,
  onUpdateNodeLabel,
  onUpdateNodeParam,
  onUpdateNodeParams,
  onRerunFromNode,
  onDuplicateNode,
  onDeleteNode,
  runs,
  activeRunId,
  onSelectRun,
  onRestoreRun,
  local,
  onChooseVideo,
  importing,
  onFocusNode,
  cacheStats,
  onClearCache,
  isRunning,
  batches,
  isRunningBatch,
  batchProgress,
  onRunBatch,
  sweepAxes,
  sweepSchedule,
  onChangeSweepAxes,
  onChangeSweepSchedule,
  sweeps,
  isRunningSweep,
  sweepProgress,
  onRunSweep,
  onExportPack,
  complianceStatus,
  onOpenProvenance,
}) => {
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [batchMode, setBatchMode] = useState<"sweep" | "csv">("sweep");
  const [batchCsv, setBatchCsv] = useState(workflow.batchSampleCsv || DEFAULT_BATCH_CSV);
  const [variants, setVariants] = useState<BatchVariant[]>(
    workflow.batchSampleVariants && workflow.batchSampleVariants.length > 0
      ? structuredClone(workflow.batchSampleVariants)
      : structuredClone(DEFAULT_BATCH_VARIANTS)
  );
  const [newVariantLabel, setNewVariantLabel] = useState("");
  const [workflowError, setWorkflowError] = useState("");

  useEffect(() => {
    setBatchCsv(workflow.batchSampleCsv || DEFAULT_BATCH_CSV);
    setVariants(
      workflow.batchSampleVariants && workflow.batchSampleVariants.length > 0
        ? structuredClone(workflow.batchSampleVariants)
        : structuredClone(DEFAULT_BATCH_VARIANTS)
    );
  }, [workflow.id]);

  const parsedBatchRows = useMemo(() => parseCsvRows(batchCsv), [batchCsv]);
  const totalJobs = Math.max(1, parsedBatchRows.length) * Math.max(1, variants.length);

  const inspectedRun = useMemo(
    () => runs.find((r) => r.id === activeRunId) ?? runs[0] ?? null,
    [runs, activeRunId]
  );

  const inspectedRunProfile = useMemo(
    () => (inspectedRun ? profileRun(inspectedRun, workflow) : null),
    [inspectedRun, workflow]
  );

  const demos = demoNodes(workflow);
  const source = workflow.nodes.find(n => n.id === "src" && n.type === "input.media");
  const selectedFile = selectedNodeRun && Object.values(selectedNodeRun.outputs ?? {})[0];
  const selectedMedia = selectedNodeRun?.verified && selectedFile?.fileSha256
    ? `./api/artifacts/${selectedNodeRun.cacheKey}?raw=1` : undefined;
  const notice = inspectedRun && runNotice(inspectedRun, locale);
  const firstFailed = inspectedRun?.nodeRuns.find((r) => r.status === "failed");
  const maxNodeDuration = useMemo(() => {
    if (!inspectedRun) return 1;
    return Math.max(1, ...inspectedRun.nodeRuns.map((n) => n.durationMs));
  }, [inspectedRun]);

  const handleCopyOutput = async (nodeRun: NodeRunRecord) => {
    try {
      const firstOutput = nodeRun.outputs ? Object.values(nodeRun.outputs)[0] : undefined;
      const text =
        firstOutput?.text ??
        JSON.stringify(firstOutput?.data ?? nodeRun.preview ?? {}, null, 2);
      await navigator.clipboard.writeText(text);
      setCopiedId(nodeRun.id);
      window.setTimeout(() => setCopiedId(null), 1600);
    } catch {
      // ignore clipboard restrictions
    }
  };

  const renderParamControl = (node: WorkflowNode, schema: NodeParamSchema) => {
    const rawVal = node.params[schema.key] ?? schema.defaultValue;
    const label = locale === "zh" ? schema.labelZh : schema.labelEn;

    if (schema.type === "boolean") {
      return (
        <label className="nr-switch-row" key={schema.key}>
          <span style={{ fontSize: 11.5, color: "#CBD5E1" }}>{label}</span>
          <input
            type="checkbox"
            checked={Boolean(rawVal)}
            onChange={(e) => onUpdateNodeParam(node.id, schema.key, e.target.checked)}
          />
        </label>
      );
    }

    if (schema.type === "select" && schema.options) {
      const comfyPreset =
        node.type === "comfyui.validate_and_run" && schema.key === "preset"
          ? getComfyWorkflowPreset(String(rawVal ?? "default"))
          : undefined;
      return (
        <div className="nr-field" key={schema.key}>
          <span className="nr-field-label">
            <span>{label}</span>
            {comfyPreset && comfyPreset.id !== "default" && (
              <span className="mono">{comfyPreset.resolution} · {comfyPreset.fps}fps</span>
            )}
          </span>
          <select
            className="nr-select"
            style={{ maxWidth: "100%", width: "100%" }}
            aria-label={label}
            data-testid={`param-select-${node.id}-${schema.key}`}
            value={String(rawVal ?? "")}
            onChange={(e) => {
              const nextVal = e.target.value;
              if (node.type === "comfyui.validate_and_run" && schema.key === "preset") {
                const picked = getComfyWorkflowPreset(nextVal);
                if (picked && onUpdateNodeParams) {
                  onUpdateNodeParams(node.id, {
                    preset: picked.id,
                    workflow: structuredClone(picked.prompt),
                  });
                  return;
                }
              }
              onUpdateNodeParam(node.id, schema.key, nextVal);
            }}
          >
            {schema.options.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {locale === "zh" ? opt.labelZh : opt.labelEn}
              </option>
            ))}
          </select>
          {comfyPreset && comfyPreset.id !== "default" && (
            <div className="nr-preset-meta" data-testid="comfy-preset-meta">
              <span>{locale === "zh" ? comfyPreset.summaryZh : comfyPreset.summaryEn}</span>
              <span className="mono">
                {comfyPreset.resolution} · {comfyPreset.fps}fps{comfyPreset.nativeAudio ? (locale === "zh" ? " · 原生音画" : " · Native AV") : ""} · {comfyPreset.vramHint} · {comfyPreset.licenseTier}
              </span>
            </div>
          )}
        </div>
      );
    }

    if (schema.type === "number") {
      const numVal = typeof rawVal === "number" ? rawVal : Number(rawVal ?? schema.defaultValue ?? 0);
      return (
        <div className="nr-field" key={schema.key}>
          <div className="nr-field-label">
            <span>{label}</span>
            <span className="mono">{Number.isFinite(numVal) ? numVal : 0}</span>
          </div>
          <input
            type="number"
            aria-label={label}
            className="nr-input mono"
            value={Number.isFinite(numVal) ? numVal : 0}
            min={schema.min}
            max={schema.max}
            step={schema.step ?? 1}
            onChange={(e) => onUpdateNodeParam(node.id, schema.key, Number(e.target.value))}
          />
        </div>
      );
    }

    if (schema.type === "textarea" || schema.type === "csv" || schema.type === "json") {
      const strVal =
        typeof rawVal === "string" ? rawVal : JSON.stringify(rawVal ?? "", null, 2);
      return (
        <div className="nr-field" key={schema.key}>
          <span className="nr-field-label">{label}</span>
          {node.type === "comfyui.validate_and_run" && schema.key === "workflow" && <>
            <label className="nr-btn">
              {locale === "zh" ? "导入 ComfyUI JSON" : "Import ComfyUI JSON"}
              <input hidden type="file" accept=".json,application/json" data-testid="comfy-import" onChange={async e => {
                const file = e.currentTarget.files?.[0];
                e.currentTarget.value = "";
                if (!file) return;
                try {
                  if (file.size > 4 * 1024 * 1024) throw new Error();
                  const value = JSON.parse(await file.text());
                  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error();
                  onUpdateNodeParam(node.id, schema.key, value);
                  setWorkflowError("");
                } catch { setWorkflowError(locale === "zh" ? "请选择 4 MB 以内的工作流 JSON。" : "Choose a workflow JSON file under 4 MB."); }
              }}/>
            </label>
            {workflowError && <p role="alert">{workflowError}</p>}
          </>}
          <textarea
            className={`nr-textarea${schema.type !== "textarea" ? " mono" : ""}`}
            rows={schema.type === "csv" ? 4 : 3}
            aria-label={label}
            value={strVal}
            placeholder={schema.placeholder}
            onChange={(e) => onUpdateNodeParam(node.id, schema.key, e.target.value)}
          />
        </div>
      );
    }

    if (schema.type === "string" && schema.options && schema.options.length > 0) {
      const strVal = String(rawVal ?? "");
      const matchedPreset = schema.options.some((opt) => opt.value === strVal);
      const datalistId = `nr-dl-${node.id}-${schema.key}`;
      const deprecation = schema.key === "model" ? checkModelDeprecation(strVal) : null;
      const licenseTier = schema.key === "model" ? resolveModelLicenseTier(strVal) : null;
      return (
        <div className="nr-field" key={schema.key}>
          <div className="nr-field-label">
            <span>{label}</span>
            {schema.key === "model" && (
              <span style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
                {licenseTier && (
                  <span
                    className={`nr-license-pill tier-${licenseTier} mono`}
                    data-testid="model-license-tier"
                  >
                    {licenseTier}
                  </span>
                )}
                <span className="mono" style={{ fontSize: 10, color: "#6ee7b7" }}>
                  {MODEL_CATALOG_AS_OF}
                </span>
              </span>
            )}
          </div>
          <select
            className="nr-select nr-model-preset-select"
            aria-label={locale === "zh" ? `${label} 预设` : `${label} presets`}
            data-testid={`param-preset-${node.id}-${schema.key}`}
            value={matchedPreset ? strVal : "__custom__"}
            onChange={(e) => {
              if (e.target.value !== "__custom__") {
                onUpdateNodeParam(node.id, schema.key, e.target.value);
              }
            }}
          >
            {schema.options.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {locale === "zh" ? opt.labelZh : opt.labelEn}
              </option>
            ))}
            <option value="__custom__">
              {t(locale, "modelCustomOption")}
            </option>
          </select>
          <input
            type="text"
            aria-label={label}
            list={datalistId}
            data-testid={`param-input-${node.id}-${schema.key}`}
            className="nr-input mono"
            value={strVal}
            placeholder={schema.placeholder}
            onChange={(e) => onUpdateNodeParam(node.id, schema.key, e.target.value)}
          />
          <datalist id={datalistId}>
            {schema.options.map((opt) => (
              <option key={opt.value} value={opt.value} />
            ))}
          </datalist>
          {deprecation && (
            <div className="nr-model-warn" role="alert" data-testid="model-deprecation-warning">
              <div className="nr-model-warn-head">
                <AlertTriangle size={12} />
                <span>{locale === "zh" ? deprecation.messageZh : deprecation.message}</span>
              </div>
              <div className="nr-model-warn-actions">
                <span className="nr-model-warn-label">{t(locale, "modelMigrateTo")}:</span>
                {deprecation.replacements.slice(0, 3).map((target) => (
                  <button
                    key={target}
                    type="button"
                    className="nr-btn nr-model-migrate-btn mono"
                    data-testid={`migrate-model-${target.replace(/[^a-z0-9]+/gi, "-")}`}
                    onClick={() => onUpdateNodeParam(node.id, schema.key, target)}
                  >
                    {target}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      );
    }

    return (
      <div className="nr-field" key={schema.key}>
        <span className="nr-field-label">{label}</span>
        <input
          type="text"
          aria-label={label}
          className="nr-input"
          value={String(rawVal ?? "")}
          placeholder={schema.placeholder}
          onChange={(e) => onUpdateNodeParam(node.id, schema.key, e.target.value)}
        />
      </div>
    );
  };

  const hitRatePct = Math.round((cacheStats.hitRate || 0) * 100);

  return (
    <aside
      className={`nr-right-rail${visible ? "" : " mobile-hidden"}`}
      aria-label="Inspector and Telemetry"
    >
      <div className="nr-tabs" role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "inspect"}
          className={`nr-tab-btn${activeTab === "inspect" ? " active" : ""}`}
          onClick={() => onTabChange("inspect")}
          data-testid="tab-inspect"
        >
          <SlidersHorizontal size={12} />
          <span>{t(locale, "tabInspect")}</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "runs"}
          className={`nr-tab-btn${activeTab === "runs" ? " active" : ""}`}
          onClick={() => onTabChange("runs")}
          data-testid="tab-runs"
        >
          <Activity size={12} />
          <span>{t(locale, "tabRuns")}</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "batch"}
          className={`nr-tab-btn${activeTab === "batch" ? " active" : ""}`}
          onClick={() => onTabChange("batch")}
          data-testid="tab-batch"
        >
          <Layers size={12} />
          <span>{t(locale, "tabBatch")}</span>
        </button>
      </div>

      <div className="nr-rail-body">
        {/* TAB 1: NODE INSPECTOR */}
        {activeTab === "inspect" && (
          <>
            {selectedNode && selectedDef ? (
              <>
                <div className="nr-section-card">
                  <div className="nr-section-head">
                    <span className="nr-section-title" style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                      <span
                        className="nr-cat-dot"
                        style={{
                          background:
                            NODE_CATEGORIES.find((c) => c.id === selectedDef.category)?.accentColor ??
                            "#94A3B8",
                        }}
                      />
                      {locale === "zh" ? selectedDef.labelZh : selectedDef.labelEn}
                    </span>
                    <span className="mono" style={{ fontSize: 10.5, color: "#94A3B8" }}>
                      {selectedDef.estimatedCostUsd > 0
                        ? `~$${selectedDef.estimatedCostUsd.toFixed(3)}`
                        : "LOCAL $0"}
                    </span>
                  </div>

                  <p style={{ margin: 0, fontSize: 11.5, color: "#94A3B8", lineHeight: 1.45 }}>
                    {locale === "zh" ? selectedDef.descriptionZh : selectedDef.descriptionEn}
                  </p>

                  {selectedDef.capability === "demo" && (
                    <p className="nr-demo-step">{demoHint(selectedNode.type, locale)}</p>
                  )}
                  <div className="nr-field">
                    <span className="nr-field-label">
                      <span>Label</span>
                      <span className="mono">{selectedNode.id}</span>
                    </span>
                    <input
                      type="text"
                      className="nr-input"
                      value={selectedNode.label ?? ""}
                      placeholder={locale === "zh" ? selectedDef.labelZh : selectedDef.labelEn}
                      onChange={(e) => onUpdateNodeLabel(selectedNode.id, e.target.value)}
                    />
                  </div>

                  <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                    <button
                      type="button"
                      className="nr-btn nr-btn-emerald"
                      style={{ flex: 1 }}
                      disabled={isRunning}
                      onClick={() => onRerunFromNode(selectedNode.id)}
                      data-testid="rerun-from-node-btn"
                    >
                      <Play size={12} />
                      <span>{t(locale, "rerunFromHere")}</span>
                    </button>
                    <button
                      type="button"
                      className="nr-btn nr-btn-icon"
                      onClick={() => onDuplicateNode(selectedNode.id)}
                      title={t(locale, "duplicateNode")}
                    >
                      <CopyPlus size={13} />
                    </button>
                    <button
                      type="button"
                      className="nr-btn nr-btn-icon nr-btn-danger"
                      onClick={() => onDeleteNode(selectedNode.id)}
                      title={t(locale, "deleteNode")}
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                </div>

                <div className="nr-section-card">
                  <div className="nr-section-head">
                    <span className="nr-section-title">{t(locale, "nodeParams")}</span>
                    <span className="mono" style={{ fontSize: 10, color: "#64748B" }}>
                      v{selectedDef.version}
                    </span>
                  </div>
                  {selectedDef.params.length === 0 ? (
                    <p style={{ margin: 0, fontSize: 11.5, color: "#64748B" }}>
                      {t(locale, "noParams")}
                    </p>
                  ) : (
                    selectedDef.params.map((schema) => renderParamControl(selectedNode, schema))
                  )}
                </div>

                {selectedNodeRun && (
                  <div className="nr-section-card">
                    <div className="nr-section-head">
                      <span className="nr-section-title">{t(locale, "lastOutput")}</span>
                      <button
                        type="button"
                        className="nr-btn"
                        style={{ height: 24, padding: "0 7px", fontSize: 11 }}
                        onClick={() => void handleCopyOutput(selectedNodeRun)}
                      >
                        <Copy size={11} />
                        <span>
                          {copiedId === selectedNodeRun.id
                            ? t(locale, "copied")
                            : t(locale, "copyOutput")}
                        </span>
                      </button>
                    </div>
                    <div className="nr-preview-meta-row mono">
                      <span>{selectedNodeRun.executionMode} · {selectedNodeRun.verified ? t(locale, "verified") : "—"}</span>
                      <span style={{ color: selectedNodeRun.cacheHit ? "#6ee7b7" : "#93c5fd" }}>
                        {selectedNodeRun.cacheHit
                          ? "CAS HIT"
                          : `${selectedNodeRun.durationMs}ms`}
                      </span>
                    </div>
                    {selectedNodeRun.remoteJobId && <div className="nr-audit-label mono">
                      {locale === "zh" ? "网关任务" : "Gateway job"} · {selectedNodeRun.remoteJobId}
                    </div>}
                    {Object.values(selectedNodeRun.outputs ?? {}).filter((a) => a.filePath && a.fileSha256).map((a, i) => (
                      <div key={i} style={{ overflowWrap: "anywhere", fontSize: 11 }}>
                        {a.filePath}<br /><span className="mono">SHA-256 {a.fileSha256}</span>
                      </div>
                    ))}
                    {selectedMedia && selectedFile?.type === "video" && (
                      <video controls playsInline preload="metadata" style={{ width: "100%" }} src={selectedMedia} />
                    )}
                    {selectedMedia && selectedFile?.type === "audio" && (
                      <audio controls preload="metadata" style={{ width: "100%" }} src={selectedMedia} />
                    )}
                    {selectedMedia && selectedFile?.type === "image" && (
                      <img src={selectedMedia} alt={selectedFile.preview.summary} style={{ width: "100%" }} />
                    )}
                    {!selectedNodeRun.verified && selectedNodeRun.preview?.thumbnailDataUrl && (
                      <img src={selectedNodeRun.preview.thumbnailDataUrl} alt={selectedNodeRun.preview.summary} style={{ width: "100%" }} />
                    )}
                    {!selectedNodeRun.verified && selectedNodeRun.preview?.svgDataUrl && (
                      <div className="nr-preview-media-wrap" style={{ height: 120 }}>
                        <img
                          src={selectedNodeRun.preview.svgDataUrl}
                          alt={selectedNodeRun.preview.summary}
                          className="nr-preview-media-img"
                        />
                      </div>
                    )}
                    <pre
                      className="mono"
                      style={{
                        margin: 0,
                        padding: 8,
                        borderRadius: 5,
                        background: "#0B0D10",
                        border: "1px solid #1F2530",
                        fontSize: 10.5,
                        color: "#CBD5E1",
                        maxHeight: 150,
                        overflow: "auto",
                        whiteSpace: "pre-wrap",
                        wordBreak: "break-word",
                      }}
                    >
                      {(selectedNodeRun.error && readableError(selectedNodeRun.error, locale)) || selectedNodeRun.preview?.textSnippet ||
                        selectedNodeRun.preview?.summary ||
                        selectedNodeRun.status}
                    </pre>
                  </div>
                )}
              </>
            ) : (
              <>
                <div className="nr-section-card">
                  <div className="nr-section-head">
                    <span className="nr-section-title">{t(locale, "workflowOverview")}</span>
                    <span
                      className={`nr-status-chip ${validation.valid ? "cached" : "failed"}`}
                      style={{ display: "inline-flex", alignItems: "center", gap: 4 }}
                    >
                      {validation.valid ? <CheckCircle2 size={10} /> : <AlertTriangle size={10} />}
                      {validation.valid
                        ? t(locale, "validationPass")
                        : t(locale, "validationFail")}
                    </span>
                  </div>
                  <div style={{ fontWeight: 600, fontSize: 13 }}>
                    {locale === "zh" && workflow.nameZh ? workflow.nameZh : workflow.name}
                  </div>
                  <p style={{ margin: 0, fontSize: 11.5, color: "#94A3B8", lineHeight: 1.5 }}>
                    {workflow.id === "local-delivery" && source && source.params.filePath !== "sample://local-delivery"
                      ? locale === "zh" ? "已换成你的视频，运行后可下载 MP4 和 ZIP。" : "Your video is selected. Run to download the MP4 and ZIP."
                      : locale === "zh" && workflow.descriptionZh ? workflow.descriptionZh : workflow.description}
                  </p>
                  {workflow.tags?.includes("delivery") && source && (
                    <div className="nr-delivery-intro">
                      {local ? (
                        <>
                          <label className="nr-btn">
                            {importing ? (locale === "zh" ? "导入中…" : "Importing…") : locale === "zh" ? "更换视频" : "Change video"}
                            <input type="file" data-testid="choose-video" accept="video/mp4,video/webm,video/quicktime" hidden
                              disabled={isRunning || importing} onChange={(event) => {
                                const file = event.currentTarget.files?.[0];
                                if (file) onChooseVideo(file);
                                event.currentTarget.value = "";
                              }} />
                          </label>
                          <button className="nr-btn" disabled={isRunning || importing} onClick={() => onFocusNode("src")}>
                            {locale === "zh" ? "输入文件路径" : "Enter a file path"}
                          </button>
                        </>
                      ) : (
                        <span>{locale === "zh" ? "网页版只预览流程，导出 MP4 和 ZIP 请打开本地工作台。" :
                          "Browser preview only. Open Local Studio to export MP4 and ZIP."}</span>
                      )}
                    </div>
                  )}
                  {demos.length > 0 && <div className="nr-demo-list" data-testid="demo-steps">
                    <strong>{locale === "zh" ? "演示步骤" : "Demo steps"}</strong>
                    {demos.map((n) => {
                      const def = NODE_REGISTRY.get(n.type)!;
                      return <button key={n.id} type="button" className="nr-demo-step" onClick={() => onFocusNode(n.id)}>
                        <strong>{locale === "zh" ? def.labelZh : def.labelEn}</strong>
                        <span>{demoHint(n.type, locale)}</span>
                      </button>;
                    })}
                  </div>}
                  <div className="nr-metrics-grid">
                    <div className="nr-metric-box">
                      <div className="nr-metric-label">Topology</div>
                      <div className="nr-metric-val mono" style={{ fontSize: 13 }}>
                        {workflow.nodes.length}N · {workflow.edges.length}W
                      </div>
                    </div>
                    <div className="nr-metric-box">
                      <div className="nr-metric-label">DAG Depth</div>
                      <div className="nr-metric-val mono" style={{ fontSize: 13 }}>
                        {validation.layers.length} {t(locale, "layersCount")}
                      </div>
                    </div>
                  </div>
                  <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                    <button
                      type="button"
                      className="nr-btn nr-btn-emerald"
                      style={{ flex: 1 }}
                      onClick={() => onExportPack({ axes: sweepAxes, schedule: sweepSchedule, maxConcurrency: sweepSchedule === "serial" ? 1 : 4 })}
                      data-testid="overview-export-pack-btn"
                    >
                      <Package size={13} />
                      <span>{t(locale, "exportPack")} (.nodereel.zip)</span>
                    </button>
                    <button
                      type="button"
                      className={`nr-btn nr-prov-top-btn ${complianceStatus}`}
                      onClick={onOpenProvenance}
                      data-testid="open-provenance-overview-btn"
                    >
                      <span className={`nr-prov-dot ${complianceStatus}`} />
                      <ShieldCheck size={13} />
                      <span>{t(locale, "provButton")}</span>
                    </button>
                  </div>
                  {!validation.valid && (
                    <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                      {validation.issues.map((iss, i) => (
                        <div
                          key={i}
                          className="mono"
                          style={{
                            fontSize: 10.5,
                            color: "#fca5a5",
                            background: "rgba(239,68,68,0.1)",
                            padding: "5px 7px",
                            borderRadius: 4,
                          }}
                        >
                          [{iss.code}] {iss.message}
                        </div>
                      ))}
                    </div>
                  )}
                  {validation.issues.some((iss) => iss.code === "DEPRECATED_MODEL") && (
                    <div className="nr-model-warn" role="alert" data-testid="workflow-deprecation-warnings">
                      {validation.issues
                        .filter((iss) => iss.code === "DEPRECATED_MODEL")
                        .map((iss, i) => (
                          <button
                            key={i}
                            type="button"
                            className="nr-demo-step"
                            onClick={() => iss.nodeId && onFocusNode(iss.nodeId)}
                          >
                            <strong>[{iss.code}]</strong>
                            <span>{iss.message}</span>
                          </button>
                        ))}
                    </div>
                  )}
                </div>

                <div className="nr-section-card">
                  <span className="nr-section-title">{t(locale, "shortcutsTitle")}</span>
                  <div style={{ display: "flex", flexDirection: "column", gap: 6, fontSize: 11.5, color: "#94A3B8" }}>
                    <div className="nr-preview-meta-row">
                      <span>{t(locale, "shortcutRun")}</span>
                      <span className="nr-kbd">⌘↵</span>
                    </div>
                    <div className="nr-preview-meta-row">
                      <span>{t(locale, "shortcutCmd")}</span>
                      <span className="nr-kbd">⌘K</span>
                    </div>
                    <div className="nr-preview-meta-row">
                      <span>{t(locale, "shortcutUndo")}</span>
                      <span className="nr-kbd">⌘Z / ⇧⌘Z</span>
                    </div>
                    <div className="nr-preview-meta-row">
                      <span>{t(locale, "shortcutFit")}</span>
                      <span className="nr-kbd">F / L</span>
                    </div>
                    <div className="nr-preview-meta-row">
                      <span>{t(locale, "shortcutPan")}</span>
                      <span className="nr-kbd">Space / Del</span>
                    </div>
                  </div>
                </div>
              </>
            )}
          </>
        )}

        {/* TAB 2: RUN HISTORY & CAS CACHE */}
        {activeTab === "runs" && (
          <>
            <div className="nr-section-card" data-testid="cas-telemetry-card">
              <div className="nr-metrics-grid">
                <div className="nr-metric-box">
                  <div className="nr-metric-label">{t(locale, "cacheHitRate")}</div>
                  <div className="nr-metric-val emerald mono" data-testid="cas-hit-rate">
                    {hitRatePct}%
                  </div>
                </div>
                <div className="nr-metric-box">
                  <div className="nr-metric-label">{t(locale, "costSaved")}</div>
                  <div className="nr-metric-val emerald mono" data-testid="cas-cost-saved">
                    ${cacheStats.cumulativeCostSavedUsd.toFixed(3)}
                  </div>
                </div>
                <div className="nr-metric-box">
                  <div className="nr-metric-label">{t(locale, "cachedItems")}</div>
                  <div className="nr-metric-val mono" style={{ fontSize: 13.5, whiteSpace: "nowrap" }} data-testid="cas-artifacts-count">
                    {cacheStats.totalArtifacts} · {formatByteSize(cacheStats.totalBytes)}
                  </div>
                </div>
                <div className="nr-metric-box">
                  <div className="nr-metric-label">{t(locale, "lastLatency")}</div>
                  <div className="nr-metric-val mono" style={{ fontSize: 13.5 }}>
                    {inspectedRun ? `${inspectedRun.durationMs}ms` : "—"}
                  </div>
                </div>
              </div>

              <div className="nr-bar-track" aria-label="CAS Hit Rate Gauge">
                <div className="nr-bar-fill" style={{ width: `${hitRatePct}%` }} />
              </div>

              <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                <button
                  type="button"
                  className="nr-btn nr-btn-emerald"
                  style={{ flex: 1 }}
                  disabled={!selectedNode || isRunning}
                  onClick={() => selectedNode && onRerunFromNode(selectedNode.id)}
                >
                  <Play size={12} />
                  <span>{t(locale, "rerunSelected")}</span>
                </button>
                <button
                  type="button"
                  className={`nr-btn nr-prov-top-btn ${complianceStatus}`}
                  onClick={onOpenProvenance}
                  data-testid="open-provenance-runs-btn"
                >
                  <span className={`nr-prov-dot ${complianceStatus}`} />
                  <ShieldCheck size={12} />
                  <span>{t(locale, "provButton")}</span>
                </button>
                <button
                  type="button"
                  className="nr-btn nr-btn-danger"
                  onClick={onClearCache}
                  data-testid="clear-cache-btn"
                >
                  <RotateCcw size={12} />
                  <span>{t(locale, "clearCache")}</span>
                </button>
              </div>
            </div>

            {inspectedRun ? (
              <>
                {local && inspectedRun.verified && (
                  <div className="nr-delivery-links">
                    {inspectedRun.nodeRuns.filter((n) => n.verified && ["output.save_asset", "output.zip_bundle", "comfyui.validate_and_run"].includes(n.nodeType)).map((n) => {
                      const artifact = Object.values(n.outputs ?? {})[0];
                      const name = artifact?.filePath?.split(/[\\/]/).pop();
                      return name && artifact?.fileSha256 ? <a key={n.id} className="nr-btn nr-btn-emerald"
                        download={name} href={`./api/artifacts/${n.cacheKey}?raw=1&sha256=${artifact.fileSha256}`}>{name}</a> : null;
                    })}
                  </div>
                )}
                {inspectedRun.nodeRuns.filter(n => n.nodeType === "comfyui.validate_and_run" && n.outputs?.report).map(n =>
                  <div key={n.id} className="nr-section-card" data-testid="comfy-preflight">
                    <span className="nr-section-title">{locale === "zh" ? "ComfyUI 预检" : "ComfyUI preflight"}</span>
                    <span>{locale === "zh" ? (() => {
                      const report = n.outputs!.report!.data as ComfyReport;
                      return report.ready ? "本机节点和模型已核对"
                        : !report.inventoryChecked ? `已解析 ${report.nodeCount} 个节点，尚未核对本机清单`
                        : `缺少 ${report.missingNodes.length} 个节点、${report.missingModels.length} 个模型，${report.uncheckedModels.length} 个模型待确认`;
                    })() : n.outputs?.report?.preview.summary}</span>
                    <details><summary>{locale === "zh" ? "查看清单" : "View checklist"}</summary>
                      <pre className="nr-snapshot-diff mono">{n.outputs?.report?.text}</pre>
                    </details>
                    {local && n.outputs?.image?.fileSha256 && !n.outputs.image.verified &&
                      <a className="nr-btn" download="review.png" href={`./api/artifacts/${n.cacheKey}?raw=1&sha256=${n.outputs.image.fileSha256}`}>
                        {locale === "zh" ? "下载待核验 PNG" : "Download unverified PNG"}
                      </a>}
                  </div>
                )}
                <RunDiffInspector runs={runs} current={inspectedRun} local={local} locale={locale} />
                <RunSnapshotPanel run={inspectedRun} current={workflow} locale={locale}
                  disabled={isRunning || isRunningBatch || isRunningSweep} onRestore={onRestoreRun} />
                {inspectedRunProfile && (
                  <FlamegraphPanel
                    profile={inspectedRunProfile}
                    locale={locale}
                    onFocusNode={onFocusNode}
                    testIdPrefix="run-fg"
                  />
                )}
                <div className="nr-section-card">
                  <div className="nr-section-head">
                    <span className="nr-section-title">{t(locale, "executionWaterfall")}</span>
                    <span className="mono" style={{ fontSize: 10.5, color: notice?.kind === "error" ? "#fca5a5" : "#94a3b8" }} data-testid="latest-run-summary">
                      {inspectedRun.cacheHits} HIT · {inspectedRun.cacheMisses} MISS
                    </span>
                  </div>
                  {notice && <div className={notice.kind === "error" ? "nr-run-error" : "nr-audit-label"}>{notice.text}</div>}
                  <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                    {inspectedRun.nodeRuns.map((nr) => {
                      const pct = nr.cacheHit
                        ? 8
                        : Math.max(10, Math.round((nr.durationMs / maxNodeDuration) * 100));
                      return (
                        <div
                          key={nr.id}
                          className="nr-waterfall-row"
                          onClick={() => onFocusNode(nr.nodeId)}
                        >
                          <div className="nr-waterfall-top">
                            <span style={{ fontWeight: 500, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                              {nr.nodeLabel}
                            </span>
                            <span
                              className="mono"
                              style={{
                                fontSize: 10.5,
                                color: nr.cacheHit ? "#6ee7b7" : nr.status === "failed" ? "#fca5a5" : "#93c5fd",
                                flexShrink: 0,
                              }}
                            >
                              {nr.status === "failed" ? t(locale, "runFailed") : nr.status === "skipped" ? "—" :
                                nr.verified ? (nr.cacheHit ? "CACHED" : `REAL · ${nr.durationMs}ms`) : t(locale, "demo")}
                            </span>
                          </div>
                          {nr.error && nr !== firstFailed && <div className="nr-run-error">{readableError(nr.error, locale)}</div>}
                          <div className="nr-bar-track">
                            <div
                              className="nr-bar-fill"
                              style={{
                                width: `${pct}%`,
                                background: nr.cacheHit
                                  ? "#10B981"
                                  : nr.status === "failed"
                                    ? "#EF4444"
                                    : "#3B82F6",
                              }}
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>

                <div className="nr-section-card">
                  <span className="nr-section-title">
                    {t(locale, "runHistory")} ({runs.length})
                  </span>
                  <div style={{ display: "flex", flexDirection: "column", gap: 5 }}>
                    {runs.slice(0, 12).map((run) => (
                      <button
                        key={run.id}
                        type="button"
                        className={`nr-run-item${inspectedRun.id === run.id ? " active" : ""}`}
                        onClick={() => onSelectRun(run.id)}
                      >
                        <div style={{ minWidth: 0 }}>
                          <div style={{ fontSize: 11.5, fontWeight: 600, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                            {run.workflowName}
                          </div>
                          <div className="mono" style={{ fontSize: 10, color: "#64748B" }}>
                            {new Date(run.startedAt).toLocaleTimeString()} · {run.status === "failed" ? t(locale, "runFailed") : run.verified ? t(locale, "verified") : t(locale, "demo")} · {run.durationMs}ms · {run.cacheHits}H/{run.cacheMisses}M
                          </div>
                        </div>
                        <span className="mono" style={{ fontSize: 10.5, color: "#6ee7b7", flexShrink: 0 }}>
                          {run.costSavedUsd > 0 ? `+$${run.costSavedUsd.toFixed(3)}` : `$${run.costUsd.toFixed(3)}`}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              </>
            ) : (
              <div className="nr-section-card">
                <p style={{ margin: 0, fontSize: 12, color: "#94A3B8", lineHeight: 1.55 }}>
                  {t(locale, "noRunsYet")}
                </p>
              </div>
            )}
          </>
        )}

        {/* TAB 3: BATCH SWEEP & CSV MATRIX RUNNER */}
        {activeTab === "batch" && (
          <>
            <div className="nr-segmented" role="tablist" aria-label="Batch mode">
              <button
                type="button"
                role="tab"
                aria-selected={batchMode === "sweep"}
                className={`nr-seg-btn${batchMode === "sweep" ? " active" : ""}`}
                onClick={() => setBatchMode("sweep")}
                data-testid="batch-mode-sweep"
              >
                {t(locale, "batchModeSweep")}
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={batchMode === "csv"}
                className={`nr-seg-btn${batchMode === "csv" ? " active" : ""}`}
                onClick={() => setBatchMode("csv")}
                data-testid="batch-mode-csv"
              >
                {t(locale, "batchModeCsv")}
              </button>
            </div>

            {batchMode === "sweep" ? (
              <BatchSweepPanel
                locale={locale}
                workflow={workflow}
                local={local}
                hasDemoNodes={demos.length > 0}
                axes={sweepAxes}
                schedule={sweepSchedule}
                onChangeAxes={onChangeSweepAxes}
                onChangeSchedule={onChangeSweepSchedule}
                isRunning={isRunningSweep}
                progress={sweepProgress}
                sweeps={sweeps}
                onRunSweep={onRunSweep}
                onExportPack={onExportPack}
                onFocusNode={onFocusNode}
              />
            ) : (
          <>
            <div className="nr-section-card">
              <div className="nr-section-head">
                <span className="nr-section-title">{t(locale, "batchCsvLabel")}</span>
                <span className="nr-count-pill">{parsedBatchRows.length} rows</span>
              </div>
              <textarea
                className="nr-textarea mono"
                rows={5}
                value={batchCsv}
                onChange={(e) => setBatchCsv(e.target.value)}
                data-testid="batch-csv-input"
              />

              <div className="nr-section-head">
                <span className="nr-section-title">{t(locale, "batchVariantsLabel")}</span>
                <span className="nr-count-pill">{variants.length}×</span>
              </div>

              <div className="nr-variant-list">
                {variants.map((v) => (
                  <span className="nr-variant-chip mono" key={v.id}>
                    <span>{v.label}</span>
                    {variants.length > 1 && (
                      <button
                        type="button"
                        className="nr-variant-remove"
                        onClick={() => setVariants((prev) => prev.filter((item) => item.id !== v.id))}
                        aria-label={`Remove ${v.label}`}
                      >
                        ×
                      </button>
                    )}
                  </span>
                ))}
              </div>

              <div style={{ display: "flex", gap: 6 }}>
                <input
                  type="text"
                  className="nr-input"
                  placeholder="e.g. 1:1 Square Neon"
                  value={newVariantLabel}
                  onChange={(e) => setNewVariantLabel(e.target.value)}
                />
                <button
                  type="button"
                  className="nr-btn"
                  onClick={() => {
                    const clean = newVariantLabel.trim();
                    if (!clean) return;
                    const id = clean.toLowerCase().replace(/[^a-z0-9]+/g, "_") || `var_${Date.now()}`;
                    setVariants((prev) => [
                      ...prev,
                      { id, label: clean, overrides: { style: clean } },
                    ]);
                    setNewVariantLabel("");
                  }}
                >
                  <Plus size={12} />
                  <span>{t(locale, "addVariant")}</span>
                </button>
              </div>

              <button
                type="button"
                className="nr-btn nr-btn-primary"
                disabled={isRunningBatch}
                onClick={() => onRunBatch(batchCsv, variants)}
                data-testid="run-batch-btn"
              >
                <Zap size={13} />
                <span>
                  {isRunningBatch
                    ? t(locale, "runningBatch")
                    : `${t(locale, "runBatch")} (${parsedBatchRows.length}×${variants.length} = ${totalJobs})`}
                </span>
              </button>

              {batchProgress && (
                <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                  <div className="nr-preview-meta-row mono">
                    <span>Batch Progress</span>
                    <span>
                      {batchProgress.completed}/{batchProgress.total}
                    </span>
                  </div>
                  <div className="nr-bar-track">
                    <div
                      className="nr-bar-fill"
                      style={{
                        width: `${Math.round((batchProgress.completed / Math.max(1, batchProgress.total)) * 100)}%`,
                      }}
                    />
                  </div>
                </div>
              )}
            </div>

            {batches.length > 0 ? (
              batches.slice(0, 4).map((batch) => (
                <div className="nr-section-card" key={batch.id} data-testid="batch-result-card">
                  <div className="nr-section-head">
                    <span className="nr-section-title">
                      {t(locale, "batchJobs")} ({batch.completedJobs}/{batch.totalJobs})
                    </span>
                    <span className="mono" style={{ fontSize: 10.5, color: "#6ee7b7" }}>
                      {batch.cacheHits} HIT · ${batch.costSavedUsd.toFixed(3)} saved
                    </span>
                  </div>

                  {batch.failedJobs > 0 && (
                    <button
                      type="button"
                      className="nr-btn nr-btn-emerald"
                      disabled={isRunningBatch}
                      onClick={() => onRunBatch(batchCsv, variants, batch.id)}
                    >
                      <RotateCcw size={12} />
                      <span>{t(locale, "resumeFailed")}</span>
                    </button>
                  )}

                  <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                    {batch.results.map((job) => {
                      const rowSummary = Object.values(job.row).slice(0, 2).join(" · ");
                      return (
                        <div className="nr-batch-job" key={job.jobKey}>
                          <div className="nr-waterfall-top">
                            <span style={{ fontWeight: 600, fontSize: 11.5, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                              #{job.rowIndex + 1} {rowSummary || job.jobKey}
                            </span>
                            <span className={`nr-status-chip ${job.status === "completed" ? job.verified ? "cached" : "preview" : "failed"}`}>
                              {job.variantLabel}
                            </span>
                          </div>
                          <div className="nr-preview-meta-row mono">
                            <span>
                              {job.verified ? t(locale, "verified") : job.status === "failed" ? t(locale, "runFailed") : t(locale, "demo")} · {job.durationMs}ms · {job.cacheHits}H/{job.cacheMisses}M
                            </span>
                            <span style={{ color: "#6ee7b7" }}>
                              ${job.costSavedUsd.toFixed(3)} saved
                            </span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))
            ) : (
              <div className="nr-section-card">
                <p style={{ margin: 0, fontSize: 12, color: "#94A3B8", lineHeight: 1.55 }}>
                  {t(locale, "noBatchesYet")}
                </p>
              </div>
            )}
          </>
            )}
          </>
        )}
      </div>
    </aside>
  );
};
