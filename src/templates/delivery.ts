import { DEFAULT_COMFY_PROMPT } from "../engine/comfy-preflight.js";
import type { WorkflowDocument, WorkflowEdge, WorkflowNode } from "../types/graph.js";

function node(id: string, type: string, x: number, y: number, params: Record<string, unknown> = {}): WorkflowNode {
  return { id, type, position: { x: x * 305, y: y * 304 }, params };
}
function wire(source: string, sourcePort: string, target: string, targetPort: string): WorkflowEdge {
  return { id: `${source}-${sourcePort}-${target}-${targetPort}`, source, sourcePort, target, targetPort };
}
const source = () => node("src", "input.media", 0, 1, { filePath: "sample://local-delivery" });

export const PODCAST_CHAPTER_TEMPLATE: WorkflowDocument = {
  id: "podcast-chapter-cut", name: "Podcast chapter cut", nameZh: "播客章节精剪",
  description: "Trim a chapter, master to −14 LUFS and burn timed SRT. Deliver MP4, SRT, a contact sheet and a portable shot list.",
  descriptionZh: "裁切章节，统一到 −14 LUFS 并烧录 SRT。交付成片、字幕、接触表和可移植分镜清单。",
  schemaVersion: "1.0", version: "1", tags: ["local", "ffmpeg", "delivery", "podcast"],
  nodes: [
    source(),
    node("trim", "video.trim", 1, 1, { startSec: 0.2, endSec: 1.8 }),
    node("srt", "input.text", 1, 2, { text: "1\n00:00:00,040 --> 00:00:00,760\nChapter 01\n\n2\n00:00:00,800 --> 00:00:01,560\nBehind the scenes\n" }),
    node("extract", "video.extract_audio", 2, 0, { format: "wav", sampleRate: 48000 }),
    node("level", "audio.normalize_lufs", 3, 0, { targetLufs: -14, truePeakDb: -1.5 }),
    node("burn", "video.burn_subtitles", 2, 1.5, { fontSize: 24, marginBottom: 26, stylePreset: "clean_box" }),
    node("master", "video.mux_audio", 3, 1.5),
    node("save", "output.save_asset", 4, 0, { filename: "chapter.mp4" }),
    node("sheet", "video.contact_sheet", 4, 1),
    node("shots", "ecosystem.shot_manifest", 4, 2, { title: "Podcast chapter", fps: "source", aspectRatio: "16:9" }),
    node("saveShots", "output.save_asset", 5, 2, { filename: "shot-manifest.json" }),
    node("zip", "output.zip_bundle", 5, 1, {
      bundleName: "podcast-chapter.zip", entryNames: "chapter.mp4,chapter.srt,contact-sheet.png,shot-manifest.json",
    }),
  ],
  edges: [
    wire("src", "video", "trim", "video"),
    wire("trim", "video", "extract", "video"), wire("extract", "audio", "level", "audio"),
    wire("trim", "video", "burn", "video"), wire("srt", "text", "burn", "subtitle"),
    wire("burn", "video", "master", "video"), wire("level", "audio", "master", "audio"),
    wire("master", "video", "save", "asset"), wire("master", "video", "sheet", "video"),
    wire("master", "video", "shots", "video"), wire("srt", "text", "shots", "subtitle"),
    wire("shots", "manifest", "saveShots", "asset"),
    wire("master", "video", "zip", "assets"), wire("srt", "text", "zip", "assets"),
    wire("sheet", "image", "zip", "assets"), wire("shots", "manifest", "zip", "manifest"),
  ],
};

export const COMFY_BRIDGE_TEMPLATE: WorkflowDocument = {
  id: "comfyui-workflow-bridge", name: "ComfyUI workflow bridge", nameZh: "ComfyUI 工作流桥接",
  description: "Build a PNG contact sheet and package it with a ComfyUI API graph and checklist. No server needed for the ZIP.",
  descriptionZh: "生成 PNG 接触表，连同 ComfyUI API 工作流和预检清单打包。离线交付不需要启动模型服务。",
  schemaVersion: "1.0", version: "1", tags: ["local", "ffmpeg", "delivery", "comfyui"],
  nodes: [
    source(), node("sheet", "video.contact_sheet", 1, 1, { columns: 3, rows: 2 }),
    node("bridge", "comfyui.validate_and_run", 2, 1, {
      workflow: DEFAULT_COMFY_PROMPT, mode: "offline", endpoint: "http://127.0.0.1:8188",
    }),
  ],
  edges: [wire("src", "video", "sheet", "video"), wire("sheet", "image", "bridge", "reference")],
};

export const SOCIAL_PACK_TEMPLATE: WorkflowDocument = {
  id: "social-multi-aspect-pack", name: "Social multi-aspect pack", nameZh: "多画幅社媒交付包",
  description: "Create vertical and square MP4s in parallel with the same text watermark. Bundle both cuts and frame sheets.",
  descriptionZh: "并行导出带统一水印的 9:16 竖屏和 1:1 方屏视频，连同两张接触表一起打包。",
  schemaVersion: "1.0", version: "1", tags: ["local", "ffmpeg", "delivery", "social"],
  nodes: [
    source(),
    node("brand", "input.text", 1, 1.5, { text: "NODEREEL" }),
    node("portrait", "video.resize_crop", 1, 0, { aspect: "9:16", fitMode: "cover", fullHD: true }),
    node("square", "video.resize_crop", 1, 3, { aspect: "1:1", fitMode: "cover", fullHD: true }),
    node("portraitMark", "video.watermark", 2, 0.5),
    node("squareMark", "video.watermark", 2, 2.5),
    node("portraitSave", "output.save_asset", 3, 0, { filename: "portrait.mp4" }),
    node("portraitSheet", "video.contact_sheet", 3, 1),
    node("squareSheet", "video.contact_sheet", 3, 2),
    node("squareSave", "output.save_asset", 3, 3, { filename: "square.mp4" }),
    node("zip", "output.zip_bundle", 4, 1.5, {
      bundleName: "social-pack.zip", entryNames: "portrait.mp4,square.mp4,portrait-sheet.png,square-sheet.png",
    }),
  ],
  edges: [
    ...["portrait", "square"].flatMap(id => [
      wire("src", "video", id, "video"), wire(id, "video", id + "Mark", "video"),
      wire("brand", "text", id + "Mark", "text"), wire(id + "Mark", "video", id + "Save", "asset"),
      wire(id + "Mark", "video", id + "Sheet", "video"),
    ]),
    wire("portraitMark", "video", "zip", "assets"), wire("squareMark", "video", "zip", "assets"),
    wire("portraitSheet", "image", "zip", "assets"), wire("squareSheet", "image", "zip", "assets"),
  ],
};
