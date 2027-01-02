/** Browser-safe inspection. No endpoint is contacted by validation or dry-run. */
import type { ModelLicenseTier } from "../nodes/model-catalog.js";

type Dict = Record<string, unknown>;
export type ComfyPrompt = Record<string, { class_type: string; inputs: Dict }>;
export interface ComfyReport {
  format: "api" | "editor";
  nodeCount: number;
  requiredNodes: string[];
  requiredModels: string[];
  missingNodes: string[];
  missingModels: string[];
  uncheckedModels: string[];
  inventoryChecked: boolean;
  issues: string[];
  ready: boolean;
}

export type ComfyPresetId =
  | "default"
  | "ltx-2.5-multi-shot-av"
  | "ltx-2-4k-50fps-av"
  | "wan-2.6-local";

export interface ComfyWorkflowPreset {
  id: ComfyPresetId;
  labelEn: string;
  labelZh: string;
  summaryEn: string;
  summaryZh: string;
  resolution: string;
  fps: number;
  nativeAudio: boolean;
  vramHint: string;
  licenseTier: ModelLicenseTier;
  prompt: ComfyPrompt;
  sampleObjectInfo: Dict;
}

export const DEFAULT_COMFY_PROMPT: ComfyPrompt = {
  "1": { class_type: "LoadImage", inputs: { image: "contact-sheet.png" } },
  "2": { class_type: "ImageScale", inputs: {
    image: ["1", 0], upscale_method: "lanczos", width: 1280, height: 720, crop: "disabled",
  } },
  "3": { class_type: "SaveImage", inputs: { images: ["2", 0], filename_prefix: "NodeReel" } },
};

export const LTX25_MULTI_SHOT_AV_PROMPT: ComfyPrompt = {
  "1": {
    class_type: "CheckpointLoaderSimple",
    inputs: { ckpt_name: "ltx-2.5-19b-dev-fp8.safetensors" },
  },
  "2": {
    class_type: "CLIPLoader",
    inputs: { clip_name: "gemma-3-12b-it-fp8.safetensors", type: "ltxv" },
  },
  "3": {
    class_type: "CLIPTextEncode",
    inputs: {
      clip: ["2", 0],
      text: "[Shot 1 0-6s] Wide 1440p establishing pan over misty glass conservatory at dawn; [Shot 2 6-13s] Close-up pour-over coffee steam synchronized to gentle acoustic guitar; [Shot 3 13-20s] Warm tabletop hero push-in with ambient cafe chatter",
    },
  },
  "4": {
    class_type: "CLIPTextEncode",
    inputs: {
      clip: ["2", 0],
      text: "blurry, abrupt flicker, mismatched lighting across cuts, distorted audio, watermark",
    },
  },
  "5": {
    class_type: "EmptyLTXVLatentVideo",
    inputs: { width: 2560, height: 1440, length: 481, batch_size: 1 },
  },
  "6": {
    class_type: "LTXVEmptyLatentAudio",
    inputs: { frames_number: 481, frame_rate: 24, batch_size: 1 },
  },
  "7": {
    class_type: "LTXVMultiShotConditioning",
    inputs: {
      positive: ["3", 0],
      negative: ["4", 0],
      frame_rate: 24,
      shot_boundaries: "0,144,312,481",
      audio_to_video: true,
    },
  },
  "8": {
    class_type: "LTXVConcatAVLatent",
    inputs: { video_latent: ["5", 0], audio_latent: ["6", 0] },
  },
  "9": {
    class_type: "KSampler",
    inputs: {
      model: ["1", 0],
      positive: ["7", 0],
      negative: ["7", 1],
      latent_image: ["8", 0],
      seed: 20270102,
      steps: 28,
      cfg: 3.2,
      sampler_name: "euler",
      scheduler: "simple",
      denoise: 1.0,
    },
  },
  "10": {
    class_type: "LTXVSeparateAVLatent",
    inputs: { av_latent: ["9", 0] },
  },
  "11": {
    class_type: "VAEDecode",
    inputs: { samples: ["10", 0], vae: ["1", 2] },
  },
  "12": {
    class_type: "LTXVAudioVAEDecode",
    inputs: { samples: ["10", 1], audio_vae: ["1", 2] },
  },
  "13": {
    class_type: "CreateVideo",
    inputs: { images: ["11", 0], audio: ["12", 0], fps: 24 },
  },
  "14": {
    class_type: "SaveVideo",
    inputs: {
      video: ["13", 0],
      filename_prefix: "NodeReel_LTX25_MultiShot_1440p",
      format: "mp4",
      codec: "h264",
    },
  },
};

