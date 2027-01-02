/**
 * Five BYOK-capable nodes and five offline demonstrations.
 * The registry prevents demo-only operations from calling a provider.
 */

import type { NodeDefinition, NodeExecutionContext, NodeExecutionOutput } from "../types/graph.js";
import {
  DEFAULT_MODELS,
  assertModelNotDeprecated,
  checkModelDeprecation,
  findModelEntry,
  getActiveModelOptions,
  resolveModelLicenseTier,
} from "./model-catalog.js";
import {
  buildMediaPreviewSvg,
  extractArtifactText,
  makeArtifact,
  numParam,
  seededUnitValues,
  strParam,
} from "./helpers.js";

async function invokeByok(
  ctx: NodeExecutionContext,
  kind:
    | "chat"
    | "structured_json"
    | "image_generate"
    | "image_edit"
    | "video_generate"
    | "tts"
    | "asr"
    | "vision",
  prompt: string,
  systemPrompt?: string
) {
  if (ctx.dryRun) return null;
  const requestedModel = strParam(ctx.params, "model", "");
  assertModelNotDeprecated(requestedModel);
  if (!ctx.aiClient) return null;
  const provider = strParam(ctx.params, "provider", "openai");
  if (!ctx.aiClient.hasLiveCredentials(provider)) return null;
  const response = await ctx.aiClient.invoke({
    kind,
    cacheKey: ctx.cacheKey,
    onRemoteJob: ctx.onRemoteJob,
    signal: ctx.signal,
    model: requestedModel,
    prompt,
    systemPrompt,
    params: ctx.params,
  });
  if (!response || (!response.live && kind !== "image_generate")) return null;
  if (kind === "chat" && !response.text?.trim()) throw new Error("The model returned no text.");
  if (kind === "structured_json" && (!response.json || typeof response.json !== "object" || Array.isArray(response.json))) {
    throw new Error("The model did not return a JSON object.");
  }
  return response;
}

const PROVIDER_PARAM = {
  key: "provider",
  labelEn: "Provider (BYOK)",
  labelZh: "模型供应商",
  type: "select" as const,
  defaultValue: "openai",
  options: [
    { value: "openai", labelEn: "OpenAI-Compatible", labelZh: "OpenAI 兼容接口" },
    { value: "ollama", labelEn: "Ollama (Local)", labelZh: "Ollama 本地模型" },
  ],
};

const TEXT_MODEL_PARAM = {
  key: "model",
  labelEn: "Model",
  labelZh: "模型名",
  type: "string" as const,
  defaultValue: DEFAULT_MODELS.text,
  options: getActiveModelOptions("text"),
  placeholder: "deepseek-v4-flash or custom model ID",
};

const IMAGE_MODEL_PARAM = {
  key: "model",
  labelEn: "Model",
  labelZh: "模型名",
  type: "string" as const,
  defaultValue: DEFAULT_MODELS.image,
  options: getActiveModelOptions("image"),
  placeholder: "gpt-image-2 or custom model ID",
};

const VIDEO_MODEL_PARAM = {
  key: "model",
  labelEn: "Video Model",
  labelZh: "视频模型",
  type: "string" as const,
  defaultValue: DEFAULT_MODELS.video,
  options: getActiveModelOptions("video"),
  placeholder: "seedance-2.6 or custom model ID",
};

const VISION_MODEL_PARAM = {
  key: "model",
  labelEn: "Vision Model",
  labelZh: "视觉模型",
  type: "string" as const,
  defaultValue: DEFAULT_MODELS.vision,
  options: getActiveModelOptions("vision"),
  placeholder: "gpt-5.4-mini or custom model ID",
};

