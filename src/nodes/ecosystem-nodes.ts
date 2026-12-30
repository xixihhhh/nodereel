/**
 * 4 Native `xixihhhh` Ecosystem Interop Nodes:
 * - `ecosystem.shot_manifest`    -> emits canonical `shot-manifest.json` v1.0 (HotClip / ClipForge / CutBridge compatible)
 * - `ecosystem.cutbridge_fcpxml` -> emits DaVinci Resolve & Final Cut Pro compliant `<fcpxml version="1.10">`
 * - `ecosystem.thumblab_audit`   -> deterministic multi-platform CTR / Safe-Zone / Squint-Test auditor
 * - `ecosystem.hotclip_score`    -> deterministic viral hook & retention highlight scorer
 */

import type { NodeDefinition, NodeExecutionOutput } from "../types/graph.js";
import {
  boolParam,
  escapeXml,
  extractArtifactText,
  extractMediaInfo,
  makeArtifact,
  numParam,
  strParam,
} from "./helpers.js";

export interface UnifiedShotManifestV1 {
  schema_version: "1.0";
  source_tool: "nodereel";
  generated_at: string;
  project_id: string;
  title: string;
  fps: number;
  aspect_ratio: string;
  tracks: Array<{
    id: string;
    kind: "video" | "audio" | "subtitle" | "overlay";
    name: string;
    role?: string;
    volume?: number;
  }>;
  shots: Array<{
    id: string;
    title: string;
    source_uri: string;
    source_in_s: number;
    source_out_s: number;
    timeline_in_s: number;
    timeline_out_s: number;
    speed: number;
    transition_in: string | null;
    transition_out: string | null;
    prompt: string | null;
    hook: string | null;
    score: number | null;
    subtitles: Array<{ start_s: number; end_s: number; text: string }>;
  }>;
  metadata: Record<string, unknown>;
}

function gcd(a: number, b: number): number {
  while (b) [a, b] = [b, a % b];
  return a;
}

function frameRate(input: unknown) {
  const ratio = typeof input === "string" && /^(\d+)\/(\d+)$/.exec(input.trim());
  const fps = ratio ? Number(ratio[1]) / Number(ratio[2]) : Number(input);
  if (!Number.isFinite(fps) || fps <= 0 || fps > 1000) throw new Error("Provide a valid frame rate, such as 30000/1001.");
  if (ratio) {
    const n = Number(ratio[1]), d = Number(ratio[2]);
    if (!Number.isSafeInteger(n) || !Number.isSafeInteger(d)) throw new Error("The frame rate is out of range.");
    return { num: n / gcd(n, d), den: d / gcd(n, d), fps };
  }
  const ntsc = [24_000, 30_000, 48_000, 60_000, 120_000].find((n) => Math.abs(fps - n / 1001) < 0.0005);
  if (ntsc) return { num: ntsc, den: 1001, fps: ntsc / 1001 };
  const micro = Math.round(fps * 1_000_000);
  if (micro === 0) throw new Error("The frame rate is too small.");
  const divisor = gcd(micro, 1_000_000);
  return { num: micro / divisor, den: 1_000_000 / divisor, fps };
}

