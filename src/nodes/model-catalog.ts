/**
 * Centralized Declarative AI Model Catalog (as of 2027-01-02).
 * 100% browser-safe (zero `node:*` imports).
 *
 * Provides curated frontline presets while always permitting free-form custom
 * Model IDs, explicit commercial license tiers (`licenseTier`) for DAG provenance
 * & compliance auditing, plus lifecycle metadata (`active` | `legacy` | `deprecated`)
 * for preflight warnings and retired-API interception (e.g. OpenAI Sora API
 * shutdown on 2026-09-24).
 */

import type { NodeParamOption, WorkflowDocument } from "../types/graph.js";

export const MODEL_CATALOG_AS_OF = "2027-01-02" as const;

export type ModelModality = "video" | "image" | "text" | "vision" | "tts" | "asr";
export type ModelLifecycle = "active" | "legacy" | "deprecated";
export type ModelLicenseTier =
  | "commercial-api"
  | "open-weights-apache2"
  | "open-weights-community"
  | "local-original"
  | "unknown";

export interface ModelCatalogEntry {
  id: string;
  modality: ModelModality;
  modalities?: readonly ModelModality[];
  provider: string;
  licenseTier: ModelLicenseTier;
  labelEn: string;
  labelZh: string;
  summaryEn: string;
  summaryZh: string;
  lifecycle: ModelLifecycle;
  asOf: typeof MODEL_CATALOG_AS_OF;
  default?: boolean;
  pricingHint?: string;
  capabilities?: readonly string[];
  aliases?: readonly string[];
  localCompatible?: boolean;
  retiredAt?: string;
  replacement?: string;
  replacements?: readonly string[];
  deprecationReasonEn?: string;
  deprecationReasonZh?: string;
}

export interface DeprecatedModelNotice {
  modelId: string;
  matchedId: string;
  lifecycle: "deprecated";
  retiredAt: string;
  replacement: string;
  replacements: readonly string[];
  message: string;
  messageZh: string;
}

export interface WorkflowModelFinding {
  nodeId: string;
  nodeType: string;
  modelId: string;
  lifecycle: "deprecated" | "legacy";
  retiredAt?: string;
  replacement?: string;
  replacements?: readonly string[];
  message: string;
  messageZh: string;
}

export class DeprecatedModelError extends Error {
  public readonly code = "DEPRECATED_MODEL" as const;
  public readonly notice: DeprecatedModelNotice;

  constructor(notice: DeprecatedModelNotice) {
    super(notice.message);
    this.name = "DeprecatedModelError";
    this.notice = notice;
  }
}

export const DEFAULT_MODELS = {
  video: "seedance-2.6",
  image: "gpt-image-2",
  text: "deepseek-v4-flash",
  vision: "gpt-5.4-mini",
  tts: "gpt-4o-mini-tts",
  asr: "whisper-1",
} as const;

const SORA_MIGRATION_TARGETS = [
  "seedance-2.6",
  "sand-ai/magi-2.5/text-to-video",
  "meta/muse-video-2",
  "alibaba/happywan",
  "fal-ai/ltx-2.5/text-to-video/fast",
  "sand-ai/magi-2/text-to-video",
] as const;

