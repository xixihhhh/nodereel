import React, { useMemo, useState } from "react";
import { CheckCircle2, Flame, Package, Play, Plus, Trash2 } from "lucide-react";
import {
  type SweepAxis,
  type SweepConfig,
  type SweepMatrixResult,
  type WorkflowDocument,
} from "../../../src/browser-engine.js";
import { type Locale, t } from "../i18n.js";
import { FlamegraphPanel } from "./FlamegraphPanel.js";

export interface BatchSweepPanelProps {
  locale: Locale;
  workflow: WorkflowDocument;
  local?: boolean;
  hasDemoNodes?: boolean;
  axes: SweepAxis[];
  schedule: "parallel" | "serial";
  onChangeAxes: (axes: SweepAxis[]) => void;
  onChangeSchedule: (schedule: "parallel" | "serial") => void;
  isRunning: boolean;
  progress: { completed: number; total: number } | null;
  sweeps: SweepMatrixResult[];
  onRunSweep: (config: SweepConfig, dryRun?: boolean) => void;
  onExportPack: (sweep?: SweepConfig) => void;
  onFocusNode: (nodeId: string) => void;
}

function parseValuesText(text: string): unknown[] {
  return text
    .split(",")
    .map((part) => part.trim())
    .filter((part) => part.length > 0)
    .map((token): unknown => {
      if (token === "true") return true;
      if (token === "false") return false;
      if (/^-?\d+(?:\.\d+)?$/.test(token)) return Number(token);
      return token;
    });
}

function formatValuesText(values: unknown[]): string {
  return values.map((v) => String(v)).join(", ");
}

