/** Browser-safe templates synchronized with templates/*.nodereel.json. */
import { PODCAST_CHAPTER_TEMPLATE, SOCIAL_PACK_TEMPLATE, COMFY_BRIDGE_TEMPLATE } from "./delivery.js";
export { PODCAST_CHAPTER_TEMPLATE, SOCIAL_PACK_TEMPLATE, COMFY_BRIDGE_TEMPLATE };
import type { WorkflowDocument } from "../types/graph.js";

export const LOCAL_DELIVERY_TEMPLATE: WorkflowDocument = {
  "id": "local-delivery",
  "name": "Local delivery",
  "description": "Trim a two-second test clip and save master.mp4 and delivery.zip. Choose Media Input to use your own video.",
  "schemaVersion": "1.0",
  "version": "1",
  "nodes": [
    {
      "id": "src",
      "type": "input.media",
      "params": {
        "filePath": "sample://local-delivery"
      },
      "position": {
        "x": 0,
        "y": 120
      }
    },
    {
      "id": "trim",
      "type": "video.trim",
      "params": {
        "startSec": 0,
        "endSec": 1
      },
      "position": {
        "x": 320,
        "y": 0
      }
    },
    {
      "id": "probe",
      "type": "video.probe",
      "params": {},
      "position": {
        "x": 320,
        "y": 330
      }
    },
    {
      "id": "save",
      "type": "output.save_asset",
      "params": {
        "filename": "master.mp4"
      },
      "position": {
        "x": 640,
        "y": 0
      }
    },
    {
      "id": "zip",
      "type": "output.zip_bundle",
      "params": {
        "bundleName": "delivery.zip"
      },
      "position": {
        "x": 640,
        "y": 330
      }
    }
  ],
  "edges": [
    {
      "id": "edge-1",
      "source": "src",
      "sourcePort": "video",
      "target": "trim",
      "targetPort": "video"
    },
    {
      "id": "edge-2",
      "source": "src",
      "sourcePort": "video",
      "target": "probe",
      "targetPort": "media"
    },
    {
      "id": "edge-3",
      "source": "trim",
      "sourcePort": "video",
      "target": "save",
      "targetPort": "asset"
    },
    {
      "id": "edge-4",
      "source": "trim",
      "sourcePort": "video",
      "target": "zip",
      "targetPort": "assets"
    },
    {
      "id": "edge-5",
      "source": "probe",
      "sourcePort": "info",
      "target": "zip",
      "targetPort": "manifest"
    }
  ],
  "nameZh": "本地交付",
  "descriptionZh": "截取两秒测试片的首秒，保存 master.mp4 和 delivery.zip。选择素材输入节点可换成自己的视频。",
  "tags": [
    "local",
    "ffmpeg",
    "delivery"
  ]
};

