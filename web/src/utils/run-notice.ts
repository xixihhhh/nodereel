import { NODE_REGISTRY, type RunRecord } from "../../../src/browser-engine.js";
import { t, type Locale } from "../i18n.js";

export function readableError(reason: string, locale: Locale): string {
  const file = /^Cannot (?:decode|read media file) "([^"]+)"/.exec(reason)?.[1]?.split(/[\\/]/).pop();
  if (file) {
    if (reason.startsWith("Cannot decode")) return locale === "zh"
      ? `无法解码“${file}”，请检查文件是否损坏。` : `Cannot decode “${file}”. Check the file for damage.`;
    return locale === "zh" ? `无法读取“${file}”，请检查路径和读取权限。` : `Cannot read “${file}”. Check its path and permissions.`;
  }
  if (locale === "zh") {
    if (reason.startsWith("A preview cannot")) return "上游只有演示结果。请先接入真实素材，再渲染或导出。";
    if (reason.startsWith("Missing required input:")) return `请连接必需的输入端口“${reason.slice(reason.indexOf(":") + 1).trim()}”。`;
    if (reason.includes("Install ffmpeg")) return "请安装FFmpeg和ffprobe，再运行本地媒体节点。";
    if (reason.includes("non-empty shot manifest")) return "导出前请接入至少包含一个镜头的清单。";
  }
  return reason;
}

export function runNotice(run: RunRecord, locale: Locale): { text: string; kind: "error" | "success" | "info" } {
  const failed = run.nodeRuns.find((n) => n.status === "failed");
  if (run.status === "failed" || failed) {
    const reason = readableError(failed?.error || run.error || "", locale);
    const def = failed && NODE_REGISTRY.get(failed.nodeType);
    const label = locale === "zh" && failed?.nodeLabel === def?.labelEn ? def?.labelZh : failed?.nodeLabel;
    const node = failed ? `${label || failed.nodeType} [${failed.nodeId}]` : "";
    return { kind: "error", text: [t(locale, "runFailed"), node, reason].filter(Boolean).join(" · ") };
  }
  if (run.status !== "completed") return { kind: "info", text: t(locale, "runIncomplete") };
  if (!run.verified || run.dryRun || run.nodeRuns.some((n) => !n.verified && n.status !== "skipped")) {
    return { kind: "info", text: `${t(locale, "previewDone")} · ${run.cacheHits}/${run.totalNodes} ${t(locale, "cached")}` };
  }
  const text = run.cacheHits
    ? `${t(locale, "toastRunCached")} · ${run.cacheHits}/${run.totalNodes}${run.costSavedUsd > 0 ? ` · ${run.costSavedUsd.toFixed(3)} ${t(locale, "saved")}` : ""}`
    : `${t(locale, "toastRunDone")} · ${run.durationMs}ms · ${run.totalNodes} ${t(locale, "nodes")}`;
  return { text, kind: "success" };
}
