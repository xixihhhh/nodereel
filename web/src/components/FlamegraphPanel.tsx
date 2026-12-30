import React, { useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Download, Flame, Maximize2, Minus, Plus, RotateCcw, X } from "lucide-react";
import {
  type FlamegraphSpan,
  type RunProfile,
  type SweepProfile,
  renderFlamegraphSvg,
} from "../../../src/browser-engine.js";
import { type Locale, t } from "../i18n.js";

export interface FlamegraphPanelProps {
  profile: RunProfile | SweepProfile;
  locale: Locale;
  onFocusNode?: (nodeId: string) => void;
  testIdPrefix?: string;
}

const LANE_HEIGHT = 24;
const LANE_GAP = 5;

function barPalette(
  span: FlamegraphSpan,
  highlightCas: boolean,
  highlightCritical: boolean
): { bg: string; border: string; ink: string; dimmed: boolean } {
  if (span.status === "failed") {
    return { bg: "rgba(127, 29, 29, 0.92)", border: "#EF4444", ink: "#FECACA", dimmed: false };
  }
  if (span.status === "skipped") {
    return { bg: "rgba(30, 41, 59, 0.85)", border: "#475569", ink: "#94A3B8", dimmed: false };
  }
  if (span.cacheHit) {
    return {
      bg: highlightCas ? "rgba(6, 95, 70, 0.92)" : "rgba(19, 78, 74, 0.7)",
      border: highlightCas ? "#10B981" : "#2DD4BF",
      ink: "#A7F3D0",
      dimmed: false,
    };
  }
  if (span.isCritical && highlightCritical) {
    return {
      bg: "rgba(154, 52, 18, 0.9)",
      border: "#FF4D2E",
      ink: "#FED7AA",
      dimmed: false,
    };
  }
  return {
    bg: "rgba(30, 58, 95, 0.85)",
    border: "#3B82F6",
    ink: "#DBEAFE",
    dimmed: highlightCas && !highlightCritical,
  };
}