export const AI_SHORT_DRAMA_TEMPLATE: WorkflowDocument = {
  id: "ai-short-drama",
  name: "AI Short-Drama Pipeline",
  nameZh: "AI 短剧工业化流水线",
  description:
    "Premise → AI Script & Shot List → Keyframe Art + Motion Clip + TTS Voiceover + LUFS Mastering → Burned Captions → Shot Manifest v1.0 + DaVinci Resolve FCPXML v1.10 + ZIP Bundle.",
  descriptionZh:
    "一句话创意 → 多镜头分镜编剧 → 关键帧生图 + 视频生成 + 配音与响度对齐 → 硬字幕烧录 → shot-manifest v1.0 + DaVinci Resolve FCPXML v1.10 一键导出。",
  version: "1.0.0",
  schemaVersion: "1.0",
  tags: ["short-drama", "ai-video", "fcpxml", "shot-manifest", "byok"],
  viewport: { x: 40, y: 40, zoom: 0.85 },
  batchSampleCsv:
    "episode,premise,tone\nEP01,Midnight ramen chef discovers a time-looping cassette in Neo-Tokyo,neo-noir 35mm anamorphic\nEP02,Rooftop courier intercepts a glowing memory chip during monsoon rain,cyber-tokyo tungsten teal\nEP03,Clockmaker repairs a pocket watch that rewinds 30 seconds of regret,warm amber kodak 2383",
  batchSampleVariants: [
    { id: "cinematic_16_9", label: "16:9 Cinema", overrides: { aspect: "16:9", aspectRatio: "16:9" } },
    { id: "vertical_9_16", label: "9:16 Drama", overrides: { aspect: "9:16", aspectRatio: "9:16" } },
  ],
  nodes: [
    {
      id: "premise_in",
      type: "input.text",
      label: "Episode Premise",
      position: { x: 60, y: 240 },
      params: {
        text: "Midnight ramen chef discovers a time-looping cassette tape in rain-soaked Shinjuku.",
      },
    },
    {
      id: "script_gen",
      type: "llm.script_writer",
      label: "Drama Script & Shots",
      position: { x: 370, y: 240 },
      params: {
        provider: "openai",
        model: "deepseek-v4-flash",
        shotCount: 4,
        tone: "neo-noir cinematic 35mm anamorphic",
      },
    },
    {
      id: "prompt_polish",
      type: "prompt.expand",
      label: "Cinema Prompt Polish",
      position: { x: 700, y: 80 },
      params: {
        provider: "openai",
        model: "deepseek-v4-flash",
        style: "neo-noir 35mm anamorphic, rain bokeh, tungsten amber rim light",
        camera: "35mm T1.5 slow dolly-in",
      },
    },
    {
      id: "keyframe_art",
      type: "image.generate",
      label: "Hero Keyframe",
      position: { x: 1020, y: 80 },
      params: {
        provider: "openai",
        model: "gpt-image-2",
        aspect: "16:9",
        seed: 2049,
      },
    },
    {
      id: "shot_video",
      type: "video.generate",
      label: "Animate Hero Shot",
      position: { x: 1340, y: 80 },
      params: {
        provider: "openai",
        model: "seedance-2.6",
        durationSec: 5,
        fps: 24,
        cameraMotion: "cinematic slow dolly-in",
      },
    },
    {
      id: "voice_tts",
      type: "tts.synthesize",
      label: "Narrator Voiceover",
      position: { x: 700, y: 390 },
      params: {
        provider: "openai",
        model: "gpt-4o-mini-tts",
        voice: "onyx",
        language: "en-US",
        speed: 1.0,
      },
    },
    {
      id: "audio_lufs",
      type: "audio.normalize_lufs",
      label: "Master -14 LUFS",
      position: { x: 1020, y: 390 },
      params: { targetLufs: -14, truePeakDb: -1.5 },
    },
    {
      id: "asr_subs",
      type: "asr.transcribe",
      label: "Timecoded Subtitles",
      position: { x: 1340, y: 390 },
      params: { provider: "openai", model: "whisper-1", language: "en" },
    },
    {
      id: "burn_captions",
      type: "video.burn_subtitles",
      label: "Burn Cinema Captions",
      position: { x: 1680, y: 120 },
      params: { fontSize: 42, marginBottom: 88, stylePreset: "cinema_gold" },
    },
    {
      id: "shot_manifest",
      type: "ecosystem.shot_manifest",
      label: "Shot Manifest v1.0",
      position: { x: 1680, y: 360 },
      params: { title: "Midnight Cassette EP01", fps: 24, aspectRatio: "16:9" },
    },
    {
      id: "fcpxml_out",
      type: "ecosystem.cutbridge_fcpxml",
      label: "DaVinci FCPXML v1.10",
      position: { x: 2010, y: 360 },
      params: { projectTitle: "Midnight_Cassette_EP01" },
    },
    {
      id: "deliverable_zip",
      type: "output.zip_bundle",
      label: "Export Master Bundle",
      position: { x: 2330, y: 230 },
      params: { bundleName: "short-drama-ep01-master.zip" },
    },
  ],
  edges: [
    { id: "e1", source: "premise_in", sourcePort: "text", target: "script_gen", targetPort: "premise" },
    { id: "e2", source: "script_gen", sourcePort: "script", target: "prompt_polish", targetPort: "brief" },
    { id: "e3", source: "prompt_polish", sourcePort: "prompt", target: "keyframe_art", targetPort: "prompt" },
    { id: "e4", source: "keyframe_art", sourcePort: "image", target: "shot_video", targetPort: "keyframe" },
    { id: "e5", source: "prompt_polish", sourcePort: "prompt", target: "shot_video", targetPort: "prompt" },
    { id: "e6", source: "script_gen", sourcePort: "script", target: "voice_tts", targetPort: "text" },
    { id: "e7", source: "voice_tts", sourcePort: "audio", target: "audio_lufs", targetPort: "audio" },
    { id: "e8", source: "audio_lufs", sourcePort: "audio", target: "asr_subs", targetPort: "audio" },
    { id: "e9", source: "shot_video", sourcePort: "video", target: "burn_captions", targetPort: "video" },
    { id: "e10", source: "asr_subs", sourcePort: "subtitle", target: "burn_captions", targetPort: "subtitle" },
    { id: "e11", source: "script_gen", sourcePort: "shots", target: "shot_manifest", targetPort: "shots" },
    { id: "e12", source: "shot_video", sourcePort: "video", target: "shot_manifest", targetPort: "video" },
    { id: "e13", source: "asr_subs", sourcePort: "subtitle", target: "shot_manifest", targetPort: "subtitle" },
    { id: "e14", source: "shot_manifest", sourcePort: "manifest", target: "fcpxml_out", targetPort: "manifest" },
    { id: "e15", source: "burn_captions", sourcePort: "video", target: "deliverable_zip", targetPort: "assets" },
    { id: "e16", source: "fcpxml_out", sourcePort: "fcpxml", target: "deliverable_zip", targetPort: "manifest" },
  ],
};

