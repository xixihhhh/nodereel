import { demoNodes } from "../utils/demo-nodes.js";
import React, { useEffect, useRef, useState } from "react";
import {
  Command,
  Download,
  Globe,
  Package,
  Play,
  Redo2,
  Activity,
  ShieldCheck,
  Square,
  Undo2,
  Upload,
} from "lucide-react";
import type { ComplianceStatus, WorkflowDocument } from "../../../src/browser-engine.js";
import { type Locale, t } from "../i18n.js";
import type { PrivacyAuditState, RuntimeHealthInfo } from "../runtime.js";

export interface TopBarProps {
  locale: Locale;
  onToggleLocale: () => void;
  health: RuntimeHealthInfo;
  privacyAudit: PrivacyAuditState;
  templates: WorkflowDocument[];
  activeTemplateId: string;
  onSelectTemplate: (id: string) => void;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  onOpenCommandPalette: () => void;
  onExportJson: () => void;
  onExportPack: () => void;
  onImportJson: (file: File) => void;
  complianceStatus: ComplianceStatus;
  onOpenProvenance: () => void;
  isRunning: boolean;
  runProgressText?: string;
  onRunWorkflow: () => void;
}

export const TopBar: React.FC<TopBarProps> = ({
  locale,
  onToggleLocale,
  health,
  privacyAudit,
  templates,
  activeTemplateId,
  onSelectTemplate,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  onOpenCommandPalette,
  onExportJson,
  onExportPack,
  onImportJson,
  complianceStatus,
  onOpenProvenance,
  isRunning,
  runProgressText,
  onRunWorkflow,
}) => {
  const [auditOpen, setAuditOpen] = useState(false);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!auditOpen) return;
    const onDocClick = (e: MouseEvent) => {
      if (popoverRef.current && !popoverRef.current.contains(e.target as Node)) {
        setAuditOpen(false);
      }
    };
    document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, [auditOpen]);

  return (
    <header className="nr-topbar">
      <div className="nr-topbar-group">
        <div className="nr-brand" title="NodeReel v0.7.1">
          <svg width="24" height="24" viewBox="0 0 32 32" fill="none" aria-hidden="true">
            <rect width="32" height="32" rx="7" fill="#14171D" stroke="#2D3545" strokeWidth="1.2" />
            <path
              d="M9 11 C15 11, 17 21, 23 21"
              stroke="#FF4D2E"
              strokeWidth="2.2"
              strokeLinecap="round"
            />
            <path
              d="M9 21 C15 21, 17 11, 23 11"
              stroke="#3B82F6"
              strokeWidth="1.8"
              strokeLinecap="round"
              opacity="0.85"
            />
            <circle cx="9" cy="11" r="2.7" fill="#F59E0B" />
            <circle cx="9" cy="21" r="2.7" fill="#10B981" />
            <circle cx="23" cy="11" r="2.7" fill="#3B82F6" />
            <circle cx="23" cy="21" r="2.7" fill="#FF4D2E" />
          </svg>
          <span className="nr-brand-title">NodeReel</span>
          <span className="nr-brand-ver mono">v{health.version}</span>
        </div>

        <a className="nr-preflight-link" href={`./preflight-demo.html?lang=${locale}`} target="_blank" rel="noopener"
          aria-label={locale === "zh" ? "预检演示与缓存对比，在新标签页打开" : "Preflight demo and Run-Diff in a new tab"}>
          {locale === "zh" ? "预检演示" : <>Preflight<span> demo</span></>}
        </a>

        <div className="nr-divider nr-desktop-only" />

        <div className="nr-mode-wrap nr-desktop-only" ref={popoverRef}>
          <button
            type="button"
            className="nr-mode-pill mono"
            data-testid="privacy-mode-pill"
            onClick={() => setAuditOpen((v) => !v)}
            aria-expanded={auditOpen}
          >
            <span className="nr-led" />
            {health.mode === "local"
              ? `${t(locale, "modeLocal")}${health.ffmpegAvailable ? " · FFmpeg" : ""}`
              : t(locale, "modeOffline")}
          </button>

          {auditOpen && (
            <div className="nr-popover" role="dialog" aria-label={t(locale, "privacyTitle")}>
              <div className="nr-popover-head">
                <span className="nr-popover-title" style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                  <Activity size={15} color="#10B981" />
                  {t(locale, "privacyTitle")}
                </span>
              </div>
              <div className="nr-audit-grid">
                <div className="nr-audit-stat">
                  <div className="nr-audit-label">{t(locale, "privacySameOrigin")}</div>
                  <div className="nr-audit-val mono">{privacyAudit.sameOriginRequests}</div>
                </div>
                <div className="nr-audit-stat">
                  <div className="nr-audit-label">{t(locale, "privacyExternal")}</div>
                  <div className="nr-audit-val mono">{privacyAudit.externalRequests}</div>
                </div>
              </div>
              <div
                className="nr-audit-stat"
                style={{ marginBottom: 10, display: "flex", justifyContent: "space-between", alignItems: "center" }}
              >
                <span className="nr-audit-label">{t(locale, "privacyRuntime")}</span>
                <span className="mono" style={{ fontSize: 11, color: "#F1F5F9" }}>
                  {health.mode === "local"
                    ? t(locale, "privacyRuntimeLocal")
                    : t(locale, "privacyRuntimeBrowser")}
                </span>
              </div>
              <p className="nr-popover-note">{t(locale, "privacyTip")}</p>
            </div>
          )}
        </div>

        <select
          className="nr-select"
          aria-label="Workflow Template"
          data-testid="template-select"
          disabled={isRunning}
          value={activeTemplateId}
          onChange={(e) => onSelectTemplate(e.target.value)}
        >
          {templates.map((tpl) => (
            <option key={tpl.id} value={tpl.id}>
              {locale === "zh" && tpl.nameZh ? tpl.nameZh : tpl.name}
              {demoNodes(tpl).length > 0 ? (locale === "zh" ? " · 含演示" : " · Demo steps") : ""}
            </option>
          ))}
        </select>
      </div>

      <div className="nr-topbar-group">
        <button
          type="button"
          className="nr-btn nr-btn-icon nr-desktop-only"
          onClick={onUndo}
          disabled={!canUndo}
          title={`${t(locale, "undo")} (⌘Z)`}
          aria-label={t(locale, "undo")}
        >
          <Undo2 size={14} />
        </button>
        <button
          type="button"
          className="nr-btn nr-btn-icon nr-desktop-only"
          onClick={onRedo}
          disabled={!canRedo}
          title={`${t(locale, "redo")} (⇧⌘Z)`}
          aria-label={t(locale, "redo")}
        >
          <Redo2 size={14} />
        </button>

        <button
          type="button"
          className="nr-btn nr-desktop-only"
          onClick={onOpenCommandPalette}
          data-testid="cmdk-trigger"
          aria-label={t(locale, "commandPalette")}
          title={`${t(locale, "commandPalette")} (⌘K)`}
        >
          <Command size={13} />
          <span>{t(locale, "commandPalette")}</span>
          <span className="nr-kbd">⌘K</span>
        </button>

        <button
          type="button"
          className="nr-btn nr-desktop-only"
          onClick={() => fileInputRef.current?.click()}
          title={t(locale, "importJson")}
          aria-label={t(locale, "importJson")}
        >
          <Upload size={13} />
          <span>{t(locale, "importJson")}</span>
        </button>
        <input
          ref={fileInputRef}
          type="file"
          accept=".json,.nodereel.json,.zip,.nodereel.zip,application/json,application/zip"
          style={{ display: "none" }}
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) onImportJson(file);
            e.target.value = "";
          }}
        />

        <button
          type="button"
          className="nr-btn nr-desktop-only"
          onClick={onExportJson}
          title={t(locale, "exportJson")}
          aria-label={t(locale, "exportJson")}
        >
          <Download size={13} />
          <span>{t(locale, "exportJson")}</span>
        </button>

        <button
          type="button"
          className={`nr-btn nr-prov-top-btn ${complianceStatus} nr-desktop-only`}
          onClick={onOpenProvenance}
          title={t(locale, "provButtonTooltip")}
          aria-label={t(locale, "provButton")}
          data-testid="provenance-drawer-btn"
        >
          <span className={`nr-prov-dot ${complianceStatus}`} />
          <ShieldCheck size={13} />
          <span>{t(locale, "provButton")}</span>
        </button>

        <button
          type="button"
          className="nr-btn nr-btn-emerald nr-desktop-only"
          onClick={onExportPack}
          title={t(locale, "exportPackTooltip")}
          aria-label={t(locale, "exportPack")}
          data-testid="export-pack-btn"
        >
          <Package size={13} />
          <span>{t(locale, "exportPack")}</span>
        </button>

        <button
          type="button"
          className="nr-btn"
          onClick={onToggleLocale}
          data-testid="locale-toggle"
          title="Switch Language / 切换语言"
          style={{ padding: "0 8px" }}
        >
          <Globe size={13} />
          <span className="mono">{locale === "en" ? "中文" : "EN"}</span>
        </button>

        <button
          type="button"
          className="nr-btn nr-btn-primary"
          onClick={onRunWorkflow}
          disabled={isRunning}
          data-testid="run-workflow-btn"
        >
          {isRunning ? <Square size={12} fill="currentColor" /> : <Play size={12} fill="currentColor" />}
          <span>
            {isRunning
              ? runProgressText
                ? `${t(locale, "running")} ${runProgressText}`
                : t(locale, "running")
              : t(locale, "runWorkflow")}
          </span>
        </button>
      </div>
    </header>
  );
};