export const LTX2_4K_50FPS_AV_PROMPT: ComfyPrompt = {
  "1": {
    class_type: "CheckpointLoaderSimple",
    inputs: { ckpt_name: "ltx-2-19b-dev-fp8.safetensors" },
  },
  "2": {
    class_type: "CLIPLoader",
    inputs: { clip_name: "gemma-3-12b-it-fp8.safetensors", type: "ltxv" },
  },
  "3": {
    class_type: "CLIPTextEncode",
    inputs: {
      clip: ["2", 0],
      text: "Cinematic 4K 50fps tracking shot through rain-soaked Tokyo neon alley, synchronized rain ambience and distant footsteps",
    },
  },
  "4": {
    class_type: "CLIPTextEncode",
    inputs: {
      clip: ["2", 0],
      text: "blurry, jitter, low contrast, distorted audio, watermark",
    },
  },
  "5": {
    class_type: "EmptyLTXVLatentVideo",
    inputs: { width: 3840, height: 2160, length: 251, batch_size: 1 },
  },
  "6": {
    class_type: "LTXVEmptyLatentAudio",
    inputs: { frames_number: 251, frame_rate: 50, batch_size: 1 },
  },
  "7": {
    class_type: "LTXVConcatAVLatent",
    inputs: { video_latent: ["5", 0], audio_latent: ["6", 0] },
  },
  "8": {
    class_type: "KSampler",
    inputs: {
      model: ["1", 0],
      positive: ["3", 0],
      negative: ["4", 0],
      latent_image: ["7", 0],
      seed: 20261231,
      steps: 25,
      cfg: 3.0,
      sampler_name: "euler",
      scheduler: "simple",
      denoise: 1.0,
    },
  },
  "9": {
    class_type: "LTXVSeparateAVLatent",
    inputs: { av_latent: ["8", 0] },
  },
  "10": {
    class_type: "VAEDecode",
    inputs: { samples: ["9", 0], vae: ["1", 2] },
  },
  "11": {
    class_type: "LTXVAudioVAEDecode",
    inputs: { samples: ["9", 1], audio_vae: ["1", 2] },
  },
  "12": {
    class_type: "CreateVideo",
    inputs: { images: ["10", 0], audio: ["11", 0], fps: 50 },
  },
  "13": {
    class_type: "SaveVideo",
    inputs: {
      video: ["12", 0],
      filename_prefix: "NodeReel_LTX2_4K50",
      format: "mp4",
      codec: "h264",
    },
  },
};

export const WAN26_LOCAL_PROMPT: ComfyPrompt = {
  "1": {
    class_type: "UNETLoader",
    inputs: {
      unet_name: "wan2.6_t2v_14B_fp8_e4m3fn.safetensors",
      weight_dtype: "fp8_e4m3fn",
    },
  },
  "2": {
    class_type: "CLIPLoader",
    inputs: {
      clip_name: "umt5_xxl_fp8_e4m3fn_scaled.safetensors",
      type: "wan",
    },
  },
  "3": {
    class_type: "VAELoader",
    inputs: { vae_name: "wan_2.6_vae.safetensors" },
  },
  "4": {
    class_type: "CLIPTextEncode",
    inputs: {
      clip: ["2", 0],
      text: "Studio tabletop macro shot of a matte titanium kettle pouring coffee under warm rim lighting, smooth slow dolly-in",
    },
  },
  "5": {
    class_type: "CLIPTextEncode",
    inputs: {
      clip: ["2", 0],
      text: "blurry, flickering, static frame, artifacts, watermark",
    },
  },
  "6": {
    class_type: "EmptyWanLatentVideo",
    inputs: { width: 1280, height: 720, length: 121, batch_size: 1 },
  },
  "7": {
    class_type: "KSampler",
    inputs: {
      model: ["1", 0],
      positive: ["4", 0],
      negative: ["5", 0],
      latent_image: ["6", 0],
      seed: 20261231,
      steps: 30,
      cfg: 5.0,
      sampler_name: "uni_pc",
      scheduler: "simple",
      denoise: 1.0,
    },
  },
  "8": {
    class_type: "VAEDecode",
    inputs: { samples: ["7", 0], vae: ["3", 0] },
  },
  "9": {
    class_type: "CreateVideo",
    inputs: { images: ["8", 0], fps: 24 },
  },
  "10": {
    class_type: "SaveVideo",
    inputs: {
      video: ["9", 0],
      filename_prefix: "NodeReel_Wan26",
      format: "mp4",
      codec: "h264",
    },
  },
};