export const ECOMMERCE_BATCH_ADS_TEMPLATE: WorkflowDocument = {
  id: "ecommerce-batch-ads",
  name: "E-Commerce Batch Ad Factory",
  nameZh: "电商矩阵批量广告工厂",
  description:
    "CSV SKU Catalog → Prompt Template → Structured Ad Angles + Hero Product Image + Brand Watermark + ThumbLab CTR Audit → Batch Deliverable Export.",
  descriptionZh:
    "CSV 商品表 → 卖点模板渲染 → AI 广告脚本 + 棚拍主图生成 + 品牌角标水印 + ThumbLab 点击率质检 → 批量矩阵导出。",
  version: "1.0.0",
  schemaVersion: "1.0",
  tags: ["ecommerce", "batch-matrix", "csv", "ads", "thumblab"],
  viewport: { x: 40, y: 60, zoom: 0.88 },
  batchSampleCsv:
    "sku,product,benefit,price\nNR-01,AeroBrew Titanium Kettle,Boils in 45s with precision gooseneck spout,$89\nNR-02,LumenDesk Task Bar,CRI 98 flicker-free cinema key light,$129\nNR-03,PulsePod Pocket Mic,32-bit float wireless studio lavalier,$149",
  batchSampleVariants: [
    { id: "minimal_dark", label: "Matte Obsidian", overrides: { style: "matte obsidian studio tabletop, dramatic rim light", corner: "bottom-right" } },
    { id: "warm_editorial", label: "Warm Editorial", overrides: { style: "warm sunlit travertine desk, editorial product photography", corner: "top-right" } },
  ],
  nodes: [
    {
      id: "sku_csv",
      type: "input.csv_batch",
      label: "SKU Catalog CSV",
      position: { x: 60, y: 200 },
      params: {
        csv: "sku,product,benefit,price\nNR-01,AeroBrew Titanium Kettle,Boils in 45s with precision gooseneck spout,$89\nNR-02,LumenDesk Task Bar,CRI 98 flicker-free cinema key light,$129\nNR-03,PulsePod Pocket Mic,32-bit float wireless studio lavalier,$149",
      },
    },
    {
      id: "brief_tpl",
      type: "data.template",
      label: "SKU Creative Brief",
      position: { x: 380, y: 200 },
      params: {
        template: "[{{sku}}] {{product}} ({{price}}) — Hero Benefit: {{benefit}}. Visual Direction: {{variant}}",
      },
    },
    {
      id: "ad_json",
      type: "llm.structured_json",
      label: "Ad Hook & Angles",
      position: { x: 700, y: 80 },
      params: {
        provider: "openai",
        model: "deepseek-v4-flash",
        schemaName: "ecommerce_ad_card",
        instruction: "Generate scroll-stopping hook, 3 product proof points, and CTA.",
      },
    },
    {
      id: "img_prompt",
      type: "prompt.expand",
      label: "Studio Photo Prompt",
      position: { x: 700, y: 310 },
      params: {
        provider: "openai",
        model: "deepseek-v4-flash",
        style: "matte obsidian studio tabletop, dramatic rim light",
        camera: "85mm macro f/2.8 commercial packshot",
      },
    },
    {
      id: "hero_img",
      type: "image.generate",
      label: "Product Hero Shot",
      position: { x: 1020, y: 310 },
      params: { provider: "openai", model: "gpt-image-2", aspect: "1:1", seed: 77 },
    },
    {
      id: "brand_stamp",
      type: "image.watermark",
      label: "Brand Badge Stamp",
      position: { x: 1340, y: 310 },
      params: { watermarkText: "NODEREEL COMMERCE", corner: "bottom-right", opacity: 0.8 },
    },
    {
      id: "ctr_audit",
      type: "ecosystem.thumblab_audit",
      label: "ThumbLab CTR Audit",
      position: { x: 1660, y: 240 },
      params: { platform: "xiaohongshu" },
    },
    {
      id: "pack_out",
      type: "output.zip_bundle",
      label: "Export Ad Pack",
      position: { x: 1980, y: 170 },
      params: { bundleName: "ecommerce-sku-ad-pack.zip" },
    },
  ],
  edges: [
    { id: "e1", source: "sku_csv", sourcePort: "firstRow", target: "brief_tpl", targetPort: "data" },
    { id: "e2", source: "brief_tpl", sourcePort: "text", target: "ad_json", targetPort: "prompt" },
    { id: "e3", source: "brief_tpl", sourcePort: "text", target: "img_prompt", targetPort: "brief" },
    { id: "e4", source: "img_prompt", sourcePort: "prompt", target: "hero_img", targetPort: "prompt" },
    { id: "e5", source: "hero_img", sourcePort: "image", target: "brand_stamp", targetPort: "image" },
    { id: "e6", source: "brand_stamp", sourcePort: "image", target: "ctr_audit", targetPort: "image" },
    { id: "e7", source: "brief_tpl", sourcePort: "text", target: "ctr_audit", targetPort: "headline" },
    { id: "e8", source: "ad_json", sourcePort: "json", target: "pack_out", targetPort: "assets" },
    { id: "e9", source: "ctr_audit", sourcePort: "audit", target: "pack_out", targetPort: "manifest" },
  ],
};

