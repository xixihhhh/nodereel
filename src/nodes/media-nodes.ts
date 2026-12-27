/**
 * 17 Local FFmpeg / Media Production Nodes.
 * Executes real local `ffmpeg`/`ffprobe` via `ctx.mediaExecutor` when available & not dry-run,
 * with crisp deterministic metadata + SVG/waveform previews in dry-run or browser mode.
 */

import type { MediaOperationRequest, NodeDefinition, NodeExecutionContext, NodeExecutionOutput } from "../types/graph.js";
import {
  boolParam,
  buildMediaPreviewSvg,
  extractArtifactText,
  extractMediaInfo,
  makeArtifact,
  numParam,
  seededUnitValues,
  strParam,
} from "./helpers.js";

async function maybeRunRealFfmpeg(
  ctx: NodeExecutionContext,
  operation: MediaOperationRequest["operation"]
) {
  if (ctx.dryRun) return null;
  if (!ctx.mediaExecutor || !(await ctx.mediaExecutor.isAvailable())) {
    throw new Error("Install ffmpeg and ffprobe, then run this workflow locally.");
  }
  const result = await ctx.mediaExecutor.execute({
    operation,
    reportProgress: ctx.reportProgress,
    signal: ctx.signal,
    inputs: { ...ctx.inputs, ...ctx.inputLists },
    params: ctx.params,
    cacheKey: ctx.cacheKey,
  });
  if (!result?.executedRealFfmpeg || (operation === "video.probe" ? !result.probe : !result.outputPath)) {
    throw new Error(`No media was produced by ${operation}. Check the local source files.`);
  }
  return result;
}

function aspectFromSize(w: number, h: number): "16:9" | "9:16" | "1:1" | "4:3" {
  if (h > w) return "9:16";
  if (Math.abs(w - h) <= 40) return "1:1";
  if (w / h < 1.5) return "4:3";
  return "16:9";
}

async function finishVideo(ctx: NodeExecutionContext, operation: "video.mux_audio" | "video.watermark") {
  const base = extractMediaInfo(ctx.inputs.video);
  const real = await maybeRunRealFfmpeg(ctx, operation);
  const width = real?.width ?? base.width, height = real?.height ?? base.height;
  const durationSec = real?.durationSec ?? base.durationSec;
  const fps = real?.fps ?? base.fps;
  return {
    outputs: {
      video: makeArtifact({
        type: "video", mimeType: "video/mp4", filePath: real?.outputPath, byteSize: real?.byteSize,
        data: { operation, width, height, durationSec, fps, executedRealFfmpeg: Boolean(real), ...real?.metadata },
        preview: {
          kind: "video", summary: `${width}×${height} · ${durationSec.toFixed(2)} s`, resolution: `${width}×${height}`,
          durationSec, fps, badge: operation === "video.mux_audio" ? "A/V" : "WATERMARK",
        },
      }),
    },
  };
}