export const COMFY_WORKFLOW_PRESETS: readonly ComfyWorkflowPreset[] = [
  {
    id: "default",
    labelEn: "Contact Sheet Scale (Default / Custom JSON)",
    labelZh: "默认参考图缩放 / 自定义 JSON",
    summaryEn: "Key-free 3-node LoadImage -> ImageScale -> SaveImage bridge",
    summaryZh: "免模型 3 节点参考图缩放与离线打包模板",
    resolution: "1280×720",
    fps: 24,
    nativeAudio: false,
    vramHint: "CPU / any GPU",
    licenseTier: "local-original",
    prompt: DEFAULT_COMFY_PROMPT,
    sampleObjectInfo: {
      LoadImage: {},
      ImageScale: {},
      SaveImage: {},
    },
  },
  {
    id: "ltx-2.5-multi-shot-av",
    labelEn: "LTX-2.5 Multi-Shot Audio-Video Local",
    labelZh: "LTX-2.5 Multi-Shot Audio-Video Local（1440p 20s 多镜头原生音画）",
    summaryEn: "Joint audio-video 2560×1440 @ 24fps (up to 20s) local ComfyUI workflow with LTX-2.5 19B FP8, native multi-shot conditioning & Audio-to-Video (A2V)",
    summaryZh: "本地开源 LTX-2.5 19B FP8 1440p 20s 原生多镜头与 Audio-to-Video（音频生视频）联合预检模板",
    resolution: "2560×1440",
    fps: 24,
    nativeAudio: true,
    vramHint: "24GB+ VRAM (fp8)",
    licenseTier: "open-weights-community",
    prompt: LTX25_MULTI_SHOT_AV_PROMPT,
    sampleObjectInfo: {
      CheckpointLoaderSimple: {
        input: { required: { ckpt_name: [["ltx-2.5-19b-dev-fp8.safetensors"]] } },
      },
      CLIPLoader: {
        input: { required: { clip_name: [["gemma-3-12b-it-fp8.safetensors"]], type: [["ltxv"]] } },
      },
      CLIPTextEncode: {},
      EmptyLTXVLatentVideo: {},
      LTXVEmptyLatentAudio: {},
      LTXVMultiShotConditioning: {},
      LTXVConcatAVLatent: {},
      KSampler: {},
      LTXVSeparateAVLatent: {},
      VAEDecode: {},
      LTXVAudioVAEDecode: {},
      CreateVideo: {},
      SaveVideo: {},
    },
  },
  {
    id: "ltx-2-4k-50fps-av",
    labelEn: "LTX-2 (4K 50fps Audio-Video Local)",
    labelZh: "LTX-2 (4K 50fps Audio-Video Local · 原生音画)",
    summaryEn: "Joint audio-video 3840×2160 @ 50fps local ComfyUI workflow with LTX-2 19B FP8 + Gemma 3 12B text encoder",
    summaryZh: "本地开源 LTX-2 19B FP8 4K 50fps 原生音画联合生成预检模板（含音频潜空间拼接与解码）",
    resolution: "3840×2160",
    fps: 50,
    nativeAudio: true,
    vramHint: "24GB+ VRAM (fp8)",
    licenseTier: "open-weights-community",
    prompt: LTX2_4K_50FPS_AV_PROMPT,
    sampleObjectInfo: {
      CheckpointLoaderSimple: {
        input: { required: { ckpt_name: [["ltx-2-19b-dev-fp8.safetensors"]] } },
      },
      CLIPLoader: {
        input: { required: { clip_name: [["gemma-3-12b-it-fp8.safetensors"]], type: [["ltxv"]] } },
      },
      CLIPTextEncode: {},
      EmptyLTXVLatentVideo: {},
      LTXVEmptyLatentAudio: {},
      LTXVConcatAVLatent: {},
      KSampler: {},
      LTXVSeparateAVLatent: {},
      VAEDecode: {},
      LTXVAudioVAEDecode: {},
      CreateVideo: {},
      SaveVideo: {},
    },
  },
  {
    id: "wan-2.6-local",
    labelEn: "Wan 2.6+ Local",
    labelZh: "Wan 2.6+ Local（本地视频生成）",
    summaryEn: "Local open-weights Wan 2.6+ 14B FP8 720p 24fps ComfyUI text-to-video preflight template",
    summaryZh: "本地开源 Wan 2.6+ 14B FP8 720p 24fps 文生视频 ComfyUI 预检模板",
    resolution: "1280×720",
    fps: 24,
    nativeAudio: false,
    vramHint: "16GB+ VRAM (fp8)",
    licenseTier: "open-weights-apache2",
    prompt: WAN26_LOCAL_PROMPT,
    sampleObjectInfo: {
      UNETLoader: {
        input: { required: { unet_name: [["wan2.6_t2v_14B_fp8_e4m3fn.safetensors"]], weight_dtype: [["fp8_e4m3fn"]] } },
      },
      CLIPLoader: {
        input: { required: { clip_name: [["umt5_xxl_fp8_e4m3fn_scaled.safetensors"]], type: [["wan"]] } },
      },
      VAELoader: {
        input: { required: { vae_name: [["wan_2.6_vae.safetensors"]] } },
      },
      CLIPTextEncode: {},
      EmptyWanLatentVideo: {},
      KSampler: {},
      VAEDecode: {},
      CreateVideo: {},
      SaveVideo: {},
    },
  },
] as const;