export const PODCAST_TO_VERTICAL_REELS_TEMPLATE: WorkflowDocument = {
  id: "podcast-to-vertical-reels",
  name: "Podcast-to-Vertical-Reels",
  nameZh: "长播客转竖屏爆款短视频",
  description:
    "Long Video Input → Extract Audio → Silence Cut + LUFS Loudnorm → ASR Subtitles → HotClip Viral Hook Score → 9:16 Smart Reframe + Burned Reels Captions → Save.",
  descriptionZh:
    "长播客视频 → 分离音轨 → 自动气口静音切除 + 响度标准化 → 语音转字幕 → HotClip 爆款切片打分 → 9:16 竖屏裁切 + 烧录爆款字幕 → 导出成片。",
  version: "1.0.0",
  schemaVersion: "1.0",
  tags: ["podcast", "reels", "hotclip", "ffmpeg", "9:16"],
  viewport: { x: 40, y: 50, zoom: 0.85 },
  nodes: [
    {
      id: "podcast_in",
      type: "input.media",
      label: "Podcast Master Video",
      position: { x: 60, y: 220 },
      params: { filePath: "podcast_ep42_1080p.mp4", mediaKind: "video", durationSec: 45, width: 1920, height: 1080 },
    },
    {
      id: "extract_wav",
      type: "video.extract_audio",
      label: "Demux Studio Audio",
      position: { x: 370, y: 340 },
      params: { format: "wav", sampleRate: 48000 },
    },
    {
      id: "cut_dead_air",
      type: "audio.silence_cut",
      label: "Trim Dead Air",
      position: { x: 680, y: 340 },
      params: { thresholdDb: -35, minSilenceSec: 0.4 },
    },
    {
      id: "norm_voice",
      type: "audio.normalize_lufs",
      label: "Normalize -14 LUFS",
      position: { x: 990, y: 340 },
      params: { targetLufs: -14, truePeakDb: -1.5 },
    },
    {
      id: "whisper_asr",
      type: "asr.transcribe",
      label: "Transcribe SRT",
      position: { x: 1300, y: 340 },
      params: { provider: "openai", model: "whisper-1", language: "auto" },
    },
    {
      id: "hotclip_rank",
      type: "ecosystem.hotclip_score",
      label: "HotClip Viral Score",
      position: { x: 1620, y: 390 },
      params: { targetLengthSec: 30, minScore: 80 },
    },
    {
      id: "trim_peak",
      type: "video.trim",
      label: "Cut Peak Highlight",
      position: { x: 680, y: 100 },
      params: { startSec: 0, endSec: 28, reencode: true },
    },
    {
      id: "reframe_916",
      type: "video.resize_crop",
      label: "Reframe 9:16 Reels",
      position: { x: 1040, y: 100 },
      params: { aspect: "9:16", fitMode: "cover" },
    },
    {
      id: "burn_reels",
      type: "video.burn_subtitles",
      label: "Burn Bold Captions",
      position: { x: 1620, y: 120 },
      params: { fontSize: 52, marginBottom: 180, stylePreset: "reels_bold" },
    },
    {
      id: "save_reel",
      type: "output.save_asset",
      label: "Save Vertical Reel",
      position: { x: 1960, y: 200 },
      params: { filename: "podcast-ep42-viral-reel.mp4" },
    },
  ],
  edges: [
    { id: "e1", source: "podcast_in", sourcePort: "video", target: "extract_wav", targetPort: "video" },
    { id: "e2", source: "extract_wav", sourcePort: "audio", target: "cut_dead_air", targetPort: "audio" },
    { id: "e3", source: "cut_dead_air", sourcePort: "audio", target: "norm_voice", targetPort: "audio" },
    { id: "e4", source: "norm_voice", sourcePort: "audio", target: "whisper_asr", targetPort: "audio" },
    { id: "e5", source: "whisper_asr", sourcePort: "transcript", target: "hotclip_rank", targetPort: "transcript" },
    { id: "e6", source: "podcast_in", sourcePort: "video", target: "trim_peak", targetPort: "video" },
    { id: "e7", source: "trim_peak", sourcePort: "video", target: "reframe_916", targetPort: "video" },
    { id: "e8", source: "reframe_916", sourcePort: "video", target: "burn_reels", targetPort: "video" },
    { id: "e9", source: "whisper_asr", sourcePort: "subtitle", target: "burn_reels", targetPort: "subtitle" },
    { id: "e10", source: "burn_reels", sourcePort: "video", target: "save_reel", targetPort: "asset" },
  ],
};

