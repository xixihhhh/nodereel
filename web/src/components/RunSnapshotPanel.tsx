import React from "react";
import { compareWorkflow, type RunRecord, type WorkflowDocument } from "../../../src/browser-engine.js";
import type { Locale } from "../i18n.js";

interface Props {
  run: RunRecord;
  current: WorkflowDocument;
  locale: Locale;
  disabled: boolean;
  onRestore: (run: RunRecord) => void;
}

function valueText(value: unknown): string {
  if (value === undefined) return "—";
  return typeof value === "string" ? value : JSON.stringify(value);
}

export function RunSnapshotPanel({ run, current, locale, disabled, onRestore }: Props) {
  const zh = locale === "zh";
  if (!run.snapshot) return <div className="nr-audit-label">
    {zh ? "这次运行没有保存工作流快照。" : "This run has no workflow snapshot."}
  </div>;
  const changes = compareWorkflow(run.snapshot, current);
  return (
    <section className="nr-section-card" data-testid="run-snapshot">
      <div className="nr-section-head">
        <span className="nr-section-title">{zh ? "与当前画布比较" : "Compare with canvas"}</span>
        <button type="button" className="nr-btn" data-testid="restore-run" disabled={disabled || !changes.length}
          onClick={() => onRestore(run)}>
          {zh ? "恢复到画布" : "Restore to canvas"}
        </button>
      </div>
      <div className="nr-audit-label">{new Date(run.startedAt).toLocaleString(zh ? "zh-CN" : "en-US")}</div>
      {changes.length ? (
        <div className="nr-snapshot-diff" data-testid="snapshot-diff">
          {changes.map(({ path, before, after }) => (
            <div key={path}>
              <strong>{path}</strong>
              <div><span>{valueText(before)}</span> → {valueText(after)}</div>
            </div>
          ))}
        </div>
      ) : <div className="nr-audit-label">{zh ? "与本次运行的工作流一致" : "The canvas matches this run."}</div>}
      <details>
        <summary>{zh ? "运行参数和节点版本" : "Run settings and node versions"}</summary>
        <pre className="nr-snapshot-diff mono">{JSON.stringify({
          parameters: run.snapshot.parameters, versions: run.snapshot.nodeVersions,
          batchRow: run.snapshot.batchRow, variant: run.snapshot.batchVariant,
        }, null, 2)}</pre>
      </details>
    </section>
  );
}
