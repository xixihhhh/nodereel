import React, { useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileCheck2,
  Package,
  ShieldAlert,
  ShieldCheck,
  Upload,
  X,
} from "lucide-react";
import {
  type ComplianceStatus,
  type ProvenanceBundleV1,
  type ProvenanceVerificationResult,
  type RunRecord,
  type WorkflowDocument,
  verifyProvenanceBundle,
} from "../../../src/browser-engine.js";
import { type Locale, t } from "../i18n.js";

export interface ProvenanceDrawerProps {
  open: boolean;
  locale: Locale;
  workflow: WorkflowDocument;
  run?: RunRecord | null;
  bundle: ProvenanceBundleV1;
  onClose: () => void;
  onFocusNode: (nodeId: string) => void;
  onExportPackWithProvenance: () => void;
}

function statusLabel(status: ComplianceStatus, locale: Locale): string {
  if (status === "green") return t(locale, "provStatusGreen");
  if (status === "amber") return t(locale, "provStatusAmber");
  return t(locale, "provStatusRed");
}

function licenseLabel(tier: string, locale: Locale): string {
  const map: Record<string, { en: string; zh: string }> = {
    "commercial-api": { en: "commercial-api", zh: "商业 API 许可" },
    "open-weights-apache2": { en: "open-weights-apache2", zh: "Apache-2.0 开源权重" },
    "open-weights-community": { en: "open-weights-community", zh: "社区开源权重" },
    "local-original": { en: "local-original", zh: "本地原创素材" },
    unknown: { en: "unknown", zh: "未知许可" },
  };
  return map[tier]?.[locale] ?? tier;
}