export const FlamegraphPanel: React.FC<FlamegraphPanelProps> = ({
  profile,
  locale,
  onFocusNode,
  testIdPrefix = "fg",
}) => {
  const [zoom, setZoom] = useState(1);
  const [highlightCas, setHighlightCas] = useState(true);
  const [highlightCritical, setHighlightCritical] = useState(true);
  const [hoveredSpan, setHoveredSpan] = useState<FlamegraphSpan | null>(null);
  const [expanded, setExpanded] = useState(false);
  const dialogRef = useRef<HTMLDialogElement | null>(null);

  const hitPct = Math.round(
    (profile.kind === "run" ? profile.cacheHitRate : profile.overallCacheHitRate) * 100
  );
  const hits = profile.kind === "run" ? profile.cacheHits : profile.totalCacheHits;
  const misses = profile.kind === "run" ? profile.cacheMisses : profile.totalCacheMisses;

  const domainMs = useMemo(
    () => Math.max(profile.wallDurationMs, ...profile.spans.map((s) => s.endMs), 1),
    [profile]
  );

  const activeSpan = hoveredSpan ?? profile.spans.find((s) => s.cacheHit) ?? profile.spans[0] ?? null;

  const handleDownloadSvg = () => {
    const svg = renderFlamegraphSvg(profile, {
      width: 1080,
      locale,
      highlightCacheHits: highlightCas,
      highlightCriticalPath: highlightCritical,
    });
    const blob = new Blob([svg], { type: "image/svg+xml;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    const slug = (profile.kind === "run" ? profile.runId : profile.sweepId).replace(/[^a-z0-9_-]/gi, "_");
    a.href = url;
    a.download = `nodereel-flamegraph-${slug}.svg`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const renderTimeline = (isModal: boolean) => {
    const trackHeight = profile.laneCount * (LANE_HEIGHT + LANE_GAP) + 8;
    const ticks = [0, 0.25, 0.5, 0.75, 1];
    return (
      <div className="nr-fg-scroll">
        <div
          className="nr-fg-canvas"
          style={{ width: `${Math.round(zoom * 100)}%`, minWidth: isModal ? 640 : 280 }}
          data-testid={isModal ? `${testIdPrefix}-modal-canvas` : `${testIdPrefix}-canvas`}
        >
          <div className="nr-fg-axis mono">
            {ticks.map((ratio) => (
              <span key={ratio} className="nr-fg-tick" style={{ left: `${ratio * 100}%` }}>
                {Math.round(ratio * domainMs * 10) / 10}ms
              </span>
            ))}
          </div>

          <div className="nr-fg-lanes" style={{ height: trackHeight }}>
            {ticks.map((ratio) => (
              <span
                key={ratio}
                className="nr-fg-gridline"
                style={{ left: `${ratio * 100}%` }}
                aria-hidden="true"
              />
            ))}

            {profile.spans.map((span) => {
              const leftPct = Math.min(94, Math.max(0, (span.startMs / domainMs) * 100));
              const rawWidthPct = ((span.endMs - span.startMs) / domainMs) * 100;
              const widthPct = Math.min(100 - leftPct, Math.max(span.cacheHit ? 5.5 : 4.5, rawWidthPct));
              const topPx = 4 + span.lane * (LANE_HEIGHT + LANE_GAP);
              const palette = barPalette(span, highlightCas, highlightCritical);
              const isSelected = activeSpan?.id === span.id;

              return (
                <button
                  key={`${span.runId}:${span.id}:${span.lane}`}
                  type="button"
                  className={`nr-fg-bar mono${isSelected ? " active" : ""}${span.cacheHit ? " cas-hit" : ""}${span.isCritical ? " critical" : ""}`}
                  data-testid={`${testIdPrefix}-span-${span.nodeId}`}
                  data-cache-hit={span.cacheHit ? "true" : "false"}
                  data-critical={span.isCritical ? "true" : "false"}
                  style={{
                    left: `${leftPct}%`,
                    width: `${widthPct}%`,
                    top: topPx,
                    height: LANE_HEIGHT,
                    background: palette.bg,
                    borderColor: palette.border,
                    color: palette.ink,
                    opacity: palette.dimmed ? 0.55 : 1,
                  }}
                  title={`${span.cellLabel ? `[${span.cellLabel}] ` : ""}${span.nodeLabel} (${span.nodeId}) · ${
                    span.cacheHit ? "CAS HIT (0ms)" : `${span.durationMs}ms`
                  }`}
                  onMouseEnter={() => setHoveredSpan(span)}
                  onFocus={() => setHoveredSpan(span)}
                  onClick={() => {
                    setHoveredSpan(span);
                    onFocusNode?.(span.nodeId);
                  }}
                >
                  <span className="nr-fg-bar-label">
                    {span.nodeId} · {span.cacheHit ? "CAS" : `${span.durationMs}ms`}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      </div>
    );
  };

  const renderControls = (isModal: boolean) => (
    <div className="nr-fg-toolbar">
      <div className="nr-fg-zoom-group">
        <button
          type="button"
          className="nr-btn nr-btn-icon"
          aria-label={t(locale, "zoomOut")}
          onClick={() => setZoom((z) => Math.max(1, Number((z - 0.5).toFixed(1))))}
          disabled={zoom <= 1}
        >
          <Minus size={12} />
        </button>
        <span className="mono nr-fg-zoom-val" data-testid={isModal ? undefined : `${testIdPrefix}-zoom-val`}>
          {zoom.toFixed(1)}×
        </span>
        <button
          type="button"
          className="nr-btn nr-btn-icon"
          aria-label={t(locale, "zoomIn")}
          data-testid={isModal ? undefined : `${testIdPrefix}-zoom-in`}
          onClick={() => setZoom((z) => Math.min(6, Number((z + 0.5).toFixed(1))))}
          disabled={zoom >= 6}
        >
          <Plus size={12} />
        </button>
        {zoom > 1 && (
          <button
            type="button"
            className="nr-btn nr-btn-icon"
            aria-label={t(locale, "fgResetZoom")}
            onClick={() => setZoom(1)}
          >
            <RotateCcw size={11} />
          </button>
        )}
      </div>

      <div className="nr-fg-toggles">
        <button
          type="button"
          className={`nr-fg-chip${highlightCas ? " active-cas" : ""}`}
          onClick={() => setHighlightCas((v) => !v)}
          data-testid={isModal ? undefined : `${testIdPrefix}-toggle-cas`}
        >
          <span className="nr-cat-dot" style={{ background: "#10B981" }} />
          <span>{t(locale, "fgCasHits")}</span>
        </button>
        <button
          type="button"
          className={`nr-fg-chip${highlightCritical ? " active-crit" : ""}`}
          onClick={() => setHighlightCritical((v) => !v)}
          data-testid={isModal ? undefined : `${testIdPrefix}-toggle-critical`}
        >
          <span className="nr-cat-dot" style={{ background: "#FF4D2E" }} />
          <span>{t(locale, "fgCriticalPath")}</span>
        </button>
        <button
          type="button"
          className="nr-btn"
          style={{ height: 24, padding: "0 7px", fontSize: 10.5 }}
          onClick={handleDownloadSvg}
          data-testid={isModal ? undefined : `${testIdPrefix}-export-svg`}
        >
          <Download size={11} />
          <span>SVG</span>
        </button>
        {!isModal && (
          <button
            type="button"
            className="nr-btn nr-btn-icon"
            style={{ height: 24, width: 24 }}
            title={t(locale, "fgExpand")}
            aria-label={t(locale, "fgExpand")}
            data-testid={`${testIdPrefix}-expand-btn`}
            onClick={() => {
              setExpanded(true);
              requestAnimationFrame(() => dialogRef.current?.showModal());
            }}
          >
            <Maximize2 size={11} />
          </button>
        )}
      </div>
    </div>
  );

  const renderDetailBar = () => (
    <div className="nr-fg-detail mono" data-testid={`${testIdPrefix}-hover-detail`}>
      {activeSpan ? (
        <>
          <div className="nr-fg-detail-top">
            <span className="nr-fg-detail-name">
              {activeSpan.cellLabel ? `[${activeSpan.cellLabel}] ` : ""}
              {activeSpan.nodeLabel} ({activeSpan.nodeId})
            </span>
            <span
              className={`nr-status-chip ${
                activeSpan.cacheHit
                  ? "cached"
                  : activeSpan.status === "failed"
                    ? "failed"
                    : activeSpan.isCritical
                      ? "running"
                      : "completed"
              }`}
            >
              {activeSpan.cacheHit
                ? "CAS HIT · 0ms"
                : activeSpan.isCritical
                  ? `${t(locale, "fgCriticalBadge")} · ${activeSpan.durationMs}ms`
                  : `${activeSpan.durationMs}ms`}
            </span>
          </div>
          <div className="nr-fg-detail-meta">
            <span>
              {activeSpan.nodeType} · {activeSpan.startMs}ms → {activeSpan.endMs}ms
            </span>
            {activeSpan.cacheKey && <span>key {activeSpan.cacheKey.slice(0, 10)}</span>}
          </div>
        </>
      ) : (
        <span>{t(locale, "fgHoverHint")}</span>
      )}
    </div>
  );

  return (
    <div className="nr-section-card nr-fg-card" data-testid={`${testIdPrefix}-panel`}>
      <div className="nr-section-head">
        <span className="nr-section-title" style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
          <Flame size={13} color="#FF4D2E" />
          {t(locale, "fgTitle")}
        </span>
        <span className="mono" style={{ fontSize: 10.5, color: "#6ee7b7" }} data-testid={`${testIdPrefix}-summary`}>
          {profile.wallDurationMs}ms · {hitPct}% CAS ({hits}H/{misses}M)
        </span>
      </div>

      <div className="nr-fg-crit-bar mono">
        <span className="nr-fg-crit-label">{t(locale, "fgCriticalPath")}:</span>
        <span className="nr-fg-crit-chain">
          {profile.criticalPath.length > 0 ? profile.criticalPath.join(" → ") : "—"}
        </span>
        <span className="nr-fg-crit-ms">{profile.criticalPathDurationMs}ms</span>
      </div>

      {renderControls(false)}
      {renderTimeline(false)}
      {renderDetailBar()}

      {typeof document !== "undefined" &&
        createPortal(
          <dialog
            ref={dialogRef}
            className="nr-run-diff nr-fg-dialog"
            aria-label={t(locale, "fgTitle")}
            onClose={() => setExpanded(false)}
          >
            {expanded && (
              <>
                <div className="nr-diff-head">
                  <div className="nr-section-head" style={{ paddingBottom: 10 }}>
                    <h2 style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
                      <Flame size={16} color="#FF4D2E" />
                      {t(locale, "fgTitle")} · {profile.workflowName}
                    </h2>
                    <button
                      type="button"
                      className="nr-btn"
                      aria-label={locale === "zh" ? "关闭" : "Close"}
                      onClick={() => dialogRef.current?.close()}
                    >
                      <X size={15} />
                    </button>
                  </div>
                </div>
                <div className="nr-fg-crit-bar mono" style={{ marginBottom: 10 }}>
                  <span className="nr-fg-crit-label">{t(locale, "fgCriticalPath")}:</span>
                  <span className="nr-fg-crit-chain">
                    {profile.criticalPath.length > 0 ? profile.criticalPath.join(" → ") : "—"}
                  </span>
                  <span className="nr-fg-crit-ms">
                    {profile.criticalPathDurationMs}ms / {profile.wallDurationMs}ms · {hitPct}% CAS
                  </span>
                </div>
                {renderControls(true)}
                {renderTimeline(true)}
                {renderDetailBar()}
              </>
            )}
          </dialog>,
          document.body
        )}
    </div>
  );
};