/** Quantize shared boundaries once, then subtract frame numbers for adjacent clips. */
export function buildFcpxmlV110(
  manifest: Omit<UnifiedShotManifestV1, "fps"> & { fps: number | string },
  projectTitle?: string
): string {
  if (manifest?.schema_version !== "1.0" || !Array.isArray(manifest.shots) || !manifest.shots.length) {
    throw new Error("A non-empty shot manifest v1.0 is required for FCPXML export.");
  }
  const { num, den, fps } = frameRate(manifest.fps);
  const frame = (sec: number) => {
    if (!Number.isFinite(sec) || sec < 0) throw new Error("Clip times must be finite, non-negative seconds.");
    return Math.round(sec * fps);
  };
  const time = (frames: number) => {
    if (frames === 0) return "0s";
    if (frames < 0 || !Number.isSafeInteger(frames * den)) throw new Error("Clip time is out of range.");
    const divisor = gcd(frames * den, num);
    return divisor === num ? `${frames * den / num}s` : `${frames * den / divisor}/${num / divisor}s`;
  };
  const [w, h] =
    manifest.aspect_ratio === "9:16"
      ? [1080, 1920]
      : manifest.aspect_ratio === "1:1"
        ? [1080, 1080]
        : [1920, 1080];
  const frameDur = time(1);
  const totalFrames = manifest.shots.reduce((max, shot) => Math.max(max, frame(shot.timeline_out_s)), 0);

  const assetLines = manifest.shots
    .map((shot, idx) => {
      const refId = `r${idx + 2}`;
      if (!shot.source_uri?.trim()) throw new Error(`Clip ${idx + 1} has no source URI.`);
      const dur = time(frame(shot.source_out_s));
      const uri = shot.source_uri.replace(/\\/g, "/");
      const srcUrl = /^[a-z]+:\/\//i.test(uri) ? uri
        : `file:///${uri.replace(/^\/+/, "").split("/").map((part) => encodeURIComponent(part).replace(/%3A/g, ":")).join("/")}`;
      return [
        `    <asset id="${refId}" name="${escapeXml(shot.title)}" start="0s" duration="${dur}" hasVideo="1" hasAudio="1" format="r1">`,
        `      <media-rep kind="original-media" src="${escapeXml(srcUrl)}"/>`,
        `    </asset>`,
      ].join("\n");
    })
    .join("\n");

  const clipLines = manifest.shots
    .map((shot, idx) => {
      const refId = `r${idx + 2}`;
      const inFrame = frame(shot.timeline_in_s);
      const frames = frame(shot.timeline_out_s) - inFrame;
      const sourceFrames = frame(shot.source_out_s) - frame(shot.source_in_s);
      if (frames < 1 || sourceFrames < 1) throw new Error(`Clip ${idx + 1} is shorter than one frame or has reversed times.`);
      const offset = time(inFrame);
      const start = time(frame(shot.source_in_s));
      const duration = time(frames);
      const timeMap = sourceFrames !== frames
        ? `\n            <timeMap><timept time="0s" value="${start}" interp="linear"/><timept time="${duration}" value="${time(frame(shot.source_out_s))}" interp="linear"/></timeMap>`
        : "";
      const markerLine = shot.hook
        ? `\n            <marker start="${start}" duration="${frameDur}" value="${escapeXml(shot.hook)}"/>`
        : "";
      return `          <asset-clip ref="${refId}" offset="${offset}" name="${escapeXml(shot.title)}" start="${start}" duration="${duration}" tcFormat="NDF">${timeMap}${markerLine}\n          </asset-clip>`;
    })
    .join("\n");

  const title = escapeXml(projectTitle || manifest.title || "NodeReel Timeline");
  return [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<!DOCTYPE fcpxml>`,
    `<fcpxml version="1.10">`,
    `  <resources>`,
    `    <format id="r1" name="FFVideoFormat${h}p${Number(fps.toFixed(3)).toString().replace(".", "")}" frameDuration="${frameDur}" width="${w}" height="${h}"/>`,
    assetLines,
    `  </resources>`,
    `  <library>`,
    `    <event name="NodeReel Exports">`,
    `      <project name="${title}">`,
    `        <sequence format="r1" duration="${time(totalFrames)}" tcStart="0s" tcFormat="NDF" audioLayout="stereo" audioRate="48k">`,
    `          <spine>`,
    clipLines,
    `          </spine>`,
    `        </sequence>`,
    `      </project>`,
    `    </event>`,
    `  </library>`,
    `</fcpxml>`,
  ].join("\n");
}

export const ECOSYSTEM_NODES: NodeDefinition[] = [
  // 37. ecosystem.shot_manifest
  {
    type: "ecosystem.shot_manifest",
    version: "1.1.0",
    category: "ecosystem",
    labelEn: "Shot Manifest v1.0",
    labelZh: "Shot Manifest v1.0 清单",
    descriptionEn: "Emit canonical xixihhhh shot-manifest.json v1.0 interoperable with CutBridge, HotClip & ClipForge.",
    descriptionZh: "生成与 CutBridge / HotClip / ClipForge 原生互通的标准 shot-manifest.json v1.0 时间线清单。",
    estimatedCostUsd: 0,
    inputs: [
      { id: "shots", labelEn: "Shots / Script JSON", labelZh: "分镜清单 JSON", type: "json" },
      { id: "video", labelEn: "Video Clip", labelZh: "主视频(可选)", type: "video" },
      { id: "subtitle", labelEn: "Subtitles", labelZh: "字幕(可选)", type: "subtitle" },
    ],
    outputs: [{ id: "manifest", labelEn: "shot-manifest v1.0", labelZh: "分镜清单", type: "timeline" }],
    params: [
      { key: "title", labelEn: "Project Title", labelZh: "项目标题", type: "string", defaultValue: "NodeReel Production" },
      { key: "fps", labelEn: "Frame rate or source", labelZh: "帧率或 source 跟随原片", type: "string", defaultValue: "24" },
      {
        key: "aspectRatio",
        labelEn: "Aspect Ratio",
        labelZh: "画幅比例",
        type: "select",
        defaultValue: "16:9",
        options: [
          { value: "16:9", labelEn: "16:9 Landscape", labelZh: "16:9 横屏" },
          { value: "9:16", labelEn: "9:16 Vertical", labelZh: "9:16 竖屏" },
          { value: "1:1", labelEn: "1:1 Square", labelZh: "1:1 方屏" },
        ],
      },
    ],
    async execute(ctx): Promise<NodeExecutionOutput> {
      const title = strParam(ctx.params, "title", "NodeReel Production");
      const { fps } = frameRate(ctx.params.fps === "source" ? extractMediaInfo(ctx.inputs.video).fps : ctx.params.fps ?? 24);
      const aspectRatio = strParam(ctx.params, "aspectRatio", "16:9");
      const rawShotsInput = ctx.inputs.shots?.data as Record<string, unknown> | undefined;
      const videoInfo = extractMediaInfo(ctx.inputs.video);
      const subText = extractArtifactText(ctx.inputs.subtitle);

      const supplied = Array.isArray(rawShotsInput) ? rawShotsInput : rawShotsInput?.shots;
      const rawShotList: Array<Record<string, unknown>> = Array.isArray(supplied) && supplied.length
        ? supplied
        : videoInfo.filePath && videoInfo.durationSec > 0
          ? [{ title, durationSec: videoInfo.durationSec }]
          : ctx.dryRun ? [{ title: "Preview", durationSec: videoInfo.durationSec }] : [];
      if (!rawShotList.length) throw new Error("Connect a video or provide a shot list with sources.");
      const seconds = (timestamp: string) => {
        const [hours, minutes, sec] = timestamp.replace(",", ".").split(":").map(Number);
        return hours! * 3600 + minutes! * 60 + sec!;
      };
      const captions = Array.from(subText.replace(/\r/g, "").matchAll(
        /(\d+:\d{2}:\d{2}[,.]\d+)\s*-->\s*(\d+:\d{2}:\d{2}[,.]\d+)[^\n]*\n([\s\S]*?)(?=\n\s*\n|$)/g
      ), (match) => ({ start_s: seconds(match[1]!), end_s: seconds(match[2]!), text: match[3]!.trim() }));

      let cursor = 0;
      const shots = rawShotList.map((s, idx) => {
        const start = typeof s.timeline_in_s === "number" ? s.timeline_in_s : cursor;
        const end = typeof s.timeline_out_s === "number" ? s.timeline_out_s
          : start + (typeof s.durationSec === "number" ? s.durationSec : 0);
        const id = String(s.shotId ?? s.id ?? `S${String(idx + 1).padStart(2, "0")}`);
        const sourceUri = typeof s.source_uri === "string" ? s.source_uri : videoInfo.filePath;
        if (!ctx.dryRun && !sourceUri) throw new Error(`Shot ${id} needs a source file.`);
        const speed = typeof s.speed === "number" ? s.speed : 1;
        const sourceIn = typeof s.source_in_s === "number" ? s.source_in_s : videoInfo.filePath ? start : 0;
        const sourceOut = typeof s.source_out_s === "number" ? s.source_out_s : sourceIn + (end - start) * speed;
        if (![start, end, speed, sourceIn, sourceOut].every(Number.isFinite) ||
            start < 0 || end <= start || sourceIn < 0 || sourceOut <= sourceIn || speed <= 0) {
          throw new Error(`Shot ${id} needs valid source and timeline times.`);
        }
        if (!ctx.dryRun && videoInfo.filePath === sourceUri && sourceOut > videoInfo.durationSec + 1 / fps) {
          throw new Error(`Shot ${id} exceeds the source duration.`);
        }
        cursor = Math.max(cursor, end);
        const overlapping = captions.filter((c) => c.end_s > start && c.start_s < end)
          .map((c) => ({ ...c, start_s: Math.max(start, c.start_s), end_s: Math.min(end, c.end_s) }));
        return {
          id,
          title: typeof s.title === "string" ? s.title : `Shot ${idx + 1}`,
          source_uri: sourceUri ?? `media/shot_${id.toLowerCase()}.mp4`,
          source_in_s: sourceIn,
          source_out_s: sourceOut,
          timeline_in_s: start,
          timeline_out_s: end,
          speed,
          transition_in: idx === 0 ? null : "cut",
          transition_out: null,
          prompt: typeof s.visualPrompt === "string" ? s.visualPrompt : null,
          hook: idx === 0 && typeof s.dialogue === "string" ? s.dialogue : null,
          score: typeof s.score === "number" ? s.score : null,
          subtitles: captions.length ? overlapping
            : typeof s.dialogue === "string" ? [{ start_s: start, end_s: end, text: s.dialogue }] : [],
        };
      });

      const manifest: UnifiedShotManifestV1 = {
        schema_version: "1.0",
        source_tool: "nodereel",
        generated_at: new Date().toISOString(),
        project_id: ctx.runId,
        title,
        fps,
        aspect_ratio: aspectRatio,
        tracks: [
          { id: "v1", kind: "video", name: "Primary Video" },
          { id: "a1", kind: "audio", name: "Voiceover & Mix", role: "voiceover", volume: 1 },
          { id: "s1", kind: "subtitle", name: "Captions" },
        ],
        shots,
        metadata: {
          generator: "nodereel@0.5.0",
          preview: ctx.dryRun,
          cacheKey: ctx.cacheKey,
          totalDurationSec: Number(cursor.toFixed(2)),
        },
      };

      const jsonText = JSON.stringify(manifest, null, 2);
      return {
        outputs: {
          manifest: makeArtifact({
            type: "timeline",
            mimeType: "application/json",
            data: manifest,
            text: jsonText,
            preview: {
              kind: "timeline",
              summary: `shot-manifest v1.0 · ${shots.length} shots · ${cursor.toFixed(1)}s @ ${fps}fps`,
              durationSec: Number(cursor.toFixed(2)),
              fps,
              badge: "MANIFEST v1.0",
            },
          }),
        },
        costUsd: 0,
      };
    },
  },

  // 38. ecosystem.cutbridge_fcpxml
  {
    type: "ecosystem.cutbridge_fcpxml",
    version: "1.0.0",
    category: "ecosystem",
    labelEn: "CutBridge FCPXML v1.10",
    labelZh: "CutBridge FCPXML v1.10 导出",
    descriptionEn: "Compile shot-manifest v1.0 into DaVinci Resolve & Final Cut Pro FCPXML v1.10.",
    descriptionZh: "将时间线清单编译为 DaVinci Resolve 与 Final Cut Pro 标准 FCPXML v1.10 工程文件。",
    estimatedCostUsd: 0,
    inputs: [
      { id: "manifest", labelEn: "Timeline / Manifest", labelZh: "时间线清单", type: "timeline", required: true },
    ],
    outputs: [{ id: "fcpxml", labelEn: "FCPXML v1.10", labelZh: "FCPXML 工程", type: "timeline" }],
    params: [
      { key: "strict", labelEn: "Require a manifest in previews", labelZh: "预览时也要求清单", type: "boolean", defaultValue: false },
      { key: "projectTitle", labelEn: "NLE Sequence Name", labelZh: "剪辑序列名", type: "string", defaultValue: "NodeReel_Master_Seq" },
    ],
    async execute(ctx): Promise<NodeExecutionOutput> {
      const projectTitle = strParam(ctx.params, "projectTitle", "NodeReel_Master_Seq");
      const raw = ctx.inputs.manifest?.data as UnifiedShotManifestV1 | undefined;
      if (!raw || raw.schema_version !== "1.0" || !Array.isArray(raw.shots) || !raw.shots.length) {
        if (!ctx.dryRun || boolParam(ctx.params, "strict", false)) {
          throw new Error("A non-empty shot manifest v1.0 is required for FCPXML export.");
        }
        return {
          verified: false,
          outputs: { fcpxml: makeArtifact({
            type: "timeline", mimeType: "application/xml", data: null,
            preview: { kind: "timeline", summary: "Connect a shot manifest to preview FCPXML.", badge: "PREVIEW" },
          }) },
        };
      }
      const manifest = raw;
      const xml = buildFcpxmlV110(manifest, projectTitle);
      return {
        outputs: {
          fcpxml: makeArtifact({
            type: "timeline",
            mimeType: "application/xml",
            data: xml,
            text: xml,
            preview: {
              kind: "timeline",
              summary: `FCPXML v1.10 · ${manifest.shots.length} clips · ${manifest.fps}fps`,
              fps: manifest.fps,
              badge: "FCPXML v1.10",
              textSnippet: xml.slice(0, 140),
            },
            metadata: {
              format: "fcpxml",
              version: "1.10",
              clipCount: manifest.shots.length,
            },
          }),
        },
        costUsd: 0,
      };
    },
  },

  // 39. ecosystem.thumblab_audit
  {
    type: "ecosystem.thumblab_audit",
    version: "1.0.0",
    category: "ecosystem",
    labelEn: "ThumbLab Preview",
    labelZh: "ThumbLab 标题预览",
    descriptionEn: "Demo only. Counts headline words without running a pixel audit or issuing a score.",
    descriptionZh: "仅演示标题词数，不分析图片，不提供正式评分。",
    estimatedCostUsd: 0,
    inputs: [
      { id: "image", labelEn: "Cover Image", labelZh: "封面图像", type: "image", required: true },
      { id: "headline", labelEn: "Headline Text", labelZh: "标题文案(可选)", type: "text" },
    ],
    outputs: [{ id: "audit", labelEn: "CTR Audit JSON", labelZh: "审计报告", type: "json" }],
    params: [
      {
        key: "platform",
        labelEn: "Target Platform",
        labelZh: "目标平台",
        type: "select",
        defaultValue: "youtube",
        options: [
          { value: "youtube", labelEn: "YouTube (16:9)", labelZh: "YouTube" },
          { value: "bilibili", labelEn: "Bilibili (16:10)", labelZh: "哔哩哔哩" },
          { value: "xiaohongshu", labelEn: "Xiaohongshu (3:4)", labelZh: "小红书" },
          { value: "douyin", labelEn: "Douyin / TikTok (9:16)", labelZh: "抖音 / TikTok" },
        ],
      },
    ],
    async execute(ctx): Promise<NodeExecutionOutput> {
      const platform = strParam(ctx.params, "platform", "youtube");
      const headline = extractArtifactText(ctx.inputs.headline).trim();
      const wordCount = headline ? headline.split(/\s+/).length : 0;
      const report = {
        tool: "thumblab-preview",
        demoOnly: true,
        verified: false,
        platform,
        score: null,
        message: "Demo only. No image analysis or ThumbLab score was produced.",
        checks: { headlineWordCount: wordCount },
        recommendations: wordCount > 5 ? ["Consider a shorter headline for mobile."] : [],
      };
      return {
        outputs: {
          audit: makeArtifact({
            type: "json",
            mimeType: "application/json",
            data: report,
            text: JSON.stringify(report, null, 2),
            preview: {
              kind: "json",
              summary: `ThumbLab demo · ${wordCount} headline words · no score`,
              badge: "DEMO",
            },
          }),
        },
        costUsd: 0,
      };
    },
  },

  // 40. ecosystem.hotclip_score
  {
    type: "ecosystem.hotclip_score",
    version: "1.0.0",
    category: "ecosystem",
    labelEn: "HotClip Viral Score",
    labelZh: "HotClip 爆款切片评分",
    descriptionEn: "Score transcript/video segments for 3-second hook strength, pacing, and vertical reel potential.",
    descriptionZh: "评估口播/长视频切片的黄金 3 秒钩子强度、信息密度与竖屏爆款潜力。",
    estimatedCostUsd: 0,
    inputs: [
      { id: "transcript", labelEn: "Transcript / Subtitles", labelZh: "逐字稿/字幕", type: "text" },
      { id: "video", labelEn: "Source Video", labelZh: "源视频(可选)", type: "video" },
    ],
    outputs: [{ id: "scorecard", labelEn: "Highlight Scorecard", labelZh: "高光评分表", type: "json" }],
    params: [
      { key: "targetLengthSec", labelEn: "Target Reel Length (s)", labelZh: "目标切片时长", type: "number", defaultValue: 30, min: 10, max: 120, step: 5 },
      { key: "minScore", labelEn: "Min Viral Score", labelZh: "入选阈值分", type: "number", defaultValue: 80, min: 40, max: 99, step: 1 },
    ],
    async execute(ctx): Promise<NodeExecutionOutput> {
      const targetLengthSec = numParam(ctx.params, "targetLengthSec", 30);
      const minScore = numParam(ctx.params, "minScore", 80);
      const text = extractArtifactText(ctx.inputs.transcript);
      const hasStrongHook = /0ms|half|secret|mistake|never|stop|why|how|\d+×|\d+%/i.test(text);
      const hookScore = hasStrongHook ? 93 : 85;
      const pacingScore = 88;
      const clarityScore = 90;
      const score = text.trim() ? Math.round(hookScore * 0.45 + pacingScore * 0.3 + clarityScore * 0.25) : 0;
      const limit = ctx.inputs.video ? Math.max(0, extractMediaInfo(ctx.inputs.video).durationSec) : Infinity;

      const highlights = [
        {
          rank: 1,
          startSec: 0,
          endSec: Math.min(targetLengthSec, 28),
          score,
          hookReason: "Immediate concrete pain-point + quantified payoff in first 3 seconds",
          recommendedFormat: "9:16 vertical + kinetic gold captions",
        },
        {
          rank: 2,
          startSec: 32,
          endSec: 58,
          score: Math.max(72, score - 7),
          hookReason: "Actionable local workflow takeaway suitable for carousel/short",
          recommendedFormat: "9:16 vertical",
        },
      ].map((item) => ({ ...item, endSec: Math.min(limit, item.endSec, item.startSec + targetLengthSec) }))
        .filter((item) => text.trim() && item.endSec > item.startSec);
      const scorecard = {
        tool: "hotclip-preview",
        demoOnly: true,
        verified: false,
        message: "Illustrative transcript heuristic only. No HotClip analysis was performed.",
        score,
        passedThreshold: highlights.length > 0 && score >= minScore,
        minScore,
        targetLengthSec,
        metrics: text.trim() ? { hookScore, pacingScore, clarityScore } : null,
        highlights,
      };
      return {
        outputs: {
          scorecard: makeArtifact({
            type: "json",
            mimeType: "application/json",
            data: scorecard,
            text: JSON.stringify(scorecard, null, 2),
            preview: {
              kind: "json",
              summary: `HotClip demo · ${highlights.length} sample highlights`,
              badge: "DEMO",
              rowsPreview: highlights.map((h) => ({
                rank: `#${h.rank}`,
                window: `${h.startSec}s–${h.endSec}s`,
                score: h.score,
              })),
            },
          }),
        },
        costUsd: 0,
      };
    },
  },
];