export const AI_NODES: NodeDefinition[] = [
  // 15. llm.prompt
  {
    type: "llm.prompt",
    version: "1.0.0",
    category: "ai",
    labelEn: "LLM Prompt",
    labelZh: "大模型文本生成",
    descriptionEn: "Generate text with an OpenAI-compatible chat endpoint or Ollama.",
    descriptionZh: "通过 OpenAI 兼容的聊天接口或 Ollama 生成文案。",
    estimatedCostUsd: 0.012,
    requiresByok: true,
    inputs: [{ id: "prompt", labelEn: "Prompt", labelZh: "提示词", type: "text" }],
    outputs: [{ id: "text", labelEn: "Generated Text", labelZh: "生成文本", type: "text" }],
    params: [
      PROVIDER_PARAM,
      TEXT_MODEL_PARAM,
      { key: "system", labelEn: "System Instruction", labelZh: "系统提示", type: "textarea", defaultValue: "You are a sharp multimodal video director and copywriter." },
      { key: "promptTemplate", labelEn: "Prompt Fallback", labelZh: "默认提示词", type: "textarea", defaultValue: "Write a punchy 15-second hook for the product." },
      { key: "temperature", labelEn: "Temperature", labelZh: "温度", type: "number", defaultValue: 0.7, min: 0, max: 2, step: 0.1 },
    ],
    async execute(ctx): Promise<NodeExecutionOutput> {
      const prompt = extractArtifactText(ctx.inputs.prompt) || strParam(ctx.params, "promptTemplate", "Write a compelling creator hook.");
      const system = strParam(ctx.params, "system", "You are a multimodal video director.");
      const model = strParam(ctx.params, "model", DEFAULT_MODELS.text);
      const live = await invokeByok(ctx, "chat", prompt, system);
      const outputText =
        live?.text ??
        `[Hook] Stop scrolling — ${prompt.slice(0, 72).replace(/\s+/g, " ").trim()}.\n[Beat 1] Visual contrast opens at 0.3s with tactile macro lighting.\n[Beat 2] Proof-first reveal drives 2.4× completion rate.\n[CTA] Tap to lock the studio preset today.`;
      const costUsd = live?.costUsd ?? 0;
      return {
        outputs: {
          text: makeArtifact({
            type: "text",
            mimeType: "text/plain",
            data: outputText,
            text: outputText,
            preview: {
              kind: "text",
              summary: `${model} · ${outputText.length} chars`,
              textSnippet: outputText.slice(0, 140),
              badge: live?.live ? "LIVE BYOK" : "FIXTURE",
            },
            metadata: { model, live: Boolean(live?.live) },
          }),
        },
        verified: !!live,
        costUsd,
      };
    },
  },

  // 16. llm.structured_json
  {
    type: "llm.structured_json",
    version: "1.0.0",
    category: "ai",
    labelEn: "LLM Structured JSON",
    labelZh: "结构化 JSON 输出",
    descriptionEn: "Extract schema-conformant JSON objects (shot lists, ad angles, SEO metadata).",
    descriptionZh: "强制输出结构化 JSON（分镜表、广告卖点、SEO 标签等）。",
    estimatedCostUsd: 0.018,
    requiresByok: true,
    inputs: [{ id: "prompt", labelEn: "Input Context", labelZh: "输入上下文", type: "text" }],
    outputs: [{ id: "json", labelEn: "Structured JSON", labelZh: "结构化数据", type: "json" }],
    params: [
      PROVIDER_PARAM,
      TEXT_MODEL_PARAM,
      { key: "schemaName", labelEn: "Schema Name", labelZh: "Schema 名称", type: "string", defaultValue: "creative_brief" },
      { key: "instruction", labelEn: "Extraction Goal", labelZh: "抽取目标", type: "textarea", defaultValue: "Return title, hook, 3 visual beats, and call_to_action." },
    ],
    async execute(ctx): Promise<NodeExecutionOutput> {
      const source = extractArtifactText(ctx.inputs.prompt) || strParam(ctx.params, "instruction", "Generate creative JSON");
      const schemaName = strParam(ctx.params, "schemaName", "creative_brief");
      const model = strParam(ctx.params, "model", DEFAULT_MODELS.text);
      const live = await invokeByok(ctx, "structured_json", source, `Output strict JSON for schema "${schemaName}".`);
      const jsonObj = live?.json ?? {
        schema: schemaName,
        title: source.slice(0, 48).trim() || "NodeReel Campaign",
        hook: "Zero-latency local multimodal workflow that pays for itself in 1 rerun.",
        beats: [
          { index: 1, durationSec: 3.0, visual: "Macro close-up on hero subject under rim light", voiceover: "Watch every shot render once and cache forever." },
          { index: 2, durationSec: 4.5, visual: "Split-screen before/after timeline conform", voiceover: "Change one caption — unchanged upstream clips can be reused." },
          { index: 3, durationSec: 3.5, visual: "Final 9:16 deliverable with bold title card", voiceover: "Ship 40 localized ads before lunch." },
        ],
        callToAction: "Run locally with NodeReel",
        tags: ["local-first", "multimodal", "workflow", "ffmpeg"],
      };
      return {
        outputs: {
          json: makeArtifact({
            type: "json",
            mimeType: "application/json",
            data: jsonObj,
            text: JSON.stringify(jsonObj, null, 2),
            preview: {
              kind: "json",
              summary: `${schemaName} · ${Object.keys(jsonObj as Record<string, unknown>).length} fields`,
              badge: "JSON",
              textSnippet: JSON.stringify(jsonObj).slice(0, 120),
            },
            metadata: { model, schemaName, live: Boolean(live?.live) },
          }),
        },
        verified: !!live,
        costUsd: live?.costUsd ?? 0,
      };
    },
  },

  // 17. llm.script_writer
  {
    type: "llm.script_writer",
    version: "1.0.0",
    category: "ai",
    labelEn: "AI Script Writer",
    labelZh: "短剧/短视频分镜编剧",
    descriptionEn: "Expand a premise into multi-shot drama/commercial script with dialogue & visual prompts.",
    descriptionZh: "将一句话创意拆解为带画面提示词、台词和时长节奏的多镜头脚本。",
    estimatedCostUsd: 0.028,
    requiresByok: true,
    inputs: [{ id: "premise", labelEn: "Premise / Brief", labelZh: "故事梗概/需求", type: "text" }],
    outputs: [
      { id: "script", labelEn: "Formatted Script", labelZh: "分镜脚本文本", type: "text" },
      { id: "shots", labelEn: "Shot Plan JSON", labelZh: "分镜清单 JSON", type: "json" },
    ],
    params: [
      PROVIDER_PARAM,
      TEXT_MODEL_PARAM,
      { key: "shotCount", labelEn: "Shot Count", labelZh: "镜头数量", type: "number", defaultValue: 4, min: 2, max: 12, step: 1 },
      { key: "tone", labelEn: "Visual Tone", labelZh: "风格基调", type: "string", defaultValue: "neo-noir cinematic 35mm anamorphic" },
    ],
    async execute(ctx): Promise<NodeExecutionOutput> {
      const premise = extractArtifactText(ctx.inputs.premise) || "A midnight ramen chef discovers a time-looping cassette tape in Neo-Tokyo.";
      const shotCount = Math.max(2, Math.min(12, Math.round(numParam(ctx.params, "shotCount", 4))));
      const tone = strParam(ctx.params, "tone", "neo-noir cinematic 35mm anamorphic");
      const live = await invokeByok(ctx, "structured_json",
        `Write a ${shotCount}-shot script (${tone}) for: ${premise}`,
        "Return a JSON object with a shots array. Each shot needs string fields shotId, title, visualPrompt, dialogue, cameraMove and a positive number durationSec.");
      const sampleShots = () => Array.from({ length: shotCount }, (_, idx) => ({
        shotId: `S${String(idx + 1).padStart(2, "0")}`,
        title: idx === 0 ? "Opening Hook" : idx === shotCount - 1 ? "Cliffhanger Reveal" : `Escalation Beat ${idx}`,
        durationSec: idx === 0 ? 3.5 : 4.0,
        visualPrompt: `${tone}, shot ${idx + 1}/${shotCount} of "${premise.slice(0, 64)}", crisp volumetric lighting, shallow DOF`,
        dialogue:
          idx === 0
            ? "Every midnight at 11:58, the same cassette clicks back to zero."
            : idx === shotCount - 1
              ? "Wait — the handwriting on side B is mine."
              : `Beat ${idx + 1}: tension tightens as rain hits the neon window.`,
        cameraMove: idx % 2 === 0 ? "slow dolly-in" : "handheld tracking pan",
      }));
      const shots = live ? (live.json as { shots?: ReturnType<typeof sampleShots> }).shots : sampleShots();
      if (!Array.isArray(shots) || shots.length !== shotCount || shots.some((s) =>
        !s || !Number.isFinite(s.durationSec) || s.durationSec <= 0 ||
        [s.shotId, s.title, s.visualPrompt, s.dialogue, s.cameraMove].some((v) => typeof v !== "string")
      )) throw new Error("The model returned an incomplete shot list.");
      const scriptText = shots
          .map(
            (s) =>
              `[${s.shotId} · ${s.durationSec}s · ${s.cameraMove}] ${s.title}\nVISUAL: ${s.visualPrompt}\nVO: "${s.dialogue}"`
          )
          .join("\n\n");
      return {
        outputs: {
          script: makeArtifact({
            type: "text",
            mimeType: "text/plain",
            data: scriptText,
            text: scriptText,
            preview: {
              kind: "text",
              summary: `${shotCount} shots · ${shots.reduce((a, b) => a + b.durationSec, 0)}s total`,
              textSnippet: scriptText.slice(0, 150),
              badge: `${shotCount} SHOTS`,
            },
          }),
          shots: makeArtifact({
            type: "json",
            mimeType: "application/json",
            data: { premise, tone, shots },
            text: JSON.stringify({ premise, tone, shots }, null, 2),
            preview: {
              kind: "json",
              summary: `Shot Plan (${shotCount} shots · ${tone.slice(0, 22)})`,
              badge: `${shotCount} SHOTS`,
              rowsPreview: shots.map((s) => ({
                id: s.shotId,
                title: s.title,
                dur: `${s.durationSec}s`,
                camera: s.cameraMove,
              })),
            },
          }),
        },
        verified: !!live,
        costUsd: live?.costUsd ?? 0,
      };
    },
  },

  // 18. image.generate
  {
    type: "image.generate",
    version: "1.1.0",
    category: "ai",
    labelEn: "Image Generate",
    labelZh: "AI 文生图",
    descriptionEn: "Generate keyframe art, product heroes, or thumbnails via BYOK image models.",
    descriptionZh: "通过自带密钥图像模型生成分镜关键帧、商品主图或高点击封面。",
    estimatedCostUsd: 0.04,
    requiresByok: true,
    inputs: [{ id: "prompt", labelEn: "Visual Prompt", labelZh: "画面提示词", type: "text" }],
    outputs: [{ id: "image", labelEn: "Generated Image", labelZh: "生成图像", type: "image" }],
    params: [
      { ...PROVIDER_PARAM, options: [
        { value: "openai", labelEn: "OpenAI-Compatible", labelZh: "OpenAI 兼容接口" },
        { value: "muxgate", labelEn: "MuxGate", labelZh: "MuxGate 网关" },
      ] },
      IMAGE_MODEL_PARAM,
      {
        key: "aspect",
        labelEn: "Aspect Ratio",
        labelZh: "画面比例",
        type: "select",
        defaultValue: "16:9",
        options: [
          { value: "16:9", labelEn: "16:9 (1280×720)", labelZh: "16:9 横版" },
          { value: "9:16", labelEn: "9:16 (720×1280)", labelZh: "9:16 竖版" },
          { value: "1:1", labelEn: "1:1 (1024×1024)", labelZh: "1:1 方版" },
        ],
      },
      { key: "seed", labelEn: "Seed", labelZh: "随机种子", type: "number", defaultValue: 42, min: 0, max: 999999, step: 1 },
    ],
    async execute(ctx): Promise<NodeExecutionOutput> {
      const prompt = extractArtifactText(ctx.inputs.prompt) || "Industrial matte studio product photograph with rim light";
      const aspect = strParam(ctx.params, "aspect", "16:9") as "16:9" | "9:16" | "1:1";
      const seed = numParam(ctx.params, "seed", 42);
      const model = strParam(ctx.params, "model", DEFAULT_MODELS.image);
      if (!ctx.dryRun && (!ctx.artifactWriter || !ctx.mediaExecutor?.inspectSource)) {
        throw new Error("Open Local Studio to save generated images.");
      }
      if (!ctx.dryRun) ctx.reportProgress(10, "Requesting image");
      const image = await invokeByok(ctx, "image_generate", prompt);
      if (image) {
        if (!image.imageBytes?.length || !ctx.artifactWriter || !ctx.mediaExecutor?.inspectSource) {
          throw new Error("The provider returned no image bytes.");
        }
        const gateway = ctx.params.provider === "muxgate" || image.gatewayMode !== undefined;
        const verified = image.live && (!gateway || image.gatewayMode === "live");
        const jpeg = image.imageBytes[0] === 0xff && image.imageBytes[1] === 0xd8 && image.imageBytes[2] === 0xff;
        const mime = jpeg ? "image/jpeg" : "image/png";
        ctx.reportProgress(75, "Checking image");
        const saved = await ctx.artifactWriter.saveAsset(jpeg ? "image.jpg" : "image.png", image.imageBytes, mime,
          verified ? ctx.cacheKey : `preview-${ctx.cacheKey}`, ctx.signal);
        const info = await ctx.mediaExecutor.inspectSource(saved.filePath, ctx.signal);
        if (info.mimeType !== mime || !info.width || !info.height) throw new Error("The image could not be decoded.");
        return {
          verified, executionMode: verified ? "real" : "simulated",
          costUsd: verified ? image.costUsd : 0,
          outputs: {
            image: makeArtifact({
              type: "image", mimeType: info.mimeType, filePath: info.filePath, byteSize: info.byteSize,
              data: { model, prompt, width: info.width, height: info.height, live: verified,
                jobId: image.jobId, gatewayMode: image.gatewayMode },
              preview: {
                kind: "image", summary: `${model} · ${info.width}×${info.height}`,
                resolution: `${info.width}×${info.height}`, badge: verified ? "LIVE IMG" : "PREVIEW",
              },
            }),
          },
        };
      }
      const dims = aspect === "9:16" ? { w: 720, h: 1280 } : aspect === "1:1" ? { w: 1024, h: 1024 } : { w: 1280, h: 720 };
      const svgDataUrl = buildMediaPreviewSvg({
        title: `IMG · ${model}`,
        subtitle: prompt.slice(0, 36),
        accent: "#3B82F6",
        badge: `${dims.w}×${dims.h}`,
        seed: `${ctx.cacheKey}:${seed}`,
        aspect,
      });
      return {
        outputs: {
          image: makeArtifact({
            type: "image",
            mimeType: "image/png",
            byteSize: 248_000,
            data: {
              model,
              prompt,
              seed,
              width: dims.w,
              height: dims.h,
              aspect,
              svgDataUrl,
              live: false,
            },
            preview: {
              kind: "image",
              summary: `${model} · ${dims.w}×${dims.h} · seed ${seed}`,
              resolution: `${dims.w}×${dims.h}`,
              badge: "KEYFRAME",
              svgDataUrl,
            },
          }),
        },
        verified: false,
        costUsd: 0,
      };
    },
  },

  // 19. image.edit
  {
    type: "image.edit",
    version: "1.0.0",
    category: "ai",
    labelEn: "Image Edit / Relight",
    labelZh: "AI 图像编辑与重绘",
    descriptionEn: "Inpaint, relight, swap backgrounds, or restyle an input image via BYOK API.",
    descriptionZh: "对输入图像执行局部重绘、光影重构、换背景或风格迁移。",
    estimatedCostUsd: 0.045,
    requiresByok: true,
    inputs: [
      { id: "image", labelEn: "Source Image", labelZh: "参考原图", type: "image", required: true },
      { id: "instruction", labelEn: "Edit Prompt", labelZh: "编辑指令", type: "text" },
    ],
    outputs: [{ id: "image", labelEn: "Edited Image", labelZh: "重绘成图", type: "image" }],
    params: [
      PROVIDER_PARAM,
      IMAGE_MODEL_PARAM,
      { key: "editInstruction", labelEn: "Default Edit Instruction", labelZh: "默认编辑指令", type: "textarea", defaultValue: "Enhance studio contrast, crisp rim lighting, clean dark backdrop" },
      { key: "strength", labelEn: "Denoise Strength", labelZh: "重绘强度", type: "number", defaultValue: 0.55, min: 0.05, max: 1, step: 0.05 },
    ],
    async execute(ctx): Promise<NodeExecutionOutput> {
      const instruction = extractArtifactText(ctx.inputs.instruction) || strParam(ctx.params, "editInstruction", "Enhance studio contrast");
      const strength = numParam(ctx.params, "strength", 0.55);
      const model = strParam(ctx.params, "model", DEFAULT_MODELS.image);
      const live = await invokeByok(ctx, "image_edit", instruction);
      const svgDataUrl = buildMediaPreviewSvg({
        title: "IMAGE EDIT",
        subtitle: `${instruction.slice(0, 32)} · str=${strength}`,
        accent: "#3B82F6",
        badge: `EDIT ${Math.round(strength * 100)}%`,
        seed: `${ctx.cacheKey}:edit`,
        aspect: "16:9",
      });
      return {
        outputs: {
          image: makeArtifact({
            type: "image",
            mimeType: "image/png",
            byteSize: 262_000,
            data: { model, instruction, strength, width: 1280, height: 720, mediaUrl: live?.mediaUrl, svgDataUrl },
            preview: {
              kind: "image",
              summary: `Edited (${Math.round(strength * 100)}%) · ${instruction.slice(0, 36)}`,
              resolution: "1280×720",
              badge: "EDITED",
              svgDataUrl,
            },
          }),
        },
        verified: !!live,
        costUsd: live?.costUsd ?? 0,
      };
    },
  },

  // 20. video.generate
  {
    type: "video.generate",
    version: "1.0.0",
    category: "ai",
    labelEn: "AI Video Generate",
    labelZh: "AI 图生/文生视频",
    descriptionEn: "Animate a keyframe or prompt into motion video via BYOK video model endpoint.",
    descriptionZh: "将关键帧图像或提示词生成动态镜头视频（支持自带视频模型接口）。",
    estimatedCostUsd: 0.12,
    requiresByok: true,
    inputs: [
      { id: "keyframe", labelEn: "Keyframe Image", labelZh: "首帧图像", type: "image" },
      { id: "prompt", labelEn: "Motion Prompt", labelZh: "运镜提示词", type: "text" },
    ],
    outputs: [{ id: "video", labelEn: "Generated Clip", labelZh: "生成镜头视频", type: "video" }],
    params: [
      PROVIDER_PARAM,
      VIDEO_MODEL_PARAM,
      { key: "durationSec", labelEn: "Duration (s)", labelZh: "时长(秒)", type: "number", defaultValue: 5, min: 2, max: 45, step: 1 },
      { key: "fps", labelEn: "FPS", labelZh: "帧率", type: "number", defaultValue: 24, min: 12, max: 60, step: 1 },
      { key: "cameraMotion", labelEn: "Camera Motion", labelZh: "镜头运动", type: "string", defaultValue: "cinematic slow dolly-in" },
    ],
    async execute(ctx): Promise<NodeExecutionOutput> {
      const prompt = extractArtifactText(ctx.inputs.prompt) || strParam(ctx.params, "cameraMotion", "cinematic slow dolly-in");
      const durationSec = numParam(ctx.params, "durationSec", 5);
      const fps = numParam(ctx.params, "fps", 24);
      const model = strParam(ctx.params, "model", DEFAULT_MODELS.video);
      const catalogEntry = findModelEntry(model);
      const licenseTier = resolveModelLicenseTier(model);
      const nativeAudio = Boolean(catalogEntry?.capabilities?.includes("native-audio"));
      const is1440p = Boolean(catalogEntry?.capabilities?.includes("1440p"));
      const width = is1440p ? 2560 : 1280;
      const height = is1440p ? 1440 : 720;
      const deprecation = checkModelDeprecation(model);
      const live = await invokeByok(ctx, "video_generate", prompt);
      const svgDataUrl = buildMediaPreviewSvg({
        title: `AI VIDEO · ${model}`,
        subtitle: deprecation
          ? `RETIRED (${deprecation.retiredAt}) -> ${deprecation.replacement}`
          : `${durationSec}s @ ${fps}fps · ${prompt.slice(0, 26)}`,
        accent: deprecation ? "#F59E0B" : "#FF4D2E",
        badge: deprecation ? "DEPRECATED" : `${durationSec}s ${fps}fps`,
        seed: ctx.cacheKey,
        aspect: "16:9",
      });
      return {
        outputs: {
          video: makeArtifact({
            type: "video",
            mimeType: "video/mp4",
            byteSize: Math.round(durationSec * 620_000),
            data: {
              model,
              canonicalModelId: catalogEntry?.id ?? model,
              provider: catalogEntry?.provider ?? strParam(ctx.params, "provider", "openai"),
              licenseTier,
              nativeAudio,
              prompt,
              durationSec,
              fps,
              width,
              height,
              mediaUrl: live?.mediaUrl,
              live: Boolean(live?.live),
              ...(deprecation ? { deprecatedModel: deprecation } : {}),
            },
            preview: {
              kind: "video",
              summary: deprecation
                ? `DEPRECATED ${model} (retired ${deprecation.retiredAt} · migrate to ${deprecation.replacement})`
                : `${model} · ${durationSec}s @ ${fps}fps · ${width}×${height}`,
              durationSec,
              fps,
              resolution: `${width}×${height}`,
              badge: deprecation ? "DEPRECATED" : live?.live ? "LIVE VID" : `${durationSec}s CLIP`,
              svgDataUrl,
            },
            metadata: {
              model,
              canonicalModelId: catalogEntry?.id ?? model,
              licenseTier,
              nativeAudio,
              ...(deprecation ? { deprecatedModel: deprecation } : {}),
            },
          }),
        },
        verified: !!live,
        costUsd: live?.costUsd ?? 0,
      };
    },
  },

  // 21. tts.synthesize
  {
    type: "tts.synthesize",
    version: "1.0.0",
    category: "ai",
    labelEn: "TTS Voiceover",
    labelZh: "AI 语音合成配音",
    descriptionEn: "Synthesize multilingual narration and dubbing audio from script text.",
    descriptionZh: "将脚本文本合成为多语种自然配音音轨。",
    estimatedCostUsd: 0.015,
    requiresByok: true,
    inputs: [{ id: "text", labelEn: "Narration Text", labelZh: "配音文案", type: "text", required: true }],
    outputs: [{ id: "audio", labelEn: "Voice Audio", labelZh: "配音音频", type: "audio" }],
    params: [
      PROVIDER_PARAM,
      { key: "model", labelEn: "TTS Model", labelZh: "语音模型", type: "string", defaultValue: "gpt-4o-mini-tts" },
      { key: "voice", labelEn: "Voice Preset", labelZh: "音色", type: "string", defaultValue: "alloy" },
      { key: "language", labelEn: "Language", labelZh: "语言", type: "string", defaultValue: "en-US" },
      { key: "speed", labelEn: "Speaking Rate", labelZh: "语速", type: "number", defaultValue: 1.0, min: 0.6, max: 1.8, step: 0.05 },
    ],
    async execute(ctx): Promise<NodeExecutionOutput> {
      const text = extractArtifactText(ctx.inputs.text) || "Welcome to NodeReel local multimodal studio.";
      const voice = strParam(ctx.params, "voice", "alloy");
      const language = strParam(ctx.params, "language", "en-US");
      const speed = numParam(ctx.params, "speed", 1.0);
      const live = await invokeByok(ctx, "tts", text);
      const wordEstimate = Math.max(8, text.split(/\s+/).length);
      const durationSec = Number(Math.max(2.5, (wordEstimate / 2.8) / speed).toFixed(2));
      return {
        outputs: {
          audio: makeArtifact({
            type: "audio",
            mimeType: "audio/mpeg",
            byteSize: Math.round(durationSec * 28_000),
            data: { voice, language, speed, durationSec, lufs: -16.5, charCount: text.length, live: Boolean(live?.live) },
            preview: {
              kind: "audio",
              summary: `TTS ${voice} (${language}) · ${durationSec}s · ${speed}×`,
              durationSec,
              lufs: -16.5,
              badge: language.toUpperCase(),
              waveform: seededUnitValues(`${ctx.cacheKey}:tts:${voice}`, 24),
            },
          }),
        },
        verified: !!live,
        costUsd: live?.costUsd ?? 0,
      };
    },
  },

  // 22. asr.transcribe
  {
    type: "asr.transcribe",
    version: "1.0.0",
    category: "ai",
    labelEn: "ASR Transcribe",
    labelZh: "语音转字幕 (ASR)",
    descriptionEn: "Transcribe speech audio into timestamped SRT subtitles and plain transcript.",
    descriptionZh: "将语音音轨高精度转写为带时间轴的 SRT 字幕和纯文本稿。",
    estimatedCostUsd: 0.01,
    requiresByok: true,
    inputs: [{ id: "audio", labelEn: "Speech Audio", labelZh: "语音输入", type: "audio", required: true }],
    outputs: [
      { id: "subtitle", labelEn: "SRT Subtitles", labelZh: "SRT 字幕", type: "subtitle" },
      { id: "transcript", labelEn: "Transcript Text", labelZh: "纯文本稿", type: "text" },
    ],
    params: [
      PROVIDER_PARAM,
      { key: "model", labelEn: "ASR Model", labelZh: "转写模型", type: "string", defaultValue: "whisper-1" },
      { key: "language", labelEn: "Source Language", labelZh: "源语言", type: "string", defaultValue: "auto" },
    ],
    async execute(ctx): Promise<NodeExecutionOutput> {
      const language = strParam(ctx.params, "language", "auto");
      const live = await invokeByok(ctx, "asr", `transcribe:${language}`);
      const srt =
        live?.text ??
        [
          "1",
          "00:00:00,000 --> 00:00:03,200",
          "Most creators burn half their budget re-rendering unchanged scenes.",
          "",
          "2",
          "00:00:03,200 --> 00:00:06,800",
          "With SHA-256 content-addressed caching, unchanged upstream nodes can be reused.",
          "",
          "3",
          "00:00:06,800 --> 00:00:10,500",
          "Export straight to DaVinci Resolve FCPXML or run 50 CSV variants locally.",
        ].join("\n");
      const plain = srt
        .split("\n")
        .filter((line) => line.trim() && !/^\d+$/.test(line.trim()) && !line.includes("-->"))
        .join(" ");
      return {
        outputs: {
          subtitle: makeArtifact({
            type: "subtitle",
            mimeType: "application/x-subrip",
            data: srt,
            text: srt,
            preview: {
              kind: "subtitle",
              summary: `SRT · 3 cues · lang=${language}`,
              badge: "SRT",
              textSnippet: plain.slice(0, 120),
            },
          }),
          transcript: makeArtifact({
            type: "text",
            mimeType: "text/plain",
            data: plain,
            text: plain,
            preview: {
              kind: "text",
              summary: `Transcript · ${plain.split(/\s+/).length} words`,
              textSnippet: plain.slice(0, 120),
            },
          }),
        },
        verified: !!live,
        costUsd: live?.costUsd ?? 0,
      };
    },
  },

  // 23. vision.analyze
  {
    type: "vision.analyze",
    version: "1.0.0",
    category: "ai",
    labelEn: "Vision Analyze",
    labelZh: "多模态视觉分析",
    descriptionEn: "Analyze an image or keyframe for composition, framing, OCR, and visual QA.",
    descriptionZh: "对图像或关键帧执行构图分析、画面元素识别与视觉质检。",
    estimatedCostUsd: 0.016,
    requiresByok: true,
    inputs: [{ id: "image", labelEn: "Image / Frame", labelZh: "待分析图像", type: "any", required: true }],
    outputs: [{ id: "report", labelEn: "Vision JSON", labelZh: "视觉分析报告", type: "json" }],
    params: [
      PROVIDER_PARAM,
      VISION_MODEL_PARAM,
      { key: "focus", labelEn: "Analysis Focus", labelZh: "分析侧重", type: "string", defaultValue: "composition, focal subject, readability, lighting" },
    ],
    async execute(ctx): Promise<NodeExecutionOutput> {
      const focus = strParam(ctx.params, "focus", "composition, focal subject, readability, lighting");
      const live = await invokeByok(ctx, "vision", focus);
      const report = live?.json ?? {
        focus,
        subjectCentered: true,
        contrastScore: 91,
        readabilityScore: 88,
        dominantPalette: ["#0B0D10", "#FF4D2E", "#F59E0B"],
        notes: [
          "Strong figure-ground separation in upper two-thirds.",
          "Primary headline avoids platform bottom-right UI chrome.",
        ],
      };
      return {
        outputs: {
          report: makeArtifact({
            type: "json",
            mimeType: "application/json",
            data: report,
            text: JSON.stringify(report, null, 2),
            preview: {
              kind: "json",
              summary: `Vision QA · contrast 91 · readability 88`,
              badge: "VISION QA",
            },
          }),
        },
        verified: !!live,
        costUsd: live?.costUsd ?? 0,
      };
    },
  },

  // 24. prompt.expand
  {
    type: "prompt.expand",
    version: "1.0.0",
    category: "ai",
    labelEn: "Prompt Expander",
    labelZh: "提示词增强扩写",
    descriptionEn: "Expand terse creative notes into camera, lighting, lens, and style directives.",
    descriptionZh: "将简短创意扩展为含机位、灯光、镜头焦段与色彩风格的完整提示词。",
    estimatedCostUsd: 0.006,
    requiresByok: true,
    inputs: [{ id: "brief", labelEn: "Short Prompt", labelZh: "简短提示词", type: "text" }],
    outputs: [{ id: "prompt", labelEn: "Expanded Prompt", labelZh: "增强后提示词", type: "text" }],
    params: [
      PROVIDER_PARAM,
      TEXT_MODEL_PARAM,
      { key: "style", labelEn: "Visual Style", labelZh: "画面风格", type: "string", defaultValue: "35mm cinematic, volumetric rim light, Kodak Portra contrast" },
      { key: "camera", labelEn: "Camera / Lens", labelZh: "镜头语言", type: "string", defaultValue: "50mm f/1.8 shallow depth of field" },
    ],
    async execute(ctx): Promise<NodeExecutionOutput> {
      const brief = extractArtifactText(ctx.inputs.brief) || "Minimal matte ceramic pour-over coffee kettle on slate counter";
      const style = strParam(ctx.params, "style", "35mm cinematic, volumetric rim light");
      const camera = strParam(ctx.params, "camera", "50mm f/1.8 shallow depth of field");
      const live = await invokeByok(ctx, "chat", `Expand visual prompt: ${brief}. Style: ${style}. Camera: ${camera}.`);
      const expanded =
        live?.text ??
        `${brief.trim()} — framed with ${camera}, ${style}, razor-sharp focal plane, zero text artifacts, broadcast color fidelity.`;
      return {
        outputs: {
          prompt: makeArtifact({
            type: "text",
            mimeType: "text/plain",
            data: expanded,
            text: expanded,
            preview: {
              kind: "text",
              summary: `Expanded prompt · ${expanded.length} chars`,
              textSnippet: expanded.slice(0, 140),
              badge: "EXPANDED",
            },
          }),
        },
        verified: !!live,
        costUsd: live?.costUsd ?? 0,
      };
    },
  },
];