export const MODEL_CATALOG: readonly ModelCatalogEntry[] = [
  // ── Video Generation (2027-01-02 Active Frontline) ─────────────────────────
  {
    id: "seedance-2.6",
    modality: "video",
    provider: "bytedance",
    licenseTier: "commercial-api",
    labelEn: "Seedance 2.6 (Default)",
    labelZh: "Seedance 2.6（默认主力）",
    summaryEn: "Flagship audiovisual cinema motion & consistent multi-shot framing",
    summaryZh: "旗舰电影感视听视频生成与连贯多镜头运镜",
    lifecycle: "active",
    asOf: MODEL_CATALOG_AS_OF,
    default: true,
    capabilities: ["1080p", "24fps", "native-audio", "i2v", "t2v"],
  },
  {
    id: "seedance-2.6-flash",
    modality: "video",
    provider: "bytedance",
    licenseTier: "commercial-api",
    labelEn: "Seedance 2.6 Flash",
    labelZh: "Seedance 2.6 Flash（高速版）",
    summaryEn: "Low-latency Seedance 2.6 tier for rapid iteration & batch sweeps",
    summaryZh: "低延迟高吞吐版本，适合快速分镜预演与参数矩阵扫描",
    lifecycle: "active",
    asOf: MODEL_CATALOG_AS_OF,
    capabilities: ["1080p", "fast", "i2v", "t2v"],
  },
  {
    id: "sand-ai/magi-2.5/text-to-video",
    modality: "video",
    provider: "sand-ai",
    licenseTier: "commercial-api",
    labelEn: "MAGI-2.5 · 1080p 25fps Native AV (4–30s, 70 refs)",
    labelZh: "MAGI-2.5 · 1080p 25fps 原生音画（4–30s / 70 多模态参考）",
    summaryEn: "Sand.ai MAGI-2.5: 1080p 25fps native audio-video, 4–30s duration, up to 70 multimodal references & prompt-driven video editing",
    summaryZh: "Sand.ai MAGI-2.5：1080p 25fps 原生音画、4–30s 长时长、最高 70 多模态参考与提示词驱动视频编辑",
    lifecycle: "active",
    asOf: MODEL_CATALOG_AS_OF,
    capabilities: ["1080p", "25fps", "native-audio", "4-30s", "70-multimodal-refs", "prompt-video-edit"],
  },
  {
    id: "alibaba/happywan",
    modality: "video",
    provider: "alibaba",
    licenseTier: "commercial-api",
    labelEn: "Alibaba HappyWan · Up to 45s 1080p 24fps AV (70 refs, 30+ langs)",
    labelZh: "阿里 HappyWan · 最长 45s 1080p 24fps 原生音画（70 参考 / 30+ 语种）",
    summaryEn: "Alibaba HappyWan flagship: continuous single-shot up to 45s, 480p/720p/1080p 24fps, 70 multimodal references, 30+ language native audio-video & video editing/continuation (aliases: happywan, happywan-prime, alibaba/happy-wan/text-to-video)",
    summaryZh: "阿里旗舰 HappyWan：单次最长 45s 连续长镜头、480p/720p/1080p 24fps、70 多模态参考、30+ 语种原生音画与视频编辑/续拍（别名：happywan / happywan-prime / alibaba/happy-wan/text-to-video）",
    lifecycle: "active",
    asOf: MODEL_CATALOG_AS_OF,
    aliases: ["happywan", "happywan-prime", "alibaba/happy-wan/text-to-video"],
    capabilities: [
      "45s-long-shot",
      "480p-720p-1080p",
      "24fps",
      "70-multimodal-refs",
      "30+-langs-native-audio",
      "video-edit",
      "video-extend",
    ],
  },
  {
    id: "fal-ai/ltx-2.5/text-to-video/fast",
    modality: "video",
    provider: "lightricks",
    licenseTier: "open-weights-community",
    labelEn: "LTX-2.5 Fast · 20s 1440p Multi-Shot / A2V (fal.ai)",
    labelZh: "LTX-2.5 Fast · 20s 1440p 原生多镜头 / 音频生视频（fal.ai）",
    summaryEn: "Lightricks LTX-2.5 Fast: up to 20s 1440p native multi-shot storytelling & Audio-to-Video (A2V) with community open weights (alias: ltx-2.5-fast)",
    summaryZh: "Lightricks LTX-2.5 Fast：最长 20s 1440p 原生多镜头分镜与 Audio-to-Video（音频驱动视频），社区开源权重协议（别名：ltx-2.5-fast）",
    lifecycle: "active",
    asOf: MODEL_CATALOG_AS_OF,
    aliases: ["ltx-2.5-fast", "lightricks/ltx-2.5-fast", "ltx-2.5/fast"],
    localCompatible: true,
    capabilities: [
      "20s",
      "1440p",
      "multi-shot",
      "audio-to-video",
      "native-audio",
      "fast",
      "ltx-2.5",
    ],
  },
  {
    id: "fal-ai/ltx-2.5/text-to-video/pro",
    modality: "video",
    provider: "lightricks",
    licenseTier: "open-weights-community",
    labelEn: "LTX-2.5 Pro · 10s 1440p DFR Fine Detail (fal.ai)",
    labelZh: "LTX-2.5 Pro · 10s 1440p DFR 精细细节（fal.ai）",
    summaryEn: "Lightricks LTX-2.5 Pro: 10s 1440p Detail-Focused Refinement (DFR) fine detail, native multi-shot & Audio-to-Video (alias: ltx-2.5-pro)",
    summaryZh: "Lightricks LTX-2.5 Pro：10s 1440p DFR 精细细节增强、原生多镜头与音频驱动视频（别名：ltx-2.5-pro）",
    lifecycle: "active",
    asOf: MODEL_CATALOG_AS_OF,
    aliases: ["ltx-2.5-pro", "lightricks/ltx-2.5-pro", "ltx-2.5/pro"],
    localCompatible: true,
    capabilities: [
      "10s",
      "1440p",
      "dfr-fine-detail",
      "multi-shot",
      "audio-to-video",
      "native-audio",
      "ltx-2.5",
    ],
  },
  {
    id: "meta/muse-video-2",
    modality: "video",
    provider: "meta",
    licenseTier: "commercial-api",
    labelEn: "Meta Muse Video 2 · $0.08/s 720p 24fps AV",
    labelZh: "Meta Muse Video 2 · $0.08/s 720p 24fps 原生音画",
    summaryEn: "High-value $0.08/s 720p 24fps native audio-video generation",
    summaryZh: "高性价比 $0.08/s，720p 24fps 原生音画同步生成",
    lifecycle: "active",
    asOf: MODEL_CATALOG_AS_OF,
    pricingHint: "$0.08/s",
    capabilities: ["720p", "24fps", "native-audio", "cost-efficient"],
  },
  {
    id: "sand-ai/magi-2/text-to-video",
    modality: "video",
    provider: "sand-ai",
    licenseTier: "commercial-api",
    labelEn: "MAGI-2 · 482B MoE 1080p Native AV",
    labelZh: "MAGI-2 · 482B MoE 1080p 原生音画",
    summaryEn: "Sand.ai MAGI-2 482B MoE 1080p native audio-video backbone",
    summaryZh: "Sand.ai MAGI-2 482B MoE 架构，1080p 原生音画同步生成",
    lifecycle: "active",
    asOf: MODEL_CATALOG_AS_OF,
    capabilities: ["1080p", "482B-MoE", "native-audio"],
  },
  {
    id: "wan3.0-video",
    modality: "video",
    provider: "alibaba",
    licenseTier: "commercial-api",
    labelEn: "Wan 3.0 Video",
    labelZh: "通义万相 Wan 3.0 Video",
    summaryEn: "Alibaba Wan 3.0 multi-shot camera & physical dynamics video model",
    summaryZh: "阿里通义万相 Wan 3.0 视频模型，强物理动态与多镜头控制",
    lifecycle: "active",
    asOf: MODEL_CATALOG_AS_OF,
    capabilities: ["1080p", "multi-shot", "i2v", "t2v"],
  },
  {
    id: "kling-4.5-preview",
    modality: "video",
    provider: "kuaishou",
    licenseTier: "commercial-api",
    labelEn: "Kling 4.5 Preview",
    labelZh: "可灵 Kling 4.5 Preview",
    summaryEn: "Kling 4.5 preview with nuanced human motion & lighting fidelity",
    summaryZh: "可灵 4.5 预览版，精细人物动作与影棚级光影质感",
    lifecycle: "active",
    asOf: MODEL_CATALOG_AS_OF,
    capabilities: ["1080p", "cinema-motion", "i2v", "t2v"],
  },
  {
    id: "MiniMax-H3",
    modality: "video",
    provider: "minimax",
    licenseTier: "commercial-api",
    labelEn: "MiniMax H3",
    labelZh: "MiniMax H3（海螺）",
    summaryEn: "MiniMax H3 expressive character performance & camera continuity",
    summaryZh: "MiniMax H3，高表现力角色表演与连贯镜头运动",
    lifecycle: "active",
    asOf: MODEL_CATALOG_AS_OF,
    capabilities: ["1080p", "character-motion", "i2v", "t2v"],
  },
  {
    id: "fal-ai/veo3.1",
    modality: "video",
    provider: "google",
    licenseTier: "commercial-api",
    labelEn: "Veo 3.1 (fal.ai)",
    labelZh: "Google Veo 3.1（fal.ai）",
    summaryEn: "Google Veo 3.1 cinema lighting, dialogue & native soundscapes",
    summaryZh: "Google Veo 3.1，电影布光、对白口型与原生环境音",
    lifecycle: "active",
    asOf: MODEL_CATALOG_AS_OF,
    capabilities: ["1080p", "native-audio", "cinema"],
  },
  {
    id: "fal-ai/vidu/q3/text-to-video",
    modality: "video",
    provider: "shengshu",
    licenseTier: "commercial-api",
    labelEn: "Vidu Q3 (fal.ai)",
    labelZh: "Vidu Q3（fal.ai）",
    summaryEn: "Vidu Q3 consistent multi-subject anime & commercial storytelling",
    summaryZh: "Vidu Q3，多主体一致性与动漫/广告叙事视频",
    lifecycle: "active",
    asOf: MODEL_CATALOG_AS_OF,
    capabilities: ["1080p", "subject-consistency", "t2v"],
  },
  {
    id: "fal-ai/ltx-2/text-to-video/fast",
    modality: "video",
    provider: "lightricks",
    licenseTier: "open-weights-community",
    labelEn: "LTX-2 Fast (fal.ai)",
    labelZh: "LTX-2 Fast（fal.ai 高速）",
    summaryEn: "Lightricks LTX-2 fast cloud endpoint matching local LTX-2 architecture",
    summaryZh: "Lightricks LTX-2 云端极速版，与本地 LTX-2 开源架构对齐",
    lifecycle: "active",
    asOf: MODEL_CATALOG_AS_OF,
    localCompatible: true,
    capabilities: ["fast", "native-audio", "ltx-2"],
  },

  // ── Video Generation (Legacy & Deprecated) ─────────────────────────────────
  {
    id: "seedance-2.5",
    modality: "video",
    provider: "bytedance",
    licenseTier: "commercial-api",
    labelEn: "Seedance 2.5 (Legacy)",
    labelZh: "Seedance 2.5（旧版）",
    summaryEn: "Previous-generation Seedance model; upgrade to seedance-2.6",
    summaryZh: "上一代 Seedance 模型，建议升级至 seedance-2.6",
    lifecycle: "legacy",
    asOf: MODEL_CATALOG_AS_OF,
    replacement: "seedance-2.6",
    replacements: ["seedance-2.6", "seedance-2.6-flash"],
  },
  {
    id: "sora-2",
    modality: "video",
    provider: "openai",
    licenseTier: "commercial-api",
    labelEn: "Sora 2 (Retired 2026-09-24)",
    labelZh: "Sora 2（已于 2026-09-24 停服）",
    summaryEn: "Retired OpenAI Sora API model; migrate to seedance-2.6 / magi-2.5 / muse-video-2",
    summaryZh: "OpenAI Sora API 已停服，请迁移至 seedance-2.6 / magi-2.5 / muse-video-2",
    lifecycle: "deprecated",
    asOf: MODEL_CATALOG_AS_OF,
    retiredAt: "2026-09-24",
    replacement: "seedance-2.6",
    replacements: SORA_MIGRATION_TARGETS,
    deprecationReasonEn:
      "OpenAI Sora API shut down on 2026-09-24. Migrate to seedance-2.6, sand-ai/magi-2.5/text-to-video, meta/muse-video-2, or sand-ai/magi-2/text-to-video.",
    deprecationReasonZh:
      "OpenAI Sora API 已于 2026-09-24 正式停服，建议迁移至 seedance-2.6、sand-ai/magi-2.5/text-to-video、meta/muse-video-2 或 sand-ai/magi-2/text-to-video。",
  },
  {
    id: "sora-2-pro",
    modality: "video",
    provider: "openai",
    licenseTier: "commercial-api",
    labelEn: "Sora 2 Pro (Retired 2026-09-24)",
    labelZh: "Sora 2 Pro（已于 2026-09-24 停服）",
    summaryEn: "Retired OpenAI Sora API model; migrate to seedance-2.6 / magi-2.5 / muse-video-2",
    summaryZh: "OpenAI Sora API 已停服，请迁移至 seedance-2.6 / magi-2.5 / muse-video-2",
    lifecycle: "deprecated",
    asOf: MODEL_CATALOG_AS_OF,
    retiredAt: "2026-09-24",
    replacement: "seedance-2.6",
    replacements: SORA_MIGRATION_TARGETS,
    deprecationReasonEn:
      "OpenAI Sora API shut down on 2026-09-24. Migrate to seedance-2.6, sand-ai/magi-2.5/text-to-video, meta/muse-video-2, or sand-ai/magi-2/text-to-video.",
    deprecationReasonZh:
      "OpenAI Sora API 已于 2026-09-24 正式停服，建议迁移至 seedance-2.6、sand-ai/magi-2.5/text-to-video、meta/muse-video-2 或 sand-ai/magi-2/text-to-video。",
  },

  // ── Image Generation (2027-01-02 Active Frontline + Legacy) ────────────────
  {
    id: "gpt-image-2",
    modality: "image",
    provider: "openai",
    licenseTier: "commercial-api",
    labelEn: "GPT Image 2 (Default)",
    labelZh: "GPT Image 2（默认主力）",
    summaryEn: "2026–2027 flagship photorealistic & typography-accurate image model",
    summaryZh: "主力写实与精准文字排版生图模型",
    lifecycle: "active",
    asOf: MODEL_CATALOG_AS_OF,
    default: true,
    capabilities: ["photoreal", "typography", "edit"],
  },
  {
    id: "seedream-5-5",
    modality: "image",
    provider: "bytedance",
    licenseTier: "commercial-api",
    labelEn: "Seedream 5.5",
    labelZh: "Seedream 5.5（即梦）",
    summaryEn: "ByteDance Seedream 5.5 commercial aesthetics & bilingual poster text",
    summaryZh: "字节 Seedream 5.5，商业摄影质感与中英海报排版",
    lifecycle: "active",
    asOf: MODEL_CATALOG_AS_OF,
    capabilities: ["commercial", "bilingual-text", "high-res"],
  },
  {
    id: "gemini-nano-banana-3",
    modality: "image",
    provider: "google",
    licenseTier: "commercial-api",
    labelEn: "Gemini Nano Banana 3",
    labelZh: "Gemini Nano Banana 3",
    summaryEn: "Ultra-fast multi-turn creative visual generation & editing",
    summaryZh: "极速多轮视觉生成与角色一致性编辑模型",
    lifecycle: "active",
    asOf: MODEL_CATALOG_AS_OF,
    capabilities: ["fast", "consistent-edit", "multimodal"],
  },
  {
    id: "fal-ai/flux-2-pro",
    modality: "image",
    provider: "bfl",
    licenseTier: "commercial-api",
    labelEn: "FLUX.2 Pro (fal.ai)",
    labelZh: "FLUX.2 Pro（fal.ai）",
    summaryEn: "Black Forest Labs FLUX.2 Pro studio packshots & crisp detail",
    summaryZh: "Black Forest Labs FLUX.2 Pro，棚拍商品图与超高细节还原",
    lifecycle: "active",
    asOf: MODEL_CATALOG_AS_OF,
    capabilities: ["packshot", "studio-lighting", "high-detail"],
  },
  {
    id: "gpt-image-1",
    modality: "image",
    provider: "openai",
    licenseTier: "commercial-api",
    labelEn: "GPT Image 1 (Legacy)",
    labelZh: "GPT Image 1（旧版）",
    summaryEn: "Previous-generation GPT Image model; upgrade to gpt-image-2",
    summaryZh: "上一代生图模型，建议升级至 gpt-image-2",
    lifecycle: "legacy",
    asOf: MODEL_CATALOG_AS_OF,
    replacement: "gpt-image-2",
    replacements: ["gpt-image-2", "seedream-5-5", "fal-ai/flux-2-pro"],
  },

  // ── Text / Script / Structured JSON / Vision (2027-01-02 Active + Legacy) ──
  {
    id: "deepseek-v4-flash",
    modality: "text",
    modalities: ["text", "vision"],
    provider: "deepseek",
    licenseTier: "commercial-api",
    labelEn: "DeepSeek V4 Flash (Default)",
    labelZh: "DeepSeek V4 Flash（默认主力）",
    summaryEn: "Fast, ultra-low-cost OpenAI-compatible text, script & JSON model",
    summaryZh: "高速超低成本 OpenAI 兼容主力模型，擅长文案、分镜与结构化 JSON",
    lifecycle: "active",
    asOf: MODEL_CATALOG_AS_OF,
    default: true,
    capabilities: ["chat", "json", "script", "fast"],
  },
  {
    id: "gpt-5.4-mini",
    modality: "text",
    modalities: ["text", "vision"],
    provider: "openai",
    licenseTier: "commercial-api",
    labelEn: "GPT-5.4 Mini",
    labelZh: "GPT-5.4 Mini",
    summaryEn: "Balanced OpenAI multimodal reasoning, structured JSON & vision QA",
    summaryZh: "OpenAI 均衡主力多模态模型，兼顾结构化输出与视觉质检",
    lifecycle: "active",
    asOf: MODEL_CATALOG_AS_OF,
    capabilities: ["chat", "json", "vision", "reasoning"],
  },
  {
    id: "qwen3.5-flash",
    modality: "text",
    modalities: ["text", "vision"],
    provider: "alibaba",
    licenseTier: "commercial-api",
    labelEn: "Qwen 3.5 Flash",
    labelZh: "通义千问 Qwen 3.5 Flash",
    summaryEn: "High-speed bilingual CN/EN copywriting, translation & multimodal QA",
    summaryZh: "高性价比中英双语文案、本地化翻译与视觉分析",
    lifecycle: "active",
    asOf: MODEL_CATALOG_AS_OF,
    capabilities: ["chat", "json", "vision", "bilingual"],
  },
  {
    id: "deepseek-v4-pro",
    modality: "text",
    modalities: ["text", "vision"],
    provider: "deepseek",
    licenseTier: "commercial-api",
    labelEn: "DeepSeek V4 Pro",
    labelZh: "DeepSeek V4 Pro（深度编剧）",
    summaryEn: "Deep reasoning flagship for complex multi-episode scripts & planning",
    summaryZh: "深度推理旗舰，适合多集短剧大纲与复杂结构化规划",
    lifecycle: "active",
    asOf: MODEL_CATALOG_AS_OF,
    capabilities: ["chat", "json", "reasoning", "long-script"],
  },
  {
    id: "qwen3.5:4b",
    modality: "text",
    modalities: ["text", "vision"],
    provider: "ollama",
    licenseTier: "open-weights-apache2",
    labelEn: "Qwen 3.5 4B (Ollama Local)",
    labelZh: "Qwen 3.5 4B（Ollama 本地免密钥）",
    summaryEn: "Local-first Apache-2.0 Ollama model for zero-API-cost offline text & JSON workflows",
    summaryZh: "Ollama 本地轻量化 Apache-2.0 模型，零 API 费用运行离线文本与 JSON 工作流",
    lifecycle: "active",
    asOf: MODEL_CATALOG_AS_OF,
    localCompatible: true,
    capabilities: ["local", "ollama", "chat", "json", "vision"],
  },
  {
    id: "gpt-4.1-mini",
    modality: "text",
    modalities: ["text", "vision"],
    provider: "openai",
    licenseTier: "commercial-api",
    labelEn: "GPT-4.1 Mini (Legacy)",
    labelZh: "GPT-4.1 Mini（旧版）",
    summaryEn: "Previous-generation mini model; upgrade to deepseek-v4-flash or gpt-5.4-mini",
    summaryZh: "上一代轻量模型，建议升级至 deepseek-v4-flash 或 gpt-5.4-mini",
    lifecycle: "legacy",
    asOf: MODEL_CATALOG_AS_OF,
    replacement: "deepseek-v4-flash",
    replacements: ["deepseek-v4-flash", "gpt-5.4-mini", "qwen3.5-flash"],
  },
  {
    id: "gpt-4.1",
    modality: "text",
    modalities: ["text", "vision"],
    provider: "openai",
    licenseTier: "commercial-api",
    labelEn: "GPT-4.1 (Legacy)",
    labelZh: "GPT-4.1（旧版）",
    summaryEn: "Previous-generation GPT-4.1 model; upgrade to deepseek-v4-pro or gpt-5.4-mini",
    summaryZh: "上一代模型，建议升级至 deepseek-v4-pro 或 gpt-5.4-mini",
    lifecycle: "legacy",
    asOf: MODEL_CATALOG_AS_OF,
    replacement: "deepseek-v4-pro",
    replacements: ["deepseek-v4-pro", "gpt-5.4-mini", "deepseek-v4-flash"],
  },

  // ── Audio TTS & ASR (Active) ───────────────────────────────────────────────
  {
    id: "gpt-4o-mini-tts",
    modality: "tts",
    provider: "openai",
    licenseTier: "commercial-api",
    labelEn: "GPT-4o Mini TTS (Default)",
    labelZh: "GPT-4o Mini TTS（默认）",
    summaryEn: "Expressive multilingual narration and voiceover synthesis",
    summaryZh: "多语种自然旁白与配音合成",
    lifecycle: "active",
    asOf: MODEL_CATALOG_AS_OF,
    default: true,
    capabilities: ["tts", "multilingual"],
  },
  {
    id: "whisper-1",
    modality: "asr",
    provider: "openai",
    licenseTier: "commercial-api",
    labelEn: "Whisper 1 (Default)",
    labelZh: "Whisper 1（默认）",
    summaryEn: "Timestamped multilingual SRT subtitle transcription",
    summaryZh: "多语种带时间轴 SRT 字幕转写",
    lifecycle: "active",
    asOf: MODEL_CATALOG_AS_OF,
    default: true,
    capabilities: ["asr", "srt"],
  },
] as const;