export const ProvenanceDrawer: React.FC<ProvenanceDrawerProps> = ({
  open,
  locale,
  workflow,
  run,
  bundle,
  onClose,
  onFocusNode,
  onExportPackWithProvenance,
}) => {
  const [verification, setVerification] = useState<ProvenanceVerificationResult | null>(null);
  const [externalLabel, setExternalLabel] = useState<string | null>(null);
  const verifyFileRef = useRef<HTMLInputElement | null>(null);

  // Reset verification display when workflow/bundle changes
  useEffect(() => {
    setVerification(null);
    setExternalLabel(null);
  }, [bundle.integrity.bundleSha256]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  const handleVerifyCurrent = () => {
    setExternalLabel(null);
    const result = verifyProvenanceBundle(bundle, {
      workflow,
      run: run ?? undefined,
    });
    setVerification(result);
  };

  const handleExportJson = () => {
    const json = `${JSON.stringify(bundle, null, 2)}\n`;
    const blob = new Blob([json], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${workflow.id || "workflow"}.provenance.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleVerifyExternalFile = (file: File) => {
    void file.text().then((raw) => {
      setExternalLabel(file.name);
      const result = verifyProvenanceBundle(raw, { workflow });
      setVerification(result);
    });
  };

  const status = bundle.compliance.status;
  const reasons = locale === "zh" ? bundle.compliance.reasonsZh : bundle.compliance.reasons;
  const disclosures = [
    bundle.platformDisclosures.douyin,
    bundle.platformDisclosures.tiktok,
    bundle.platformDisclosures.youtube,
  ];

  return (
    <div
      className="nr-drawer-backdrop"
      role="presentation"
      onClick={onClose}
    >
      <aside
        className="nr-prov-drawer"
        role="dialog"
        aria-modal="true"
        aria-label={t(locale, "provTitle")}
        data-testid="provenance-drawer"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="nr-prov-head">
          <div className="nr-prov-head-left">
            {status === "red" ? (
              <ShieldAlert size={16} color="#EF4444" />
            ) : status === "amber" ? (
              <AlertTriangle size={16} color="#F59E0B" />
            ) : (
              <ShieldCheck size={16} color="#10B981" />
            )}
            <div>
              <h2 className="nr-prov-title">{t(locale, "provTitle")}</h2>
              <div className="mono nr-prov-sub">
                {bundle.schema} · C2PA {bundle.c2pa.specVersion} · {bundle.catalogAsOf}
              </div>
            </div>
          </div>
          <button
            type="button"
            className="nr-btn nr-btn-icon"
            onClick={onClose}
            aria-label={t(locale, "provClose")}
            data-testid="provenance-close-btn"
          >
            <X size={14} />
          </button>
        </div>

        <div className="nr-prov-body">
          {/* Compliance Summary Card */}
          <section className="nr-section-card" data-testid="provenance-compliance-card">
            <div className="nr-section-head">
              <span className="nr-section-title">{t(locale, "provComplianceHeading")}</span>
              <span
                className={`nr-prov-badge ${status}`}
                data-testid="provenance-compliance-badge"
              >
                <span className={`nr-prov-dot ${status}`} />
                {statusLabel(status, locale)}
              </span>
            </div>

            <div className="nr-metrics-grid">
              <div className="nr-metric-box">
                <div className="nr-metric-label">{t(locale, "provArtifactsCount")}</div>
                <div className="nr-metric-val mono">{bundle.summary.totalArtifacts}</div>
              </div>
              <div className="nr-metric-box">
                <div className="nr-metric-label">{t(locale, "provAiNodesCount")}</div>
                <div className="nr-metric-val mono">{bundle.summary.aiNodeCount}</div>
              </div>
              <div className="nr-metric-box">
                <div className="nr-metric-label">{t(locale, "provInputsCount")}</div>
                <div className="nr-metric-val mono">{bundle.summary.upstreamInputCount}</div>
              </div>
              <div className="nr-metric-box">
                <div className="nr-metric-label">{t(locale, "provBundleHash")}</div>
                <div className="nr-metric-val mono" style={{ fontSize: 12 }}>
                  {bundle.integrity.bundleSha256.slice(0, 12)}
                </div>
              </div>
            </div>

            <div className="nr-prov-pills" data-testid="provenance-license-tiers">
              {bundle.compliance.licenseTiers.map((tier) => (
                <span key={tier} className={`nr-license-pill tier-${tier} mono`}>
                  {licenseLabel(tier, locale)}
                </span>
              ))}
              {bundle.summary.containsSyntheticVideo && (
                <span className="nr-license-pill synth mono">{t(locale, "provSynthVideo")}</span>
              )}
              {bundle.summary.containsSyntheticAudio && (
                <span className="nr-license-pill synth mono">{t(locale, "provSynthAudio")}</span>
              )}
              {bundle.summary.containsSyntheticImage && (
                <span className="nr-license-pill synth mono">{t(locale, "provSynthImage")}</span>
              )}
            </div>

            <ul className="nr-prov-reasons">
              {reasons.map((line, i) => (
                <li key={i}>{line}</li>
              ))}
            </ul>

            <div className="nr-prov-actions">
              <button
                type="button"
                className="nr-btn nr-btn-emerald"
                onClick={handleVerifyCurrent}
                data-testid="provenance-verify-btn"
              >
                <FileCheck2 size={13} />
                <span>{t(locale, "provVerifyNow")}</span>
              </button>
              <button
                type="button"
                className="nr-btn"
                onClick={handleExportJson}
                data-testid="provenance-export-json-btn"
              >
                <Download size={13} />
                <span>{t(locale, "provExportJson")}</span>
              </button>
              <button
                type="button"
                className="nr-btn"
                onClick={onExportPackWithProvenance}
                data-testid="provenance-export-pack-btn"
              >
                <Package size={13} />
                <span>{t(locale, "provExportPack")}</span>
              </button>
              <button
                type="button"
                className="nr-btn"
                onClick={() => verifyFileRef.current?.click()}
                data-testid="provenance-verify-file-btn"
              >
                <Upload size={13} />
                <span>{t(locale, "provVerifyFile")}</span>
              </button>
              <input
                ref={verifyFileRef}
                type="file"
                accept=".json,application/json"
                style={{ display: "none" }}
                data-testid="provenance-verify-file-input"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) handleVerifyExternalFile(file);
                  e.target.value = "";
                }}
              />
            </div>

            {verification && (
              <div
                className={`nr-prov-verify-box ${verification.valid ? "pass" : "fail"}`}
                data-testid="provenance-verify-result"
              >
                <div className="nr-section-head">
                  <span className="nr-prov-verify-title" data-testid="provenance-verify-status">
                    {verification.valid ? (
                      <CheckCircle2 size={13} color="#10B981" />
                    ) : (
                      <ShieldAlert size={13} color="#EF4444" />
                    )}
                    <span>
                      {verification.valid
                        ? t(locale, "provVerifyPass")
                        : t(locale, "provVerifyFail")}
                    </span>
                    {externalLabel && <span className="mono">({externalLabel})</span>}
                  </span>
                  <span className="mono" style={{ fontSize: 10 }}>
                    {verification.checkedArtifacts}A · {verification.checkedAiNodes} AI
                  </span>
                </div>
                <div className="nr-prov-checks">
                  {verification.checks.map((chk) => (
                    <div key={chk.id} className="nr-prov-check-row mono">
                      <span className={chk.passed ? "ok" : "bad"}>
                        {chk.passed ? "PASS" : "FAIL"}
                      </span>
                      <span>{chk.detail}</span>
                    </div>
                  ))}
                </div>
                {verification.errors.length > 0 && (
                  <div className="nr-prov-errors mono">
                    {verification.errors.map((err, idx) => (
                      <div key={idx}>{err}</div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </section>

          {/* Platform AI Disclosure Matrix */}
          <section className="nr-section-card" data-testid="provenance-disclosures-card">
            <span className="nr-section-title">{t(locale, "provDisclosuresHeading")}</span>
            <div className="nr-prov-disclosure-list">
              {disclosures.map((item) => (
                <div key={item.platform} className="nr-prov-disclosure-row">
                  <div className="nr-prov-disclosure-top">
                    <strong className="mono" style={{ textTransform: "uppercase" }}>
                      {item.platform}
                    </strong>
                    <span
                      className={`nr-prov-sev ${item.severity}`}
                      data-testid={`prov-disclosure-${item.platform}`}
                    >
                      {item.required
                        ? t(locale, "provRequired")
                        : item.severity === "recommended"
                          ? t(locale, "provRecommended")
                          : t(locale, "provNotRequired")}
                    </span>
                  </div>
                  <div className="nr-prov-disclosure-label">
                    {locale === "zh" ? item.labelZh : item.label}
                  </div>
                </div>
              ))}
            </div>
          </section>

          {/* Cascading Artifact Lineage List */}
          <section className="nr-section-card" data-testid="provenance-artifacts-list">
            <div className="nr-section-head">
              <span className="nr-section-title">{t(locale, "provLineageHeading")}</span>
              <span className="mono" style={{ fontSize: 10, color: "#94A3B8" }}>
                {bundle.execution.runId ? `run ${bundle.execution.runId.slice(0, 12)}` : t(locale, "provStaticGraph")}
              </span>
            </div>

            <div className="nr-prov-artifact-items">
              {bundle.artifacts.map((art) => (
                <div key={art.nodeId} className="nr-prov-artifact-card">
                  <div className="nr-section-head">
                    <button
                      type="button"
                      className="nr-link-btn"
                      onClick={() => {
                        onFocusNode(art.nodeId);
                        onClose();
                      }}
                    >
                      <strong style={{ color: "#F1F5F9" }}>{art.nodeLabel}</strong>
                      <span className="mono" style={{ color: "#64748B" }}>({art.nodeId})</span>
                    </button>
                    <span className={`nr-prov-badge compact ${art.compliance.status}`}>
                      <span className={`nr-prov-dot ${art.compliance.status}`} />
                      {art.compliance.status.toUpperCase()}
                    </span>
                  </div>

                  <div className="nr-prov-chain mono">
                    {art.lineageChain.join(" → ")}
                  </div>

                  {art.outputs.map((out) => (
                    <div key={`${art.nodeId}:${out.port}`} className="nr-prov-kv mono">
                      <span>{out.fileName ?? out.port} ({out.mimeType})</span>
                      <span>sha256:{out.sha256.slice(0, 14)}</span>
                    </div>
                  ))}

                  {art.upstreamInputs.length > 0 && (
                    <div className="nr-prov-subblock">
                      <span className="nr-prov-sublabel">{t(locale, "provUpstreamAssets")}</span>
                      {art.upstreamInputs.map((inp) => (
                        <div key={inp.nodeId} className="nr-prov-kv mono">
                          <span>{inp.fileName ?? inp.label}</span>
                          <span>sha256:{inp.sha256.slice(0, 14)}</span>
                        </div>
                      ))}
                    </div>
                  )}

                  {art.aiNodes.length > 0 && (
                    <div className="nr-prov-subblock">
                      <span className="nr-prov-sublabel">{t(locale, "provAiLineage")}</span>
                      {art.aiNodes.map((ai) => (
                        <div key={ai.nodeId} className="nr-prov-ai-row">
                          <div className="nr-prov-kv mono">
                            <span style={{ color: "#F1F5F9" }}>{ai.canonicalModelId}</span>
                            <span className={`nr-license-pill tier-${ai.licenseTier}`}>
                              {ai.licenseTier}
                            </span>
                          </div>
                          <div className="nr-prov-kv mono" style={{ color: "#94A3B8" }}>
                            <span>{ai.provider} · {ai.nodeType}</span>
                            <span>params:{ai.paramsHash.slice(0, 10)}</span>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              ))}
            </div>
          </section>

          {/* C2PA Semantic Claim Details */}
          <section className="nr-section-card">
            <details>
              <summary>{t(locale, "provC2paDetails")}</summary>
              <div className="nr-prov-c2pa-meta mono">
                <div>claimGenerator: {bundle.c2pa.claimGenerator}</div>
                <div>digitalSourceType: {bundle.c2pa.digitalSourceType}</div>
                <div>ingredients: {bundle.c2pa.ingredients.length} · actions: {bundle.c2pa.actions.length}</div>
                <div>workflowSha256: {bundle.integrity.workflowSha256}</div>
                <div>lineageRootSha256: {bundle.integrity.lineageRootSha256}</div>
                <div>bundleSha256: {bundle.integrity.bundleSha256}</div>
              </div>
              <pre className="nr-snapshot-diff mono" style={{ maxHeight: 220 }}>
                {JSON.stringify(bundle, null, 2)}
              </pre>
            </details>
          </section>
        </div>
      </aside>
    </div>
  );
};
