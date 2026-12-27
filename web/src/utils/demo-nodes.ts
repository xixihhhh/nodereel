import { NODE_REGISTRY, type WorkflowDocument } from "../../../src/browser-engine.js";
import type { Locale } from "../i18n.js";

const replacements: Record<string, [string, string]> = {
  "image.edit": ["Connect a finished image from Media Input.", "用素材输入节点接入修好的图片。"],
  "video.generate": ["Connect a video from Media Input to the next step.", "用素材输入节点将已有视频接到下一步。"],
  "tts.synthesize": ["Replace the voice track with audio from Media Input.", "通过素材输入节点接入自己的配音。"],
  "asr.transcribe": ["Paste reviewed SRT in Text Input and connect it to the subtitle port.", "把已核对的 SRT 粘到文本输入节点，接到字幕端口。"],
  "vision.analyze": ["Review the image yourself and disconnect this step.", "人工检查图片后移除这个节点。"],
  "ecosystem.thumblab_audit": ["Review the cover manually, then connect it directly to Save Asset.", "人工选好封面后直接连接导出节点。"],
  "ecosystem.hotclip_score": ["Choose the cut points manually in Video Trim.", "在视频裁剪节点手动填写起止时间。"],
};

export function demoHint(type: string, locale: Locale) {
  return replacements[type]?.[locale === "zh" ? 1 : 0];
}

export function demoNodes(workflow: WorkflowDocument) {
  return workflow.nodes.filter((node) => !node.disabled && NODE_REGISTRY.get(node.type)?.capability === "demo");
}

const stages: Record<string, string> = {
  "Reading media": "读取素材", "Streams checked": "已检查音视频轨", Encoding: "编码",
  "Checking output": "检查成片", "Writing file": "写入文件", "File saved": "文件已保存",
  "Packing files": "打包文件", "Archive saved": "压缩包已保存", "Requesting image": "请求图片", "Checking image": "检查图片",
};

export function progressLabel(message: string, locale: Locale) {
  if (locale === "en") return message;
  return message.split(" · ").map((part) => stages[part] ?? part).join(" · ");
}