function matchesModality(entry: ModelCatalogEntry, modality: ModelModality): boolean {
  return entry.modality === modality || Boolean(entry.modalities?.includes(modality));
}

export function getModelCatalog(
  modality?: ModelModality,
  options: { includeLegacy?: boolean; includeDeprecated?: boolean } = {}
): ModelCatalogEntry[] {
  const includeLegacy = options.includeLegacy ?? true;
  const includeDeprecated = options.includeDeprecated ?? true;
  return MODEL_CATALOG.filter((entry) => {
    if (modality && !matchesModality(entry, modality)) return false;
    if (entry.lifecycle === "legacy" && !includeLegacy) return false;
    if (entry.lifecycle === "deprecated" && !includeDeprecated) return false;
    return true;
  });
}

export function getActiveModelOptions(modality: ModelModality): NodeParamOption[] {
  const entries = getModelCatalog(modality, { includeLegacy: false, includeDeprecated: false });
  // Put modality's configured default first when shared across text/vision
  const defaultId = DEFAULT_MODELS[modality];
  const sorted = [...entries].sort((a, b) => {
    if (a.id === defaultId && b.id !== defaultId) return -1;
    if (b.id === defaultId && a.id !== defaultId) return 1;
    return 0;
  });
  return sorted.map((entry) => ({
    value: entry.id,
    labelEn: entry.labelEn,
    labelZh: entry.labelZh,
  }));
}

