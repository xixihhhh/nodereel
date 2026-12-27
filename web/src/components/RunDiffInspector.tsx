import React, { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ArrowLeftRight, GitCompareArrows, X } from "lucide-react";
import { compareRuns, type RunRecord, type RunSide } from "../../../src/browser-engine.js";
import type { Locale } from "../i18n.js";
import { formatByteSize } from "../utils/geometry.js";

type Header = Pick<RunRecord, "id" | "workflowName" | "startedAt" | "durationMs">;
interface Props { runs: RunRecord[]; current: RunRecord; local: boolean; locale: Locale }

function delta(ms: number) { return `${ms > 0 ? "+" : ""}${ms} ms`; }
function valueText(value: unknown) {
  if (value === undefined) return "—";
  return typeof value === "string" ? value : JSON.stringify(value);
}

function NodeCell({ node, zh }: { node?: RunSide; zh: boolean }) {
  if (!node) return <div>—</div>;
  const state = node.status === "failed" ? (zh ? "失败" : "Failed")
    : node.status === "skipped" ? (zh ? "跳过" : "Skipped")
    : node.cacheHit ? (zh ? "缓存命中" : "CAS hit")
    : node.status === "completed" ? (zh ? "重新计算" : "Computed") : node.status;
  return <div className="nr-diff-node">
    <div><strong className={node.cacheHit ? "hit" : "miss"}>{state}</strong> · {node.durationMs} ms</div>
    <small>{node.type} · {node.verified ? (zh ? "已核验" : "Verified") : (zh ? "未核验" : "Unverified")}</small>
    {node.artifacts.map(art => <div className="nr-diff-file" key={art.port}>
      <span>{art.name} · {formatByteSize(art.bytes)}</span>
      <small>{art.port !== art.name && `${art.port} · `}{art.mimeType}{art.summary && " · " + art.summary}</small>
      {art.digest && <code title={art.digest}>{art.digest.slice(0, 16)}</code>}
    </div>)}
  </div>;
}

function Comparison({ before, after, zh }: { before: RunRecord; after: RunRecord; zh: boolean }) {
  const diff = useMemo(() => compareRuns(before, after), [before, after]);
  return <>
    <div className="nr-diff-row nr-diff-total">
      <strong>{zh ? "耗时变化" : "Elapsed change"}<small>{delta(diff.durationDeltaMs)}</small></strong>
      {[before, after].map(run => <div key={run.id}>
        <b>{run.durationMs} ms</b>
        <small>{run.cacheHits} {zh ? "命中" : "hits"} · {run.cacheMisses} {zh ? "未命中" : "misses"} · {run.verified ? (zh ? "已核验" : "Verified") : (zh ? "未核验" : "Unverified")}</small>
      </div>)}
    </div>
    <h3>{zh ? "参数变化" : "Parameter changes"} · {diff.parameters.length}</h3>
    {!diff.snapshotsAvailable ? <p>{zh ? "早期运行缺少参数快照，仍可比较执行结果。" : "A legacy run has no parameter snapshot. Execution results are shown below."}</p>
      : !diff.parameters.length && <p>{zh ? "两次运行的参数一致。" : "The parameters match."}</p>}
    {diff.parameters.map((param, i) => <div key={i} className="nr-diff-row" data-testid="diff-param">
      <strong>{param.path}</strong><code>{valueText(param.before)}</code><code>{valueText(param.after)}</code>
    </div>)}
    <h3>{zh ? "节点与产物" : "Nodes and outputs"} · {diff.nodes.length}</h3>
    {diff.nodes.map(n => <div key={n.id} className="nr-diff-row" data-testid={`diff-node-${n.id}`}>
      <strong title={n.after?.label ?? n.before?.label}>{n.id}
        <small>{n.durationDeltaMs !== undefined ? delta(n.durationDeltaMs) : n.before ? (zh ? "已移除" : "Removed") : (zh ? "新增" : "Added")}</small>
        {n.outputChanged && <small className="miss">{zh ? "产物有变化" : "Output changed"}</small>}
      </strong>
      <NodeCell node={n.before} zh={zh} /><NodeCell node={n.after} zh={zh} />
    </div>)}
  </>;
}