export const BatchSweepPanel: React.FC<BatchSweepPanelProps> = ({
  locale,
  workflow,
  local = false,
  hasDemoNodes = false,
  axes,
  schedule,
  onChangeAxes,
  onChangeSchedule,
  isRunning,
  progress,
  sweeps,
  onRunSweep,
  onExportPack,
  onFocusNode,
}) => {
  const [selectedCellIdx, setSelectedCellIdx] = useState<number | null>(null);
  const [draftTexts, setDraftTexts] = useState<Record<number, string>>({});
  const [previewSweep, setPreviewSweep] = useState<boolean>(hasDemoNodes);

  React.useEffect(() => {
    setPreviewSweep(hasDemoNodes);
  }, [workflow.id, hasDemoNodes]);

  const combinationCount = useMemo(
    () =>
      axes.length === 0
        ? 0
        : axes.reduce((prod, ax) => prod * Math.max(1, ax.values.length), 1),
    [axes]
  );

  const dimsLabel = useMemo(
    () => axes.map((a) => Math.max(1, a.values.length)).join("×"),
    [axes]
  );

  const latestSweep = useMemo(
    () => sweeps.find((s) => s.workflowId === workflow.id) ?? null,
    [sweeps, workflow.id]
  );

  const activeProfile = useMemo(() => {
    if (!latestSweep) return null;
    if (selectedCellIdx !== null && latestSweep.cells[selectedCellIdx]) {
      return latestSweep.cells[selectedCellIdx]!.profile;
    }
    return latestSweep.profile;
  }, [latestSweep, selectedCellIdx]);

  const sharedReusedNodes = useMemo(
    () =>
      latestSweep
        ? latestSweep.nodeReuseSummary.filter((n) => n.cacheHits > 0)
        : [],
    [latestSweep]
  );

  const canRun =
    !isRunning &&
    axes.length > 0 &&
    axes.every((a) => a.key.trim().length > 0 && a.values.length > 0) &&
    combinationCount <= 128;

  const currentSweepConfig: SweepConfig = {
    axes,
    schedule,
    maxConcurrency: schedule === "serial" ? 1 : 4,
  };

  const handleUpdateAxisKey = (index: number, key: string) => {
    const next = axes.map((ax, i) => (i === index ? { ...ax, key } : ax));
    onChangeAxes(next);
  };

  const handleUpdateAxisValues = (index: number, raw: string) => {
    setDraftTexts((prev) => ({ ...prev, [index]: raw }));
    const parsed = parseValuesText(raw);
    const next = axes.map((ax, i) => (i === index ? { ...ax, values: parsed } : ax));
    onChangeAxes(next);
  };

  const handleAddAxis = () => {
    const fallbackNode = workflow.nodes[Math.min(1, workflow.nodes.length - 1)];
    const fallbackKey = fallbackNode ? `${fallbackNode.id}.seed` : "fps";
    onChangeAxes([...axes, { key: fallbackKey, values: [1, 2] }]);
  };

  const handleRemoveAxis = (index: number) => {
    if (axes.length <= 1) return;
    setDraftTexts({});
    onChangeAxes(axes.filter((_, i) => i !== index));
  };

  return (
    <>
      <div className="nr-section-card" data-testid="sweep-config-card">
        <div className="nr-section-head">
          <span className="nr-section-title">{t(locale, "sweepTitle")}</span>
          <span className="nr-count-pill" data-testid="sweep-combo-count">
            {dimsLabel} = {combinationCount}
          </span>
        </div>

        <div className="nr-sweep-axes">
          {axes.map((axis, idx) => (
            <div className="nr-sweep-axis-row" key={`${workflow.id}-ax-${idx}`}>
              <div className="nr-sweep-axis-top">
                <input
                  type="text"
                  className="nr-input mono"
                  aria-label={`${t(locale, "sweepAxisKey")} ${idx + 1}`}
                  data-testid={`sweep-axis-key-${idx}`}
                  value={axis.key}
                  placeholder="nodeId.paramKey"
                  onChange={(e) => handleUpdateAxisKey(idx, e.target.value)}
                />
                {axes.length > 1 && (
                  <button
                    type="button"
                    className="nr-btn nr-btn-icon nr-btn-danger"
                    aria-label={t(locale, "deleteNode")}
                    onClick={() => handleRemoveAxis(idx)}
                  >
                    <Trash2 size={12} />
                  </button>
                )}
              </div>
              <input
                type="text"
                className="nr-input mono"
                aria-label={`${t(locale, "sweepAxisValues")} ${idx + 1}`}
                data-testid={`sweep-axis-values-${idx}`}
                value={draftTexts[idx] ?? formatValuesText(axis.values)}
                placeholder="val1, val2"
                onChange={(e) => handleUpdateAxisValues(idx, e.target.value)}
                onBlur={() =>
                  setDraftTexts((prev) => {
                    const copy = { ...prev };
                    delete copy[idx];
                    return copy;
                  })
                }
              />
            </div>
          ))}
        </div>

        <div className="nr-sweep-controls-row">
          <button
            type="button"
            className="nr-btn"
            onClick={handleAddAxis}
            data-testid="sweep-add-axis-btn"
          >
            <Plus size={12} />
            <span>{t(locale, "sweepAddAxis")}</span>
          </button>

          <select
            className="nr-select"
            aria-label={t(locale, "sweepSchedule")}
            data-testid="sweep-schedule-select"
            value={schedule}
            onChange={(e) =>
              onChangeSchedule(e.target.value === "serial" ? "serial" : "parallel")
            }
          >
            <option value="parallel">{t(locale, "sweepParallel")}</option>
            <option value="serial">{t(locale, "sweepSerial")}</option>
          </select>
        </div>

        {local && hasDemoNodes && (
          <label className="nr-switch-row" data-testid="sweep-dry-run-toggle">
            <span style={{ fontSize: 11, color: "#CBD5E1" }}>
              {t(locale, "sweepDryRunPreview")}
            </span>
            <input
              type="checkbox"
              checked={previewSweep}
              onChange={(e) => setPreviewSweep(e.target.checked)}
            />
          </label>
        )}

        <div className="nr-sweep-actions-row">
          <button
            type="button"
            className="nr-btn nr-btn-primary"
            style={{ flex: 1 }}
            disabled={!canRun}
            onClick={() => {
              setSelectedCellIdx(null);
              onRunSweep(currentSweepConfig, local && hasDemoNodes ? previewSweep : undefined);
            }}
            data-testid="run-sweep-btn"
          >
            <Play size={12} fill="currentColor" />
            <span>
              {isRunning
                ? t(locale, "sweepRunning")
                : `${t(locale, "sweepRun")} (${dimsLabel} = ${combinationCount})`}
            </span>
          </button>

          <button
            type="button"
            className="nr-btn nr-btn-emerald"
            onClick={() => onExportPack(currentSweepConfig)}
            title={t(locale, "exportPackTooltip")}
            data-testid="sweep-export-pack-btn"
          >
            <Package size={12} />
            <span>{t(locale, "exportPack")}</span>
          </button>
        </div>

        {progress && (
          <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
            <div className="nr-preview-meta-row mono">
              <span>{t(locale, "sweepProgress")}</span>
              <span>
                {progress.completed}/{progress.total}
              </span>
            </div>
            <div className="nr-bar-track">
              <div
                className="nr-bar-fill"
                style={{
                  width: `${Math.round((progress.completed / Math.max(1, progress.total)) * 100)}%`,
                }}
              />
            </div>
          </div>
        )}
      </div>

      {latestSweep ? (
        <>
          <div className="nr-section-card" data-testid="sweep-results-card">
            <div className="nr-section-head">
              <span className="nr-section-title" style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
                <CheckCircle2 size={12} color="#10B981" />
                {t(locale, "sweepSummary")}
              </span>
              <span className="mono" style={{ fontSize: 10.5, color: "#94A3B8" }}>
                {latestSweep.schedule.toUpperCase()} · {latestSweep.wallDurationMs}ms
              </span>
            </div>

            <div className="nr-metrics-grid">
              <div className="nr-metric-box">
                <div className="nr-metric-label">{t(locale, "sweepCombinations")}</div>
                <div className="nr-metric-val mono" data-testid="sweep-completed-count">
                  {latestSweep.completedCombinations}/{latestSweep.totalCombinations}
                </div>
              </div>
              <div className="nr-metric-box">
                <div className="nr-metric-label">{t(locale, "cacheHitRate")}</div>
                <div className="nr-metric-val emerald mono" data-testid="sweep-hit-rate">
                  {Math.round(latestSweep.overallCacheHitRate * 100)}%
                </div>
              </div>
              <div className="nr-metric-box">
                <div className="nr-metric-label">{t(locale, "sweepSharedReused")}</div>
                <div className="nr-metric-val emerald mono" style={{ fontSize: 13.5 }} data-testid="sweep-shared-count">
                  {sharedReusedNodes.length} {t(locale, "nodes")}
                </div>
              </div>
              <div className="nr-metric-box">
                <div className="nr-metric-label">{t(locale, "sweepWallTime")}</div>
                <div className="nr-metric-val mono" style={{ fontSize: 13.5 }}>
                  {latestSweep.wallDurationMs}ms
                </div>
              </div>
            </div>

            <div className="nr-sweep-reuse-list" data-testid="sweep-reuse-list">
              <div className="nr-field-label">
                <span>{t(locale, "sweepNodeReuse")}</span>
                <span className="mono">
                  {latestSweep.totalCacheHits}H / {latestSweep.totalCacheMisses}M
                </span>
              </div>
              {latestSweep.nodeReuseSummary.map((node) => (
                <button
                  key={node.nodeId}
                  type="button"
                  className="nr-sweep-reuse-row"
                  onClick={() => onFocusNode(node.nodeId)}
                >
                  <span className="nr-sweep-reuse-name">
                    {node.nodeLabel} <small className="mono">({node.nodeId})</small>
                  </span>
                  <span
                    className={`nr-status-chip ${node.cacheHits > 0 ? "cached" : "completed"}`}
                    data-testid={`sweep-reuse-${node.nodeId}`}
                  >
                    {node.executions} run · {node.cacheHits} HIT
                  </span>
                </button>
              ))}
            </div>

            <div className="nr-sweep-cells-list" data-testid="sweep-cells-list">
              <div className="nr-field-label">
                <span>{t(locale, "sweepMatrixCells")}</span>
                <button
                  type="button"
                  className="nr-link-btn mono"
                  onClick={() => setSelectedCellIdx(null)}
                >
                  <Flame size={10} />
                  <span>{t(locale, "sweepAllTimeline")}</span>
                </button>
              </div>
              {latestSweep.cells.map((cell) => {
                const isSelected = selectedCellIdx === cell.cellIndex;
                return (
                  <button
                    key={cell.cellId}
                    type="button"
                    className={`nr-batch-job nr-sweep-cell-btn${isSelected ? " active" : ""}`}
                    data-testid={`sweep-cell-${cell.cellIndex}`}
                    onClick={() =>
                      setSelectedCellIdx((cur) => (cur === cell.cellIndex ? null : cell.cellIndex))
                    }
                  >
                    <div className="nr-waterfall-top">
                      <span className="nr-sweep-cell-label mono">{cell.label}</span>
                      <span
                        className={`nr-status-chip ${
                          cell.status === "completed"
                            ? cell.cacheHits > 0
                              ? "cached"
                              : "completed"
                            : "failed"
                        }`}
                      >
                        {Math.round(cell.cacheHitRate * 100)}% CAS
                      </span>
                    </div>
                    <div className="nr-preview-meta-row mono">
                      <span>
                        {cell.durationMs}ms · {cell.cacheHits}H/{cell.cacheMisses}M
                      </span>
                      <span>#{cell.outputHash.slice(0, 10)}</span>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {activeProfile && (
            <FlamegraphPanel
              profile={activeProfile}
              locale={locale}
              onFocusNode={onFocusNode}
              testIdPrefix="sweep-fg"
            />
          )}
        </>
      ) : (
        <div className="nr-section-card">
          <p style={{ margin: 0, fontSize: 12, color: "#94A3B8", lineHeight: 1.55 }}>
            {t(locale, "sweepEmptyHint")}
          </p>
        </div>
      )}
    </>
  );
};