function normalizeModelId(raw: string): string {
  return raw.trim().toLowerCase();
}

export function findModelEntry(modelId: unknown): ModelCatalogEntry | undefined {
  if (typeof modelId !== "string") return undefined;
  const trimmed = modelId.trim();
  if (!trimmed) return undefined;
  const exact = MODEL_CATALOG.find((e) => e.id === trimmed);
  if (exact) return exact;
  const lower = normalizeModelId(trimmed);
  const ci = MODEL_CATALOG.find(
    (e) =>
      normalizeModelId(e.id) === lower ||
      Boolean(e.aliases?.some((alias) => normalizeModelId(alias) === lower))
  );
  if (ci) return ci;
  // Also recognize provider-prefixed or version-pinned retired Sora IDs (e.g. openai/sora-2, sora-2-2025-10-06)
  const stripped = lower.replace(/^(?:openai|azure|fal-ai)\//, "");
  if (stripped === "sora-2-pro" || stripped.startsWith("sora-2-pro-") || stripped.startsWith("sora-2-pro@")) {
    return MODEL_CATALOG.find((e) => e.id === "sora-2-pro");
  }
  if (stripped === "sora-2" || stripped.startsWith("sora-2-") || stripped.startsWith("sora-2@")) {
    return MODEL_CATALOG.find((e) => e.id === "sora-2");
  }
  return undefined;
}

/**
 * Resolves the commercial license tier for any model ID or local checkpoint filename.
 * Catalog matches take precedence; well-known open-weight checkpoints map cleanly;
 * unregistered custom IDs resolve conservatively to `"unknown"`.
 */
export function resolveModelLicenseTier(modelId: unknown): ModelLicenseTier {
  const entry = findModelEntry(modelId);
  if (entry) return entry.licenseTier;
  if (typeof modelId !== "string" || !modelId.trim()) return "unknown";
  const lower = modelId.trim().toLowerCase();
  if (/(?:^|\/|_)ltx[-_]?2(?:\.5)?(?:[-_/.]|$)/.test(lower) || lower.includes("flux-dev") || lower.includes("gemma-3")) {
    return "open-weights-community";
  }
  if (/(?:^|\/|_)wan[-_]?2\.[1-9]|^qwen|umt5|whisper|apache/.test(lower)) {
    return "open-weights-apache2";
  }
  return "unknown";
}

export function checkModelDeprecation(modelId: unknown): DeprecatedModelNotice | null {
  if (typeof modelId !== "string" || !modelId.trim()) return null;
  const entry = findModelEntry(modelId);
  if (!entry || entry.lifecycle !== "deprecated") return null;
  const retiredAt = entry.retiredAt ?? "2026-09-24";
  const replacements = entry.replacements ?? (entry.replacement ? [entry.replacement] : SORA_MIGRATION_TARGETS);
  const replacement = entry.replacement ?? replacements[0] ?? DEFAULT_MODELS.video;
  const message =
    entry.deprecationReasonEn ??
    `Model "${modelId.trim()}" was retired on ${retiredAt}. Migrate to ${replacements.join(", ")}.`;
  const messageZh =
    entry.deprecationReasonZh ??
    `模型「${modelId.trim()}」已于 ${retiredAt} 停服，建议迁移至 ${replacements.join("、")}。`;
  return {
    modelId: modelId.trim(),
    matchedId: entry.id,
    lifecycle: "deprecated",
    retiredAt,
    replacement,
    replacements,
    message: `Retired model "${modelId.trim()}": ${message}`,
    messageZh: `已停服模型「${modelId.trim()}」：${messageZh}`,
  };
}

export function assertModelNotDeprecated(modelId: unknown): void {
  const notice = checkModelDeprecation(modelId);
  if (notice) {
    throw new DeprecatedModelError(notice);
  }
}

export function inspectWorkflowModels(workflow: WorkflowDocument): {
  deprecated: WorkflowModelFinding[];
  legacy: WorkflowModelFinding[];
} {
  const deprecated: WorkflowModelFinding[] = [];
  const legacy: WorkflowModelFinding[] = [];
  if (!workflow || !Array.isArray(workflow.nodes)) {
    return { deprecated, legacy };
  }
  for (const node of workflow.nodes) {
    if (node.disabled || !node.params || typeof node.params !== "object") continue;
    const rawModel = node.params.model;
    if (typeof rawModel !== "string" || !rawModel.trim()) continue;
    const notice = checkModelDeprecation(rawModel);
    if (notice) {
      deprecated.push({
        nodeId: node.id,
        nodeType: node.type,
        modelId: notice.modelId,
        lifecycle: "deprecated",
        retiredAt: notice.retiredAt,
        replacement: notice.replacement,
        replacements: notice.replacements,
        message: `Node "${node.id}" (${node.type}) uses retired model "${notice.modelId}". ${notice.message}`,
        messageZh: `节点「${node.id}」(${node.type}) 使用了已停服模型「${notice.modelId}」。${notice.messageZh}`,
      });
      continue;
    }
    const entry = findModelEntry(rawModel);
    if (entry && entry.lifecycle === "legacy") {
      const replacement = entry.replacement ?? DEFAULT_MODELS[entry.modality];
      legacy.push({
        nodeId: node.id,
        nodeType: node.type,
        modelId: rawModel.trim(),
        lifecycle: "legacy",
        replacement,
        replacements: entry.replacements ?? [replacement],
        message: `Node "${node.id}" (${node.type}) uses legacy model "${rawModel.trim()}". Recommended upgrade: ${replacement}.`,
        messageZh: `节点「${node.id}」(${node.type}) 使用旧版模型「${rawModel.trim()}」，建议升级至 ${replacement}。`,
      });
    }
  }
  return { deprecated, legacy };
}