export function RunDiffInspector({ runs, current, local, locale }: Props) {
  const zh = locale === "zh";
  const dialog = useRef<HTMLDialogElement>(null);
  const [pair, setPair] = useState<[string, string] | null>(null);
  const [headers, setHeaders] = useState<Header[]>([]);
  const [records, setRecords] = useState<RunRecord[]>([]);
  const [error, setError] = useState(false);
  const show = Boolean(pair);
  useEffect(() => {
    if (!show || !local) return;
    const ctl = new AbortController();
    void fetch("./api/runs?summary=1", { signal: ctl.signal, cache: "no-store" })
      .then(async r => {
        if (!r.ok) throw new Error();
        const result = await r.json() as { runs: Header[] };
        if (!ctl.signal.aborted) setHeaders(result.runs);
      }).catch(() => { if (!ctl.signal.aborted) setError(true); });
    return () => ctl.abort();
  }, [show, local]);

  useEffect(() => {
    if (!pair) return;
    const ctl = new AbortController();
    setRecords([]);
    setError(false);
    void Promise.all(pair.map(async id => {
      const run = runs.find(r => r.id === id);
      if (run) return run;
      if (!local) throw new Error();
      const r = await fetch(`./api/runs/${encodeURIComponent(id)}`, { cache: "no-store", signal: ctl.signal });
      if (!r.ok) throw new Error();
      const data = await r.json() as { run: RunRecord };
      if (data.run?.id !== id) throw new Error();
      return data.run;
    })).then(results => { if (!ctl.signal.aborted) setRecords(results); })
      .catch(() => { if (!ctl.signal.aborted) setError(true); });
    return () => ctl.abort();
  }, [pair, runs, local]);

  const open = () => {
    const previous = runs.find(r => r.id !== current.id && r.workflowId === current.workflowId) ?? runs.find(r => r.id !== current.id);
    if (!previous) return;
    setHeaders(runs);
    setPair([previous.id, current.id]);
    dialog.current?.showModal();
  };
  const label = zh ? "对比两次运行" : "Compare runs";
  return <>
    <button type="button" className="nr-btn" data-testid="compare-runs" disabled={runs.length < 2} onClick={open}>
      <GitCompareArrows size={15}/>{label}
    </button>
    {typeof document !== "undefined" && createPortal(<dialog ref={dialog} className="nr-run-diff" data-testid="run-diff" aria-label={label} onClose={() => setPair(null)}>
      {pair && <>
        <div className="nr-diff-head">
          <div className="nr-section-head"><h2>{label}</h2>
            <button type="button" className="nr-btn" aria-label={zh ? "关闭" : "Close"} onClick={() => dialog.current?.close()}><X size={15}/></button>
          </div>
          <div className="nr-diff-row nr-diff-choose">
            <button type="button" className="nr-btn" onClick={() => setPair([pair[1], pair[0]])}>
              <ArrowLeftRight size={14}/>{zh ? "交换" : "Swap"}
            </button>
            {pair.map((id, i) => <select className="nr-select" key={i} data-testid={`diff-select-${i}`}
              aria-label={i === 0 ? (zh ? "左侧运行" : "Left run") : (zh ? "右侧运行" : "Right run")} value={id}
              onChange={event => {
                const selected = event.currentTarget.value;
                setPair(i === 0 ? [selected, pair[1]] : [pair[0], selected]);
              }}>
              {headers.map(run => <option key={run.id} value={run.id} disabled={run.id === pair[1 - i]}>
                {new Date(run.startedAt).toLocaleTimeString(zh ? "zh-CN" : "en-US", { hour12: false })} · {run.workflowName} · {run.id.slice(-6)} · {new Date(run.startedAt).toLocaleDateString()}
              </option>)}
            </select>)}
          </div>
        </div>
        {error && <p role="alert">{zh ? "未能加载运行记录，请关闭后重试。" : "Could not load history. Close and try again."}</p>}
        {records[0]?.id === pair[0] && records[1]?.id === pair[1]
          ? <Comparison before={records[0]} after={records[1]} zh={zh} />
          : !error && <p role="status">{zh ? "读取中…" : "Loading…"}</p>}
      </>}
    </dialog>, document.body)}
  </>;
}