export const MULTILINGUAL_DUB_BURNIN_TEMPLATE: WorkflowDocument = {
  id: "multilingual-dub-burnin",
  name: "Multilingual Dub & Burn-In",
  nameZh: "多语种出海配音与烧录流水线",
  description:
    "Source Video → Extract Audio → ASR Transcribe → LLM Translate → Localized TTS Dub + Sidechain BGM Ducking → Burn Localized Subtitles → Export FCPXML + Bundle.",
  descriptionZh:
    "源视频 → 提取原声 → ASR 转写 → 大模型本地化翻译 → 多语种配音 + 背景乐避让混音 → 烧录本地化字幕 → 导出交付包。",
  version: "1.0.0",
  schemaVersion: "1.0",
  tags: ["localization", "dubbing", "tts", "subtitles", "ffmpeg"],
  viewport: { x: 40, y: 60, zoom: 0.85 },
  batchSampleCsv:
    "locale,language,voice\nJP,ja-JP,shimmer\nES,es-ES,nova\nDE,de-DE,echo",
  batchSampleVariants: [
    { id: "dub_ja", label: "Japanese (ja-JP)", overrides: { language: "ja-JP", voice: "shimmer" } },
    { id: "dub_es", label: "Spanish (es-ES)", overrides: { language: "es-ES", voice: "nova" } },
  ],
  nodes: [
    {
      id: "src_video",
      type: "input.media",
      label: "Source Master Video",
      position: { x: 60, y: 200 },
      params: { filePath: "product_launch_en.mp4", mediaKind: "video", durationSec: 24, width: 1920, height: 1080 },
    },
    {
      id: "src_audio",
      type: "video.extract_audio",
      label: "Extract Original Audio",
      position: { x: 370, y: 290 },
      params: { format: "wav", sampleRate: 48000 },
    },
    {
      id: "src_asr",
      type: "asr.transcribe",
      label: "Extract Source Script",
      position: { x: 680, y: 290 },
      params: { provider: "openai", model: "whisper-1", language: "en" },
    },
    {
      id: "translate_llm",
      type: "llm.prompt",
      label: "Localize Copy",
      position: { x: 990, y: 290 },
      params: {
        provider: "openai",
        model: "deepseek-v4-flash",
        system: "Translate and adapt video narration preserving timing rhythm and punchy creator phrasing.",
        temperature: 0.4,
      },
    },
    {
      id: "dub_tts",
      type: "tts.synthesize",
      label: "Localized Voice Dub",
      position: { x: 1300, y: 360 },
      params: { provider: "openai", model: "gpt-4o-mini-tts", voice: "shimmer", language: "ja-JP", speed: 1.05 },
    },
    {
      id: "duck_mix",
      type: "audio.mix_duck",
      label: "Duck BGM Under Dub",
      position: { x: 1610, y: 360 },
      params: { duckDb: -14, musicGainDb: -10 },
    },
    {
      id: "burn_localized",
      type: "video.burn_subtitles",
      label: "Burn Localized Subs",
      position: { x: 1610, y: 120 },
      params: { fontSize: 40, marginBottom: 80, stylePreset: "clean_box" },
    },
    {
      id: "export_dub_zip",
      type: "output.zip_bundle",
      label: "Export Dubbed Master",
      position: { x: 1940, y: 220 },
      params: { bundleName: "multilingual-dub-pack.zip" },
    },
  ],
  edges: [
    { id: "e1", source: "src_video", sourcePort: "video", target: "src_audio", targetPort: "video" },
    { id: "e2", source: "src_audio", sourcePort: "audio", target: "src_asr", targetPort: "audio" },
    { id: "e3", source: "src_asr", sourcePort: "transcript", target: "translate_llm", targetPort: "prompt" },
    { id: "e4", source: "translate_llm", sourcePort: "text", target: "dub_tts", targetPort: "text" },
    { id: "e5", source: "dub_tts", sourcePort: "audio", target: "duck_mix", targetPort: "voice" },
    { id: "e6", source: "src_audio", sourcePort: "audio", target: "duck_mix", targetPort: "music" },
    { id: "e7", source: "src_video", sourcePort: "video", target: "burn_localized", targetPort: "video" },
    { id: "e8", source: "translate_llm", sourcePort: "text", target: "burn_localized", targetPort: "subtitle" },
    { id: "e9", source: "burn_localized", sourcePort: "video", target: "export_dub_zip", targetPort: "assets" },
    { id: "e10", source: "duck_mix", sourcePort: "audio", target: "export_dub_zip", targetPort: "assets" },
  ],
};