export function getComfyWorkflowPreset(id: string): ComfyWorkflowPreset | undefined {
  return COMFY_WORKFLOW_PRESETS.find((preset) => preset.id === id);
}

export function isObject(value: unknown): value is Dict {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

function documentObject(input: unknown, name: string): Dict {
  let value = input;
  if (typeof input === "string") {
    if (input.length > 4_194_304) throw new Error(`${name} exceeds 4 MiB.`);
    try { value = JSON.parse(input); } catch { throw new Error(`Supply valid ${name} JSON.`); }
  }
  if (!isObject(value)) throw new Error(`Supply a ${name} JSON object.`);
  return value;
}

const modelKey = /^(?:ckpt_name|checkpoint|unet_name|vae_name|lora_name|clip_name\d*|control_net_name|model_name|diffusion_model|style_model_name|clip_vision|upscale_model_name)$/;
const modelFile = /\.(?:safetensors|ckpt|pt|pth|bin|gguf|onnx)$/i;
const safeId = /^(?!__proto__$|constructor$|prototype$)[a-zA-Z0-9_.:-]{1,100}$/;
const OUTPUT_NODE_CLASSES = new Set([
  "SaveImage",
  "PreviewImage",
  "SaveVideo",
  "VHS_VideoCombine",
  "SaveAnimatedWEBP",
]);
const sorted = (values: string[]) => [...new Set(values)].sort();

export function inspectComfyWorkflow(raw: unknown, objectInfo?: unknown): {
  workflow: Dict; prompt?: ComfyPrompt; report: ComfyReport;
} {
  const document = documentObject(raw, "ComfyUI workflow");
  const api = isObject(document.prompt) ? document.prompt : document;
  const editor = Array.isArray(api.nodes);
  const graph: ComfyPrompt = Object.create(null);
  const issues: string[] = [];
  const refs = new Map<string, string[]>();
  const models: Array<{ type: string; field: string; value: string }> = [];
  const add = (id: string, type: unknown, inputs: unknown) => {
    if (!safeId.test(id) || Object.hasOwn(graph, id) || typeof type !== "string" || !type.trim() || !isObject(inputs)) {
      throw new Error("Each ComfyUI node needs a unique ID, class and input object.");
    }
    graph[id] = { class_type: type, inputs };
    refs.set(id, []);
    for (const [field, value] of Object.entries(inputs)) {
      if (typeof value === "string" && (modelKey.test(field) || modelFile.test(value)) && value !== "none") {
        models.push({ type, field, value });
      }
      if (Array.isArray(value)) {
        if (value.length !== 2 || !safeId.test(String(value[0])) || !Number.isSafeInteger(value[1]) || value[1] < 0) {
          issues.push(`Invalid connection on ${id}.${field}`);
        } else refs.get(id)!.push(String(value[0]));
      }
    }
  };
  if (editor) {
    for (const node of api.nodes as unknown[]) {
      if (!isObject(node) || (typeof node.id !== "string" && typeof node.id !== "number")) {
        throw new Error("Invalid ComfyUI editor node.");
      }
      add(String(node.id), node.type, {});
      if (Array.isArray(node.widgets_values)) {
        for (const value of node.widgets_values) {
          if (typeof value === "string" && modelFile.test(value)) models.push({ type: String(node.type), field: "", value });
        }
      }
    }
    if (Array.isArray(api.links)) for (const link of api.links) {
      const from = Array.isArray(link) ? link[1] : isObject(link) ? link.origin_id : undefined;
      const to = Array.isArray(link) ? link[3] : isObject(link) ? link.target_id : undefined;
      if (refs.has(String(to))) refs.get(String(to))!.push(String(from));
      else issues.push("Invalid editor connection.");
    }
    issues.push("Export the workflow in API format before queueing.");
  } else {
    for (const [id, node] of Object.entries(api)) {
      if (!isObject(node)) throw new Error("Expected a ComfyUI node map in API format.");
      add(id, node.class_type, node.inputs);
    }
  }
  if (!refs.size || refs.size > 1024) throw new Error("Choose a workflow with 1–1024 nodes.");
  const stack = new Set<string>(), seen = new Set<string>();
  const visit = (id: string) => {
    if (seen.has(id)) return;
    if (!refs.has(id)) { issues.push(`Missing connected node ${id}.`); return; }
    if (stack.has(id)) { issues.push(`Connection cycle at node ${id}.`); return; }
    stack.add(id);
    for (const upstream of refs.get(id)!) visit(upstream);
    stack.delete(id);
    seen.add(id);
  };
  for (const id of refs.keys()) visit(id);
  const requiredNodes = sorted(Object.values(graph).map(node => node.class_type));
  const catalog = objectInfo === undefined || objectInfo === "" ? null : documentObject(objectInfo, "object_info");
  const missingNodes = catalog ? requiredNodes.filter(type => !Object.hasOwn(catalog, type) || !isObject(catalog[type])) : [];
  const missingModels: string[] = [], uncheckedModels: string[] = [];
  for (const { type, field, value } of models) {
    const entry = catalog?.[type];
    const input = isObject(entry) && isObject(entry.input) ? entry.input : {};
    const fields = { ...(isObject(input.required) ? input.required : {}), ...(isObject(input.optional) ? input.optional : {}) };
    const choices = (field ? [fields[field]] : Object.values(fields)).flatMap(spec => {
      if (!Array.isArray(spec)) return [];
      if (Array.isArray(spec[0])) return [spec[0]];
      if (isObject(spec[1]) && Array.isArray(spec[1].options)) return [spec[1].options];
      return [];
    });
    if (!choices.length) uncheckedModels.push(value);
    else if (!choices.some(list => list.includes(value))) missingModels.push(value);
  }
  if (catalog && !editor) {
    for (const [id, { class_type, inputs }] of Object.entries(graph)) {
      const spec = catalog[class_type];
      const required = isObject(spec) && isObject(spec.input) && isObject(spec.input.required) ? spec.input.required : {};
      for (const field of Object.keys(required)) if (!Object.hasOwn(inputs, field)) issues.push(`Missing input ${id}.${field}.`);
    }
  }
  if (!requiredNodes.some(name => OUTPUT_NODE_CLASSES.has(name))) {
    issues.push("Connect a SaveImage, PreviewImage, or SaveVideo node.");
  }
  return {
    workflow: editor ? api : graph, prompt: editor ? undefined : graph,
    report: {
      format: editor ? "editor" : "api", nodeCount: refs.size, requiredNodes,
      requiredModels: sorted(models.map(model => model.value)), missingNodes,
      missingModels: sorted(missingModels), uncheckedModels: sorted(uncheckedModels), inventoryChecked: !!catalog,
      issues: sorted(issues),
      ready: Boolean(catalog && !issues.length && !missingModels.length && !missingNodes.length && !uncheckedModels.length),
    },
  };
}