export const MEDIA_NODES: NodeDefinition[] = [
  {
    type: "video.mux_audio", version: "1.0.0", category: "video", estimatedCostUsd: 0, usesFfmpeg: true,
    labelEn: "Replace Audio", labelZh: "替换音轨",
    descriptionEn: "Copy the video and mux a new AAC soundtrack to the video duration.",
    descriptionZh: "保留视频画面，将替换音轨按视频长度封装成 AAC。",
    inputs: [
      { id: "video", labelEn: "Video", labelZh: "视频", type: "video", required: true },
      { id: "audio", labelEn: "New audio", labelZh: "新音轨", type: "audio", required: true },
    ],
    outputs: [{ id: "video", labelEn: "Master", labelZh: "成片", type: "video" }],
    params: [],
    execute: ctx => finishVideo(ctx, "video.mux_audio"),
  },
  {
    type: "video.watermark", version: "1.0.0", category: "video", estimatedCostUsd: 0, usesFfmpeg: true,
    labelEn: "Video Watermark", labelZh: "视频水印",
    descriptionEn: "Burn a text watermark into every frame and retain the soundtrack.",
    descriptionZh: "将文字水印烧录到每帧并保留原声。",
    inputs: [
      { id: "video", labelEn: "Video", labelZh: "视频", type: "video", required: true },
      { id: "text", labelEn: "Label", labelZh: "文案", type: "text" },
    ],
    outputs: [{ id: "video", labelEn: "Watermarked video", labelZh: "水印成片", type: "video" }],
    params: [
      { key: "watermarkText", labelEn: "Watermark", labelZh: "水印文案", type: "string", defaultValue: "NODEREEL" },
      { key: "opacity", labelEn: "Opacity", labelZh: "不透明度", type: "number", defaultValue: 0.82, min: 0.1, max: 1, step: 0.05 },
      { key: "corner", labelEn: "Corner", labelZh: "位置", type: "select", defaultValue: "bottom-right",
        options: [
          { value: "bottom-right", labelEn: "Bottom right", labelZh: "右下" },
          { value: "bottom-left", labelEn: "Bottom left", labelZh: "左下" },
          { value: "top-left", labelEn: "Top left", labelZh: "左上" },
          { value: "top-right", labelEn: "Top right", labelZh: "右上" },
        ] },
    ],
    execute: ctx => finishVideo(ctx, "video.watermark"),
  },
  {
    type: "video.contact_sheet", version: "1.0.0", category: "video", estimatedCostUsd: 0, usesFfmpeg: true,
    labelEn: "Contact Sheet", labelZh: "帧接触表",
    descriptionEn: "Sample frames across a video and tile them into a PNG.",
    descriptionZh: "沿视频等距取帧并合成一张 PNG 总览图。",
    inputs: [{ id: "video", labelEn: "Video", labelZh: "视频", type: "video", required: true }],
    outputs: [{ id: "image", labelEn: "Frame sheet", labelZh: "接触表", type: "image" }],
    params: [
      { key: "columns", labelEn: "Columns", labelZh: "列数", type: "number", defaultValue: 3, min: 1, max: 6, step: 1 },
      { key: "rows", labelEn: "Rows", labelZh: "行数", type: "number", defaultValue: 2, min: 1, max: 6, step: 1 },
    ],
    async execute(ctx) {
      const real = await maybeRunRealFfmpeg(ctx, "video.contact_sheet");
      const count = real?.metadata?.frameCount ?? numParam(ctx.params, "columns", 3) * numParam(ctx.params, "rows", 2);
      return { outputs: { image: makeArtifact({
        type: "image", mimeType: "image/png", filePath: real?.outputPath, byteSize: real?.byteSize,
        data: { operation: "video.contact_sheet", executedRealFfmpeg: Boolean(real), ...real?.metadata, width: real?.width, height: real?.height },
        preview: { kind: "image", summary: `${count} frames`, badge: "PNG", resolution: real ? `${real.width}×${real.height}` : undefined },
      }) } };
    },
  },
  // 1. video.trim
  {
    type: "video.trim",
    version: "1.0.0",
    category: "video",
    labelEn: "Video Trim",
    labelZh: "视频裁剪时长",
    descriptionEn: "Frame-accurate trim of a video segment using local FFmpeg.",
    descriptionZh: "使用本地 FFmpeg 精确截取视频片段起止时间。",
    estimatedCostUsd: 0,
    usesFfmpeg: true,
    inputs: [{ id: "video", labelEn: "Video", labelZh: "视频", type: "video", required: true }],
    outputs: [{ id: "video", labelEn: "Trimmed Video", labelZh: "裁剪后视频", type: "video" }],
    params: [
      { key: "startSec", labelEn: "Start (s)", labelZh: "开始秒数", type: "number", defaultValue: 0, min: 0, step: 0.1 },
      { key: "endSec", labelEn: "End (s)", labelZh: "结束秒数", type: "number", defaultValue: 8, min: 0.1, step: 0.1 },
      { key: "reencode", labelEn: "Accurate Re-encode", labelZh: "精确重编码", type: "boolean", defaultValue: true },
    ],
    async execute(ctx): Promise<NodeExecutionOutput> {
      const startSec = Math.max(0, numParam(ctx.params, "startSec", 0));
      const endSec = Math.max(startSec + 0.1, numParam(ctx.params, "endSec", 8));
      const base = extractMediaInfo(ctx.inputs.video);
      const real = await maybeRunRealFfmpeg(ctx, "video.trim");
      const durationSec = real?.durationSec ?? Number(Math.min(base.durationSec, endSec - startSec).toFixed(2));
      const width = real?.width ?? base.width;
      const height = real?.height ?? base.height;
      const fps = real?.fps ?? base.fps;
      const data = {
        operation: "video.trim",
        startSec,
        endSec,
        durationSec,
        width,
        height,
        fps,
        codec: real?.codec ?? "h264",
        executedRealFfmpeg: Boolean(real?.executedRealFfmpeg),
        ffmpegArgs: real?.ffmpegArgs ?? ["-ss", String(startSec), "-to", String(endSec), "-c:v", "libx264"],
      };
      return {
        outputs: {
          video: makeArtifact({
            type: "video",
            mimeType: real?.mimeType ?? "video/mp4",
            data,
            filePath: real?.outputPath,
            byteSize: real?.byteSize ?? Math.round(durationSec * 420_000),
            preview: {
              kind: "video",
              summary: `Trim ${startSec.toFixed(1)}s–${endSec.toFixed(1)}s (${durationSec}s · ${width}×${height})`,
              durationSec,
              resolution: `${width}×${height}`,
              fps,
              badge: real?.executedRealFfmpeg ? "FFMPEG REAL" : "FFMPEG READY",
              svgDataUrl: real ? undefined : buildMediaPreviewSvg({
                title: "VIDEO TRIM",
                subtitle: `${startSec}s -> ${endSec}s · ${width}x${height} @ ${fps}fps`,
                accent: "#FF4D2E",
                badge: `${durationSec}s`,
                seed: ctx.cacheKey,
                aspect: aspectFromSize(width, height),
              }),
            },
          }),
        },
        costUsd: 0,
      };
    },
  },

  // 2. video.concat
  {
    type: "video.concat",
    version: "1.0.0",
    category: "video",
    labelEn: "Video Concat",
    labelZh: "多段视频拼接",
    descriptionEn: "Concatenate multiple clips with optional crossfade transitions via FFmpeg.",
    descriptionZh: "通过 FFmpeg 将多段视频顺序拼接并支持转场时长。",
    estimatedCostUsd: 0,
    usesFfmpeg: true,
    inputs: [
      { id: "clips", labelEn: "Video Clips", labelZh: "视频片段", type: "video", multiple: true, required: true },
      { id: "videoB", labelEn: "Clip B (Optional)", labelZh: "第二段视频(可选)", type: "video" },
    ],
    outputs: [{ id: "video", labelEn: "Merged Video", labelZh: "拼接成片", type: "video" }],
    params: [
      {
        key: "transition",
        labelEn: "Transition",
        labelZh: "转场方式",
        type: "select",
        defaultValue: "cut",
        options: [
          { value: "cut", labelEn: "Hard Cut", labelZh: "硬切" },
          { value: "fade", labelEn: "Crossfade", labelZh: "叠化" },
          { value: "wipeleft", labelEn: "Wipe Left", labelZh: "左划像" },
        ],
      },
      { key: "transitionSec", labelEn: "Transition (s)", labelZh: "转场时长(秒)", type: "number", defaultValue: 0.4, min: 0, max: 3, step: 0.1 },
    ],
    async execute(ctx): Promise<NodeExecutionOutput> {
      const clips = [...(ctx.inputLists.clips ?? []), ...(ctx.inputLists.videoB ?? [])];
      const infos = clips.length > 0 ? clips.map((c) => extractMediaInfo(c)) : [extractMediaInfo(undefined)];
      const transition = strParam(ctx.params, "transition", "cut");
      const transitionSec = Math.max(0, Math.min(3, numParam(ctx.params, "transitionSec", 0.4)));
      const real = await maybeRunRealFfmpeg(ctx, "video.concat");
      const rawDur = infos.reduce((s, i) => s + i.durationSec, 0);
      const overlap = transition === "cut" ? 0 : Math.max(0, infos.length - 1) * transitionSec;
      const durationSec = real?.durationSec ?? Number(Math.max(0.5, rawDur - overlap).toFixed(2));
      const width = real?.width ?? infos[0]!.width;
      const height = real?.height ?? infos[0]!.height;
      const fps = real?.fps ?? infos[0]!.fps;
      return {
        outputs: {
          video: makeArtifact({
            type: "video",
            mimeType: real?.mimeType ?? "video/mp4",
            filePath: real?.outputPath,
            byteSize: real?.byteSize ?? Math.round(durationSec * 450_000),
            data: {
              operation: "video.concat",
              clipCount: infos.length,
              transition,
              transitionSec,
              durationSec,
              width,
              height,
              fps,
              executedRealFfmpeg: Boolean(real?.executedRealFfmpeg),
            },
            preview: {
              kind: "video",
              summary: `Concat ${infos.length} clips (${durationSec}s · ${transition})`,
              durationSec,
              resolution: `${width}×${height}`,
              fps,
              badge: `${infos.length} CLIPS`,
              svgDataUrl: real ? undefined : buildMediaPreviewSvg({
                title: "VIDEO CONCAT",
                subtitle: `${infos.length} clips · ${durationSec}s · ${transition}`,
                accent: "#FF4D2E",
                badge: `${durationSec}s`,
                seed: ctx.cacheKey,
                aspect: aspectFromSize(width, height),
              }),
            },
          }),
        },
        costUsd: 0,
      };
    },
  },

  // 3. video.resize_crop
  {
    type: "video.resize_crop",
    version: "1.1.0",
    category: "video",
    labelEn: "Resize & Reframe",
    labelZh: "分辨率缩放与构图裁切",
    descriptionEn: "Scale and smart-crop video to 9:16 vertical, 16:9 widescreen, or 1:1 square.",
    descriptionZh: "将视频缩放并裁切为 9:16 竖屏、16:9 横屏或 1:1 方屏。",
    estimatedCostUsd: 0,
    usesFfmpeg: true,
    inputs: [{ id: "video", labelEn: "Video", labelZh: "视频", type: "video", required: true }],
    outputs: [{ id: "video", labelEn: "Reframed Video", labelZh: "重构图视频", type: "video" }],
    params: [
      {
        key: "fullHD", labelEn: "1080 px short edge", labelZh: "短边 1080 像素", type: "boolean", defaultValue: false,
      },
      {
        key: "aspect",
        labelEn: "Target Aspect",
        labelZh: "目标画幅",
        type: "select",
        defaultValue: "9:16",
        options: [
          { value: "9:16", labelEn: "9:16 Vertical", labelZh: "9:16 竖屏" },
          { value: "16:9", labelEn: "16:9 Widescreen", labelZh: "16:9 横屏" },
          { value: "1:1", labelEn: "1:1 Square", labelZh: "1:1 方屏" },
          { value: "4:3", labelEn: "4:3 Classic", labelZh: "4:3 经典" },
        ],
      },
      {
        key: "fitMode",
        labelEn: "Fit Mode",
        labelZh: "适配模式",
        type: "select",
        defaultValue: "cover",
        options: [
          { value: "cover", labelEn: "Center Crop (Cover)", labelZh: "居中裁切铺满" },
          { value: "contain", labelEn: "Pad Letterbox (Contain)", labelZh: "留黑边完整保留" },
        ],
      },
    ],
    async execute(ctx): Promise<NodeExecutionOutput> {
      const aspect = strParam(ctx.params, "aspect", "9:16") as "16:9" | "9:16" | "1:1" | "4:3";
      const fitMode = strParam(ctx.params, "fitMode", "cover");
      const dims = boolParam(ctx.params, "fullHD", false)
        ? { "9:16": { w: 1080, h: 1920 }, "1:1": { w: 1080, h: 1080 }, "4:3": { w: 1440, h: 1080 }, "16:9": { w: 1920, h: 1080 } }[aspect]
        : aspect === "9:16"
          ? { w: 360, h: 640 }
          : aspect === "1:1"
            ? { w: 480, h: 480 }
            : aspect === "4:3"
              ? { w: 640, h: 480 }
              : { w: 640, h: 360 };
      const base = extractMediaInfo(ctx.inputs.video);
      const real = await maybeRunRealFfmpeg(ctx, "video.resize_crop");
      const width = real?.width ?? dims.w;
      const height = real?.height ?? dims.h;
      const durationSec = real?.durationSec ?? base.durationSec;
      return {
        outputs: {
          video: makeArtifact({
            type: "video",
            mimeType: real?.mimeType ?? "video/mp4",
            filePath: real?.outputPath,
            byteSize: real?.byteSize ?? Math.round(durationSec * 410_000),
            data: {
              operation: "video.resize_crop",
              aspect,
              fitMode,
              width,
              height,
              durationSec,
              fps: real?.fps ?? base.fps,
              executedRealFfmpeg: Boolean(real?.executedRealFfmpeg),
            },
            preview: {
              kind: "video",
              summary: `Reframe ${aspect} (${width}×${height} · ${fitMode})`,
              durationSec,
              resolution: `${width}×${height}`,
              fps: real?.fps ?? base.fps,
              badge: aspect,
              svgDataUrl: real ? undefined : buildMediaPreviewSvg({
                title: "RESIZE / CROP",
                subtitle: `${width}x${height} · ${fitMode} · ${durationSec}s`,
                accent: "#FF4D2E",
                badge: aspect,
                seed: ctx.cacheKey,
                aspect,
              }),
            },
          }),
        },
        costUsd: 0,
      };
    },
  },

  // 4. video.speed
  {
    type: "video.speed",
    version: "1.0.0",
    category: "video",
    labelEn: "Video Speed",
    labelZh: "视频变速",
    descriptionEn: "Retime video & pitch-preserved audio with setpts/atempo filters.",
    descriptionZh: "通过 setpts 与 atempo 滤镜对视频及音轨同步变速。",
    estimatedCostUsd: 0,
    usesFfmpeg: true,
    inputs: [{ id: "video", labelEn: "Video", labelZh: "视频", type: "video", required: true }],
    outputs: [{ id: "video", labelEn: "Retimed Video", labelZh: "变速视频", type: "video" }],
    params: [
      { key: "factor", labelEn: "Speed Factor", labelZh: "倍率", type: "number", defaultValue: 1.25, min: 0.25, max: 4, step: 0.05 },
      { key: "preservePitch", labelEn: "Preserve Audio Pitch", labelZh: "保持音频音高", type: "boolean", defaultValue: true },
    ],
    async execute(ctx): Promise<NodeExecutionOutput> {
      const factor = Math.max(0.25, Math.min(4, numParam(ctx.params, "factor", 1.25)));
      const preservePitch = boolParam(ctx.params, "preservePitch", true);
      const base = extractMediaInfo(ctx.inputs.video);
      const real = await maybeRunRealFfmpeg(ctx, "video.speed");
      const durationSec = real?.durationSec ?? Number((base.durationSec / factor).toFixed(2));
      return {
        outputs: {
          video: makeArtifact({
            type: "video",
            mimeType: real?.mimeType ?? "video/mp4",
            filePath: real?.outputPath,
            byteSize: real?.byteSize ?? Math.round(durationSec * 400_000),
            data: {
              operation: "video.speed",
              factor,
              preservePitch,
              durationSec,
              width: real?.width ?? base.width,
              height: real?.height ?? base.height,
              fps: real?.fps ?? base.fps,
              executedRealFfmpeg: Boolean(real?.executedRealFfmpeg),
            },
            preview: {
              kind: "video",
              summary: `Speed ${factor}× (${base.durationSec}s → ${durationSec}s)`,
              durationSec,
              resolution: `${real?.width ?? base.width}×${real?.height ?? base.height}`,
              fps: real?.fps ?? base.fps,
              badge: `${factor}×`,
              svgDataUrl: real ? undefined : buildMediaPreviewSvg({
                title: "VIDEO SPEED",
                subtitle: `${factor}x · ${durationSec}s · pitch=${preservePitch ? "lock" : "raw"}`,
                accent: "#FF4D2E",
                badge: `${factor}×`,
                seed: ctx.cacheKey,
                aspect: aspectFromSize(base.width, base.height),
              }),
            },
          }),
        },
        costUsd: 0,
      };
    },
  },

  // 5. video.burn_subtitles
  {
    type: "video.burn_subtitles",
    version: "1.0.0",
    category: "video",
    labelEn: "Burn Subtitles",
    labelZh: "烧录硬字幕",
    descriptionEn: "Hardcode styled SRT/ASS captions onto video frames via FFmpeg subtitles filter.",
    descriptionZh: "通过 FFmpeg 将 SRT/ASS 字幕样式化烧录到视频画面中。",
    estimatedCostUsd: 0,
    usesFfmpeg: true,
    inputs: [
      { id: "video", labelEn: "Video", labelZh: "视频", type: "video", required: true },
      { id: "subtitle", labelEn: "Subtitles (SRT/ASS)", labelZh: "字幕", type: "subtitle", required: true },
    ],
    outputs: [{ id: "video", labelEn: "Captioned Video", labelZh: "含字幕视频", type: "video" }],
    params: [
      { key: "fontSize", labelEn: "Font Size", labelZh: "字号", type: "number", defaultValue: 44, min: 14, max: 96, step: 2 },
      { key: "marginBottom", labelEn: "Bottom Margin (px)", labelZh: "底边距", type: "number", defaultValue: 96, min: 16, max: 400, step: 4 },
      {
        key: "stylePreset",
        labelEn: "Caption Style",
        labelZh: "字幕预设",
        type: "select",
        defaultValue: "cinema_gold",
        options: [
          { value: "cinema_gold", labelEn: "Cinema Gold Outline", labelZh: "电影金边" },
          { value: "reels_bold", labelEn: "Reels High-Contrast", labelZh: "竖屏爆款粗体" },
          { value: "clean_box", labelEn: "Translucent Box", labelZh: "半透明底框" },
        ],
      },
    ],
    async execute(ctx): Promise<NodeExecutionOutput> {
      const fontSize = numParam(ctx.params, "fontSize", 44);
      const marginBottom = numParam(ctx.params, "marginBottom", 96);
      const stylePreset = strParam(ctx.params, "stylePreset", "cinema_gold");
      const subText = extractArtifactText(ctx.inputs.subtitle);
      const base = extractMediaInfo(ctx.inputs.video);
      const real = await maybeRunRealFfmpeg(ctx, "video.burn_subtitles");
      const cueCount = Number(real?.metadata?.cueCount ?? Math.max(1, (subText.match(/-->/g) ?? []).length));
      return {
        outputs: {
          video: makeArtifact({
            type: "video",
            mimeType: real?.mimeType ?? "video/mp4",
            filePath: real?.outputPath,
            byteSize: real?.byteSize ?? Math.round(base.durationSec * 460_000),
            data: {
              operation: "video.burn_subtitles",
              fontSize,
              marginBottom,
              stylePreset,
              cueCount,
              durationSec: real?.durationSec ?? base.durationSec,
              width: real?.width ?? base.width,
              height: real?.height ?? base.height,
              fps: real?.fps ?? base.fps,
              executedRealFfmpeg: Boolean(real?.executedRealFfmpeg),
            },
            preview: {
              kind: "video",
              summary: `Burned ${cueCount} cues (${stylePreset} · ${fontSize}px)`,
              durationSec: real?.durationSec ?? base.durationSec,
              resolution: `${real?.width ?? base.width}×${real?.height ?? base.height}`,
              fps: real?.fps ?? base.fps,
              badge: `${cueCount} CUES`,
              svgDataUrl: real ? undefined : buildMediaPreviewSvg({
                title: "BURN SUBTITLES",
                subtitle: `${cueCount} cues · ${stylePreset} · ${fontSize}px`,
                accent: "#EAB308",
                badge: "SUB BURN",
                seed: ctx.cacheKey,
                aspect: aspectFromSize(base.width, base.height),
              }),
            },
          }),
        },
        costUsd: 0,
      };
    },
  },

  // 6. video.overlay_pip
  {
    type: "video.overlay_pip",
    version: "1.0.0",
    category: "video",
    labelEn: "Overlay / PiP",
    labelZh: "画中画叠加",
    descriptionEn: "Composite an image or secondary video as picture-in-picture overlay.",
    descriptionZh: "将图片或副视频以画中画形式叠加到主画面指定位置。",
    estimatedCostUsd: 0,
    usesFfmpeg: true,
    inputs: [
      { id: "base", labelEn: "Base Video", labelZh: "主视频", type: "video", required: true },
      { id: "overlay", labelEn: "Overlay Asset", labelZh: "叠加素材", type: "any", required: true },
    ],
    outputs: [{ id: "video", labelEn: "Composited Video", labelZh: "合成视频", type: "video" }],
    params: [
      {
        key: "position",
        labelEn: "Position",
        labelZh: "位置",
        type: "select",
        defaultValue: "bottom-right",
        options: [
          { value: "top-left", labelEn: "Top Left", labelZh: "左上" },
          { value: "top-right", labelEn: "Top Right", labelZh: "右上" },
          { value: "bottom-left", labelEn: "Bottom Left", labelZh: "左下" },
          { value: "bottom-right", labelEn: "Bottom Right", labelZh: "右下" },
          { value: "center", labelEn: "Center", labelZh: "居中" },
        ],
      },
      { key: "scaleRatio", labelEn: "Scale Ratio", labelZh: "缩放比例", type: "number", defaultValue: 0.28, min: 0.05, max: 1, step: 0.05 },
      { key: "opacity", labelEn: "Opacity", labelZh: "透明度", type: "number", defaultValue: 1, min: 0.1, max: 1, step: 0.05 },
    ],
    async execute(ctx): Promise<NodeExecutionOutput> {
      const position = strParam(ctx.params, "position", "bottom-right");
      const scaleRatio = numParam(ctx.params, "scaleRatio", 0.28);
      const opacity = numParam(ctx.params, "opacity", 1);
      const base = extractMediaInfo(ctx.inputs.base);
      const real = await maybeRunRealFfmpeg(ctx, "video.overlay_pip");
      return {
        outputs: {
          video: makeArtifact({
            type: "video",
            mimeType: real?.mimeType ?? "video/mp4",
            filePath: real?.outputPath,
            byteSize: real?.byteSize ?? Math.round(base.durationSec * 480_000),
            data: {
              operation: "video.overlay_pip",
              position,
              scaleRatio,
              opacity,
              durationSec: real?.durationSec ?? base.durationSec,
              width: real?.width ?? base.width,
              height: real?.height ?? base.height,
              fps: real?.fps ?? base.fps,
              executedRealFfmpeg: Boolean(real?.executedRealFfmpeg),
            },
            preview: {
              kind: "video",
              summary: `PiP overlay (${position} · ${Math.round(scaleRatio * 100)}%)`,
              durationSec: real?.durationSec ?? base.durationSec,
              resolution: `${real?.width ?? base.width}×${real?.height ?? base.height}`,
              badge: "PiP",
              svgDataUrl: real ? undefined : buildMediaPreviewSvg({
                title: "OVERLAY PiP",
                subtitle: `${position} · scale ${Math.round(scaleRatio * 100)}%`,
                accent: "#FF4D2E",
                badge: "PiP",
                seed: ctx.cacheKey,
                aspect: aspectFromSize(base.width, base.height),
              }),
            },
          }),
        },
        costUsd: 0,
      };
    },
  },

  // 7. video.chroma_key
  {
    type: "video.chroma_key",
    version: "1.0.0",
    category: "video",
    labelEn: "Chroma Key",
    labelZh: "绿幕抠像合成",
    descriptionEn: "Key out green/blue screen background and composite onto target plate.",
    descriptionZh: "去除绿幕/蓝幕背景并与目标底图或视频合成。",
    estimatedCostUsd: 0,
    usesFfmpeg: true,
    inputs: [
      { id: "foreground", labelEn: "Foreground", labelZh: "前景视频", type: "video", required: true },
      { id: "background", labelEn: "Background", labelZh: "背景底图", type: "any" },
    ],
    outputs: [{ id: "video", labelEn: "Keyed Video", labelZh: "抠像合成视频", type: "video" }],
    params: [
      { key: "keyColor", labelEn: "Key Color (Hex)", labelZh: "抠像色值", type: "string", defaultValue: "0x00FF00" },
      { key: "similarity", labelEn: "Similarity", labelZh: "容差", type: "number", defaultValue: 0.28, min: 0.01, max: 1, step: 0.02 },
      { key: "blend", labelEn: "Edge Blend", labelZh: "边缘羽化", type: "number", defaultValue: 0.08, min: 0, max: 1, step: 0.02 },
    ],
    async execute(ctx): Promise<NodeExecutionOutput> {
      const keyColor = strParam(ctx.params, "keyColor", "0x00FF00");
      const similarity = numParam(ctx.params, "similarity", 0.28);
      const blend = numParam(ctx.params, "blend", 0.08);
      const fg = extractMediaInfo(ctx.inputs.foreground);
      const real = await maybeRunRealFfmpeg(ctx, "video.chroma_key");
      return {
        outputs: {
          video: makeArtifact({
            type: "video",
            mimeType: real?.mimeType ?? "video/mp4",
            filePath: real?.outputPath,
            byteSize: real?.byteSize ?? Math.round(fg.durationSec * 460_000),
            data: {
              operation: "video.chroma_key",
              keyColor,
              similarity,
              blend,
              durationSec: real?.durationSec ?? fg.durationSec,
              width: real?.width ?? fg.width,
              height: real?.height ?? fg.height,
              executedRealFfmpeg: Boolean(real?.executedRealFfmpeg),
            },
            preview: {
              kind: "video",
              summary: `Chroma key ${keyColor} (sim=${similarity}, blend=${blend})`,
              durationSec: real?.durationSec ?? fg.durationSec,
              resolution: `${real?.width ?? fg.width}×${real?.height ?? fg.height}`,
              badge: "CHROMA",
              svgDataUrl: real ? undefined : buildMediaPreviewSvg({
                title: "CHROMA KEY",
                subtitle: `key=${keyColor} · sim=${similarity} · blend=${blend}`,
                accent: "#10B981",
                badge: "KEYED",
                seed: ctx.cacheKey,
                aspect: aspectFromSize(fg.width, fg.height),
              }),
            },
          }),
        },
        costUsd: 0,
      };
    },
  },

  // 8. video.extract_audio
  {
    type: "video.extract_audio",
    version: "1.0.0",
    category: "video",
    labelEn: "Extract Audio",
    labelZh: "提取音轨",
    descriptionEn: "Demux clean WAV/MP3/AAC audio track from a video file using FFmpeg.",
    descriptionZh: "从视频素材无损或转码分离出独立 WAV/MP3/AAC 音轨。",
    estimatedCostUsd: 0,
    usesFfmpeg: true,
    inputs: [{ id: "video", labelEn: "Video", labelZh: "视频", type: "video", required: true }],
    outputs: [{ id: "audio", labelEn: "Audio Track", labelZh: "提取音轨", type: "audio" }],
    params: [
      {
        key: "format",
        labelEn: "Format",
        labelZh: "输出格式",
        type: "select",
        defaultValue: "wav",
        options: [
          { value: "wav", labelEn: "WAV (PCM 16-bit)", labelZh: "WAV 无损" },
          { value: "mp3", labelEn: "MP3 (192kbps)", labelZh: "MP3 压缩" },
          { value: "aac", labelEn: "AAC (M4A)", labelZh: "AAC (M4A)" },
        ],
      },
      { key: "sampleRate", labelEn: "Sample Rate (Hz)", labelZh: "采样率", type: "number", defaultValue: 48000, min: 16000, max: 96000, step: 8000 },
    ],
    async execute(ctx): Promise<NodeExecutionOutput> {
      const format = strParam(ctx.params, "format", "wav");
      const sampleRate = numParam(ctx.params, "sampleRate", 48000);
      const base = extractMediaInfo(ctx.inputs.video);
      const real = await maybeRunRealFfmpeg(ctx, "video.extract_audio");
      const durationSec = real?.durationSec ?? base.durationSec;
      const mimeType = format === "mp3" ? "audio/mpeg" : format === "aac" ? "audio/mp4" : "audio/wav";
      return {
        outputs: {
          audio: makeArtifact({
            type: "audio",
            mimeType: real?.mimeType ?? mimeType,
            filePath: real?.outputPath,
            byteSize: real?.byteSize ?? Math.round(durationSec * (format === "wav" ? 192_000 : 24_000)),
            data: {
              operation: "video.extract_audio",
              format,
              sampleRate,
              channels: real?.metadata?.channels ?? 2,
              durationSec,
              lufs: real ? undefined : -18.4,
              executedRealFfmpeg: Boolean(real?.executedRealFfmpeg),
            },
            preview: {
              kind: "audio",
              summary: `Audio ${format.toUpperCase()} · ${sampleRate / 1000}kHz · ${durationSec}s`,
              durationSec,
              lufs: real ? undefined : -18.4,
              badge: format.toUpperCase(),
              waveform: real ? undefined : seededUnitValues(`${ctx.cacheKey}:extract`, 24),
            },
          }),
        },
        costUsd: 0,
      };
    },
  },

  // 9. video.probe
  {
    type: "video.probe",
    version: "1.0.0",
    category: "video",
    labelEn: "Media Probe",
    labelZh: "媒体元数据探测",
    descriptionEn: "Inspect codec, duration, frame rate, resolution, and audio streams via ffprobe.",
    descriptionZh: "通过 ffprobe 探测视频分辨率、帧率、码率、编码与音轨参数。",
    estimatedCostUsd: 0,
    usesFfmpeg: true,
    inputs: [{ id: "media", labelEn: "Media", labelZh: "媒体文件", type: "any", required: true }],
    outputs: [{ id: "info", labelEn: "Probe JSON", labelZh: "探测结果 JSON", type: "json" }],
    params: [
      { key: "includeStreams", labelEn: "Include Stream Details", labelZh: "包含流详情", type: "boolean", defaultValue: true },
    ],
    async execute(ctx): Promise<NodeExecutionOutput> {
      const base = extractMediaInfo(ctx.inputs.media);
      const real = await maybeRunRealFfmpeg(ctx, "video.probe");
      const probeData = real?.probe ?? {
        width: real?.width ?? base.width,
        height: real?.height ?? base.height,
        durationSec: real?.durationSec ?? base.durationSec,
        fps: real?.fps ?? base.fps,
        videoCodec: real?.codec ?? "h264",
        audioCodec: "aac",
        sampleRate: 48000,
        bitrateKbps: 4200,
        executedRealFfmpeg: Boolean(real?.executedRealFfmpeg),
      };
      return {
        outputs: {
          info: makeArtifact({
            type: "json",
            mimeType: "application/json",
            data: probeData,
            text: JSON.stringify(probeData, null, 2),
            preview: {
              kind: "json",
              summary: `Probe ${String((probeData as Record<string, unknown>).width ?? base.width)}×${String((probeData as Record<string, unknown>).height ?? base.height)} @ ${String((probeData as Record<string, unknown>).fps ?? base.fps)}fps`,
              resolution: `${String((probeData as Record<string, unknown>).width ?? base.width)}×${String((probeData as Record<string, unknown>).height ?? base.height)}`,
              durationSec: Number((probeData as Record<string, unknown>).durationSec ?? base.durationSec),
              fps: Number((probeData as Record<string, unknown>).fps ?? base.fps),
              badge: real?.executedRealFfmpeg ? "FFPROBE" : "PROBE",
            },
          }),
        },
        costUsd: 0,
      };
    },
  },

  // 10. audio.normalize_lufs
  {
    type: "audio.normalize_lufs",
    version: "1.0.0",
    category: "audio_image",
    labelEn: "Normalize LUFS",
    labelZh: "LUFS 响度标准化",
    descriptionEn: "Broadcast EBU R128 loudness normalization (-14 LUFS streaming / -16 podcast).",
    descriptionZh: "按 EBU R128 标准对齐目标响度（短视频 -14 LUFS / 播客 -16 LUFS）。",
    estimatedCostUsd: 0,
    usesFfmpeg: true,
    inputs: [{ id: "audio", labelEn: "Audio", labelZh: "音频", type: "audio", required: true }],
    outputs: [{ id: "audio", labelEn: "Normalized Audio", labelZh: "标准化音频", type: "audio" }],
    params: [
      { key: "targetLufs", labelEn: "Target LUFS", labelZh: "目标响度 (LUFS)", type: "number", defaultValue: -14, min: -28, max: -6, step: 0.5 },
      { key: "truePeakDb", labelEn: "True Peak (dBTP)", labelZh: "真峰值上限", type: "number", defaultValue: -1.5, min: -6, max: -0.1, step: 0.1 },
    ],
    async execute(ctx): Promise<NodeExecutionOutput> {
      const targetLufs = numParam(ctx.params, "targetLufs", -14);
      const truePeakDb = numParam(ctx.params, "truePeakDb", -1.5);
      const base = extractMediaInfo(ctx.inputs.audio);
      const real = await maybeRunRealFfmpeg(ctx, "audio.normalize_lufs");
      const durationSec = real?.durationSec ?? base.durationSec;
      return {
        outputs: {
          audio: makeArtifact({
            type: "audio",
            mimeType: real?.mimeType ?? "audio/wav",
            filePath: real?.outputPath,
            byteSize: real?.byteSize ?? Math.round(durationSec * 192_000),
            data: {
              operation: "audio.normalize_lufs",
              inputLufs: real ? undefined : base.lufs,
              lufs: real?.lufs ?? targetLufs,
              truePeakDb,
              durationSec,
              executedRealFfmpeg: Boolean(real?.executedRealFfmpeg),
            },
            preview: {
              kind: "audio",
              summary: `Loudnorm ${targetLufs} LUFS · TP ${truePeakDb} dB · ${durationSec}s`,
              durationSec,
              lufs: real?.lufs ?? targetLufs,
              badge: `${targetLufs} LUFS`,
              waveform: real ? undefined : seededUnitValues(`${ctx.cacheKey}:lufs`, 24),
            },
          }),
        },
        costUsd: 0,
      };
    },
  },

  // 11. audio.mix_duck
  {
    type: "audio.mix_duck",
    version: "1.0.0",
    category: "audio_image",
    labelEn: "Audio Mix & Duck",
    labelZh: "人声避让混音",
    descriptionEn: "Sidechain-compress background music whenever voiceover speech is active.",
    descriptionZh: "以人声为侧链触发自动压低背景音乐，输出广播级混音。",
    estimatedCostUsd: 0,
    usesFfmpeg: true,
    inputs: [
      { id: "voice", labelEn: "Voice Track", labelZh: "主声轨/人声", type: "audio", required: true },
      { id: "music", labelEn: "BGM Track", labelZh: "背景音乐", type: "audio", required: true },
    ],
    outputs: [{ id: "audio", labelEn: "Mixed Audio", labelZh: "混音结果", type: "audio" }],
    params: [
      { key: "duckDb", labelEn: "Duck Reduction (dB)", labelZh: "避让压低 (dB)", type: "number", defaultValue: -12, min: -30, max: -2, step: 1 },
      { key: "musicGainDb", labelEn: "BGM Base Gain (dB)", labelZh: "音乐底噪增益", type: "number", defaultValue: -8, min: -24, max: 6, step: 1 },
    ],
    async execute(ctx): Promise<NodeExecutionOutput> {
      const duckDb = numParam(ctx.params, "duckDb", -12);
      const musicGainDb = numParam(ctx.params, "musicGainDb", -8);
      const voice = extractMediaInfo(ctx.inputs.voice);
      const real = await maybeRunRealFfmpeg(ctx, "audio.mix_duck");
      const durationSec = real?.durationSec ?? voice.durationSec;
      return {
        outputs: {
          audio: makeArtifact({
            type: "audio",
            mimeType: real?.mimeType ?? "audio/wav",
            filePath: real?.outputPath,
            byteSize: real?.byteSize ?? Math.round(durationSec * 192_000),
            data: {
              operation: "audio.mix_duck",
              duckDb,
              musicGainDb,
              durationSec,
              lufs: real ? undefined : -14.2,
              executedRealFfmpeg: Boolean(real?.executedRealFfmpeg),
            },
            preview: {
              kind: "audio",
              summary: `Sidechain duck ${duckDb}dB · BGM ${musicGainDb}dB · ${durationSec}s`,
              durationSec,
              lufs: real ? undefined : -14.2,
              badge: `DUCK ${duckDb}dB`,
              waveform: real ? undefined : seededUnitValues(`${ctx.cacheKey}:duck`, 24),
            },
          }),
        },
        costUsd: 0,
      };
    },
  },

  // 12. audio.silence_cut
  {
    type: "audio.silence_cut",
    version: "1.0.0",
    category: "audio_image",
    labelEn: "Silence Cut",
    labelZh: "自动气口/静音切除",
    descriptionEn: "Detect and trim dead air pauses below dB threshold via FFmpeg silenceremove.",
    descriptionZh: "基于阈值自动剔除口播/播客中的长停顿与气口静音。",
    estimatedCostUsd: 0,
    usesFfmpeg: true,
    inputs: [{ id: "audio", labelEn: "Audio", labelZh: "音频", type: "audio", required: true }],
    outputs: [
      { id: "audio", labelEn: "Tightened Audio", labelZh: "紧致音轨", type: "audio" },
      { id: "segments", labelEn: "Active Segments", labelZh: "有效片段表", type: "json" },
    ],
    params: [
      { key: "thresholdDb", labelEn: "Silence Threshold (dB)", labelZh: "静音阈值 (dB)", type: "number", defaultValue: -36, min: -60, max: -15, step: 1 },
      { key: "minSilenceSec", labelEn: "Min Silence (s)", labelZh: "最短静音时长", type: "number", defaultValue: 0.45, min: 0.1, max: 3, step: 0.05 },
    ],
    async execute(ctx): Promise<NodeExecutionOutput> {
      const thresholdDb = numParam(ctx.params, "thresholdDb", -36);
      const minSilenceSec = numParam(ctx.params, "minSilenceSec", 0.45);
      const base = extractMediaInfo(ctx.inputs.audio);
      const real = await maybeRunRealFfmpeg(ctx, "audio.silence_cut");
      const trimmedSec = real?.durationSec ?? Number((base.durationSec * 0.82).toFixed(2));
      const originalSec = Number(real?.metadata?.originalSec ?? base.durationSec);
      const savedSec = Number(Math.max(0, originalSec - trimmedSec).toFixed(2));
      const segments = Array.isArray(real?.metadata?.segments) ? real.metadata.segments : [
        { startSec: 0, endSec: Number((trimmedSec * 0.38).toFixed(2)), label: "Hook" },
        { startSec: Number((trimmedSec * 0.38).toFixed(2)), endSec: Number((trimmedSec * 0.74).toFixed(2)), label: "Core Point" },
        { startSec: Number((trimmedSec * 0.74).toFixed(2)), endSec: trimmedSec, label: "CTA" },
      ];
      return {
        outputs: {
          audio: makeArtifact({
            type: "audio",
            mimeType: real?.mimeType ?? "audio/wav",
            filePath: real?.outputPath,
            byteSize: real?.byteSize ?? Math.round(trimmedSec * 192_000),
            data: {
              operation: "audio.silence_cut",
              thresholdDb,
              minSilenceSec,
              originalSec,
              durationSec: trimmedSec,
              removedSec: savedSec,
              executedRealFfmpeg: Boolean(real?.executedRealFfmpeg),
            },
            preview: {
              kind: "audio",
              summary: `Cut -${savedSec}s dead air (${trimmedSec}s left @ ${thresholdDb}dB)`,
              durationSec: trimmedSec,
              lufs: real ? undefined : base.lufs,
              badge: `-${savedSec}s`,
              waveform: real ? undefined : seededUnitValues(`${ctx.cacheKey}:sil`, 24),
            },
          }),
          segments: makeArtifact({
            type: "json",
            mimeType: "application/json",
            data: { thresholdDb, removedSec: savedSec, segments },
            preview: {
              kind: "json",
              summary: `${segments.length} speech segments (-${savedSec}s silence)`,
              badge: `${segments.length} SEGS`,
            },
          }),
        },
        costUsd: 0,
      };
    },
  },

  // 13. image.compose_grid
  {
    type: "image.compose_grid",
    version: "1.0.0",
    category: "audio_image",
    labelEn: "Storyboard Grid",
    labelZh: "多图宫格拼图",
    descriptionEn: "Compose 2×2 or 3×3 contact-sheet storyboard / A/B cover grids.",
    descriptionZh: "将多张生成图或分镜图排版为 2×2 或 3×3 对比宫格。",
    estimatedCostUsd: 0,
    usesFfmpeg: true,
    inputs: [
      { id: "images", labelEn: "Images", labelZh: "图像列表", type: "image", multiple: true, required: true },
    ],
    outputs: [{ id: "image", labelEn: "Grid Image", labelZh: "宫格成图", type: "image" }],
    params: [
      { key: "columns", labelEn: "Columns", labelZh: "列数", type: "number", defaultValue: 2, min: 1, max: 4, step: 1 },
      { key: "gapPx", labelEn: "Gap (px)", labelZh: "间距", type: "number", defaultValue: 12, min: 0, max: 64, step: 2 },
      { key: "cellWidth", labelEn: "Cell Width", labelZh: "单格宽度", type: "number", defaultValue: 640, min: 128, max: 1920, step: 32 },
    ],
    async execute(ctx): Promise<NodeExecutionOutput> {
      const columns = Math.max(1, Math.min(ctx.dryRun ? 4 : ctx.inputLists.images?.length ?? 1, 4, Math.round(numParam(ctx.params, "columns", 2))));
      const gapPx = numParam(ctx.params, "gapPx", 12);
      const cellWidth = numParam(ctx.params, "cellWidth", 640);
      const imgs = ctx.inputLists.images ?? [];
      const count = ctx.dryRun ? Math.max(4, imgs.length) : imgs.length;
      const rows = Math.ceil(count / columns);
      const real = await maybeRunRealFfmpeg(ctx, "image.compose_grid");
      const width = real?.width ?? columns * cellWidth + (columns - 1) * gapPx;
      const height = real?.height ?? rows * Math.round(cellWidth * 0.5625) + (rows - 1) * gapPx;
      const svgDataUrl = real ? undefined : buildMediaPreviewSvg({
        title: `GRID ${columns}×${rows}`,
        subtitle: `${count} frames · ${width}x${height} · gap ${gapPx}px`,
        accent: "#3B82F6",
        badge: `${columns}×${rows}`,
        seed: ctx.cacheKey,
        aspect: "16:9",
        gridCells: count,
      });
      return {
        outputs: {
          image: makeArtifact({
            type: "image",
            mimeType: real?.mimeType ?? "image/png",
            filePath: real?.outputPath,
            byteSize: real?.byteSize ?? 185_000,
            data: {
              operation: "image.compose_grid",
              columns,
              rows,
              count,
              width,
              height,
              svgDataUrl,
              executedRealFfmpeg: Boolean(real?.executedRealFfmpeg),
            },
            preview: {
              kind: "image",
              summary: `Grid ${columns}×${rows} (${count} tiles · ${width}×${height})`,
              resolution: `${width}×${height}`,
              badge: `${columns}×${rows} GRID`,
              svgDataUrl,
            },
          }),
        },
        costUsd: 0,
      };
    },
  },

  // 14. image.watermark
  {
    type: "image.watermark",
    version: "1.0.0",
    category: "audio_image",
    labelEn: "Image Watermark",
    labelZh: "图像品牌水印",
    descriptionEn: "Stamp crisp brand text or logo badge onto covers and thumbnails.",
    descriptionZh: "在封面或宣传图安全区内叠加品牌文字/角标水印。",
    estimatedCostUsd: 0,
    usesFfmpeg: true,
    inputs: [
      { id: "image", labelEn: "Image", labelZh: "原图", type: "image", required: true },
      { id: "text", labelEn: "Label Override", labelZh: "动态文案(可选)", type: "text" },
    ],
    outputs: [{ id: "image", labelEn: "Watermarked Image", labelZh: "水印成图", type: "image" }],
    params: [
      { key: "watermarkText", labelEn: "Watermark Text", labelZh: "水印文案", type: "string", defaultValue: "NODEREEL STUDIO" },
      {
        key: "corner",
        labelEn: "Corner",
        labelZh: "位置",
        type: "select",
        defaultValue: "bottom-right",
        options: [
          { value: "top-left", labelEn: "Top Left", labelZh: "左上" },
          { value: "top-right", labelEn: "Top Right", labelZh: "右上" },
          { value: "bottom-left", labelEn: "Bottom Left", labelZh: "左下" },
          { value: "bottom-right", labelEn: "Bottom Right", labelZh: "右下" },
        ],
      },
      { key: "opacity", labelEn: "Opacity", labelZh: "不透明度", type: "number", defaultValue: 0.72, min: 0.1, max: 1, step: 0.05 },
    ],
    async execute(ctx): Promise<NodeExecutionOutput> {
      const label = extractArtifactText(ctx.inputs.text).trim() || strParam(ctx.params, "watermarkText", "NODEREEL STUDIO");
      const corner = strParam(ctx.params, "corner", "bottom-right");
      const opacity = numParam(ctx.params, "opacity", 0.72);
      const base = extractMediaInfo(ctx.inputs.image);
      const real = await maybeRunRealFfmpeg(ctx, "image.watermark");
      const width = real?.width ?? base.width;
      const height = real?.height ?? base.height;
      const svgDataUrl = real ? undefined : buildMediaPreviewSvg({
        title: label,
        subtitle: `Watermark @ ${corner} · opacity ${Math.round(opacity * 100)}%`,
        accent: "#3B82F6",
        badge: "STAMPED",
        seed: `${ctx.cacheKey}:${label}`,
        aspect: aspectFromSize(width, height),
      });
      return {
        outputs: {
          image: makeArtifact({
            type: "image",
            mimeType: real?.mimeType ?? "image/png",
            filePath: real?.outputPath,
            byteSize: real?.byteSize ?? 142_000,
            data: {
              operation: "image.watermark",
              watermarkText: label,
              corner,
              opacity,
              width,
              height,
              svgDataUrl,
              executedRealFfmpeg: Boolean(real?.executedRealFfmpeg),
            },
            preview: {
              kind: "image",
              summary: `Watermark "${label}" (${corner})`,
              resolution: `${width}×${height}`,
              badge: "WATERMARK",
              svgDataUrl,
            },
          }),
        },
        costUsd: 0,
      };
    },
  },
];