export const AB_THUMBNAIL_COVER_FACTORY_TEMPLATE: WorkflowDocument = {
  id: "ab-thumbnail-cover-factory",
  name: "A/B Thumbnail & Cover Factory",
  nameZh: "A/B 爆款封面工坊",
  description:
    "Video Topic → Parallel Variant A & Variant B Art Direction → Image Generate + Relight → 2×2 Contact Sheet Grid + Vision QA + ThumbLab CTR Audit → Branch Winner Export.",
  descriptionZh:
    "视频主题 → 并行双视觉方向扩写 → 双路生图与光影重绘 → 宫格对比图 + 多模态视觉质检 + ThumbLab 点击率审计 → 条件分支优胜封面导出。",
  version: "1.0.0",
  schemaVersion: "1.0",
  tags: ["thumbnail", "ab-test", "thumblab", "vision", "grid"],
  viewport: { x: 40, y: 50, zoom: 0.85 },
  nodes: [
    {
      id: "topic_in",
      type: "input.text",
      label: "Video Headline",
      position: { x: 60, y: 230 },
      params: { text: "I Replaced $400/mo Cloud AI Workflows With One Local Node Graph" },
    },
    {
      id: "dir_a",
      type: "prompt.expand",
      label: "Variant A · Industrial",
      position: { x: 370, y: 90 },
      params: {
        provider: "openai",
        model: "deepseek-v4-flash",
        style: "matte obsidian studio hardware aesthetic, vermilion accent LED, crisp rim light",
        camera: "28mm wide dramatic low angle",
      },
    },
    {
      id: "dir_b",
      type: "prompt.expand",
      label: "Variant B · Editorial",
      position: { x: 370, y: 370 },
      params: {
        provider: "openai",
        model: "deepseek-v4-flash",
        style: "high-contrast golden hour creator desk, cobalt glass reflection, clean space for 3-word title",
        camera: "50mm portrait crisp bokeh",
      },
    },
    {
      id: "img_a",
      type: "image.generate",
      label: "Generate Cover A",
      position: { x: 690, y: 90 },
      params: { provider: "openai", model: "gpt-image-2", aspect: "16:9", seed: 101 },
    },
    {
      id: "img_b",
      type: "image.generate",
      label: "Generate Cover B",
      position: { x: 690, y: 370 },
      params: { provider: "openai", model: "gpt-image-2", aspect: "16:9", seed: 202 },
    },
    {
      id: "relight_a",
      type: "image.edit",
      label: "Relight & Pop Cover A",
      position: { x: 1010, y: 90 },
      params: { provider: "openai", model: "gpt-image-2", editInstruction: "Boost subject rim separation and contrast", strength: 0.45 },
    },
    {
      id: "ab_grid",
      type: "image.compose_grid",
      label: "A/B Comparison Sheet",
      position: { x: 1330, y: 220 },
      params: { columns: 2, gapPx: 16, cellWidth: 640 },
    },
    {
      id: "vision_qa",
      type: "vision.analyze",
      label: "Vision Readability QA",
      position: { x: 1650, y: 110 },
      params: { provider: "openai", model: "gpt-5.4-mini", focus: "focal subject, mobile legibility, contrast" },
    },
    {
      id: "thumblab_check",
      type: "ecosystem.thumblab_audit",
      label: "ThumbLab YouTube CTR",
      position: { x: 1650, y: 340 },
      params: { platform: "youtube" },
    },
    {
      id: "ctr_gate",
      type: "flow.branch_if",
      label: "CTR >= 80 Gate",
      position: { x: 1970, y: 340 },
      params: { field: "score", operator: "gte", threshold: "80" },
    },
    {
      id: "save_winner",
      type: "output.save_asset",
      label: "Save Passing Audit",
      position: { x: 2290, y: 260 },
      params: { filename: "youtube-cover-ab-winner.json" },
    },
  ],
  edges: [
    { id: "e1", source: "topic_in", sourcePort: "text", target: "dir_a", targetPort: "brief" },
    { id: "e2", source: "topic_in", sourcePort: "text", target: "dir_b", targetPort: "brief" },
    { id: "e3", source: "dir_a", sourcePort: "prompt", target: "img_a", targetPort: "prompt" },
    { id: "e4", source: "dir_b", sourcePort: "prompt", target: "img_b", targetPort: "prompt" },
    { id: "e5", source: "img_a", sourcePort: "image", target: "relight_a", targetPort: "image" },
    { id: "e6", source: "relight_a", sourcePort: "image", target: "ab_grid", targetPort: "images" },
    { id: "e7", source: "img_b", sourcePort: "image", target: "ab_grid", targetPort: "images" },
    { id: "e8", source: "ab_grid", sourcePort: "image", target: "vision_qa", targetPort: "image" },
    { id: "e9", source: "relight_a", sourcePort: "image", target: "thumblab_check", targetPort: "image" },
    { id: "e10", source: "topic_in", sourcePort: "text", target: "thumblab_check", targetPort: "headline" },
    { id: "e11", source: "thumblab_check", sourcePort: "audit", target: "ctr_gate", targetPort: "input" },
    { id: "e12", source: "ctr_gate", sourcePort: "true", target: "save_winner", targetPort: "asset" },
  ],
};

export const BUILTIN_TEMPLATES: readonly WorkflowDocument[] = [
  LOCAL_DELIVERY_TEMPLATE,
  PODCAST_CHAPTER_TEMPLATE,
  SOCIAL_PACK_TEMPLATE,
  COMFY_BRIDGE_TEMPLATE,
  AI_SHORT_DRAMA_TEMPLATE,
  ECOMMERCE_BATCH_ADS_TEMPLATE,
  PODCAST_TO_VERTICAL_REELS_TEMPLATE,
  MULTILINGUAL_DUB_BURNIN_TEMPLATE,
  AB_THUMBNAIL_COVER_FACTORY_TEMPLATE,
];

export function getBuiltinTemplate(id: string): WorkflowDocument | undefined {
  const found = BUILTIN_TEMPLATES.find((t) => t.id === id);
  return found ? structuredClone(found) : undefined;
}
