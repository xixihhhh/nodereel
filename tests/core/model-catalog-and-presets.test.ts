import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  AI_SHORT_DRAMA_TEMPLATE,
  BUILTIN_TEMPLATES,
  ByokAiClient,
  COMFY_BRIDGE_TEMPLATE,
  COMFY_WORKFLOW_PRESETS,
  DEFAULT_MODELS,
  DeprecatedModelError,
  LTX2_4K_50FPS_AV_PROMPT,
  MODEL_CATALOG,
  MODEL_CATALOG_AS_OF,
  MemoryCasStore,
  NODE_REGISTRY,
  WAN26_LOCAL_PROMPT,
  checkModelDeprecation,
  executeWorkflow,
  exportWorkflowPack,
  findModelEntry,
  getActiveModelOptions,
  getComfyWorkflowPreset,
  getModelCatalog,
  getNodeDefinition,
  inspectComfyWorkflow,
  inspectWorkflowModels,
  preflightWorkflowModels,
  runParameterSweep,
  suggestSweepAxes,
  validateNodePack,
  validateWorkflow,
  verifyWorkflowPack,
  type WorkflowDocument,
} from "../../src/index.js";

const tempDirs: string[] = [];
function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), `nodereel-w8-${prefix}-`));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  vi.unstubAllGlobals();
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe("2027-01-02 Declarative AI Model Catalog & Node Defaults", () => {
  it("declares asOf 2027-01-02 with lifecycle, licenseTier, replacement metadata and full frontline presets", () => {
    expect(MODEL_CATALOG_AS_OF).toBe("2027-01-02");
    expect(MODEL_CATALOG.every((m) => m.asOf === "2027-01-02")).toBe(true);
    expect(MODEL_CATALOG.every((m) => ["active", "legacy", "deprecated"].includes(m.lifecycle))).toBe(true);

    // Defaults upgraded across video, image, and text/script/JSON
    expect(DEFAULT_MODELS.video).toBe("seedance-2.6");
    expect(DEFAULT_MODELS.image).toBe("gpt-image-2");
    expect(DEFAULT_MODELS.text).toBe("deepseek-v4-flash");

    // Video frontline suggestion list (MAGI-2.5 prioritized ahead of MAGI-2, plus full roster)
    const videoOptions = getActiveModelOptions("video").map((o) => o.value);
    expect(videoOptions[0]).toBe("seedance-2.6");
    const requiredVideoModels = [
      "seedance-2.6",
      "seedance-2.6-flash",
      "sand-ai/magi-2.5/text-to-video",
      "alibaba/happywan",
      "fal-ai/ltx-2.5/text-to-video/fast",
      "fal-ai/ltx-2.5/text-to-video/pro",
      "meta/muse-video-2",
      "sand-ai/magi-2/text-to-video",
      "wan3.0-video",
      "kling-4.5-preview",
      "MiniMax-H3",
      "fal-ai/veo3.1",
      "fal-ai/vidu/q3/text-to-video",
      "fal-ai/ltx-2/text-to-video/fast",
    ];
    for (const id of requiredVideoModels) {
      expect(videoOptions, `Missing video preset ${id}`).toContain(id);
    }
    expect(videoOptions.indexOf("sand-ai/magi-2.5/text-to-video")).toBeLessThan(
      videoOptions.indexOf("sand-ai/magi-2/text-to-video")
    );

    const magi25 = MODEL_CATALOG.find((m) => m.id === "sand-ai/magi-2.5/text-to-video");
    expect(magi25?.summaryEn).toContain("1080p 25fps");
    expect(magi25?.summaryEn).toContain("4–30s");
    expect(magi25?.summaryEn).toContain("70");
    const happywan = MODEL_CATALOG.find((m) => m.id === "alibaba/happywan");
    expect(happywan).toMatchObject({
      id: "alibaba/happywan",
      modality: "video",
      provider: "alibaba",
      lifecycle: "active",
      asOf: "2027-01-02",
      aliases: ["happywan", "happywan-prime", "alibaba/happy-wan/text-to-video"],
    });
    expect(happywan?.summaryEn).toContain("45s");
    expect(happywan?.summaryEn).toContain("70 multimodal references");
    expect(happywan?.summaryEn).toContain("30+ language");
    for (const alias of ["alibaba/happywan", "happywan", "happywan-prime", "alibaba/happy-wan/text-to-video", "HAPPYWAN-PRIME"]) {
      expect(findModelEntry(alias)?.id, alias).toBe("alibaba/happywan");
    }
    const muse2 = MODEL_CATALOG.find((m) => m.id === "meta/muse-video-2");
    expect(muse2?.pricingHint).toBe("$0.08/s");

    // Image presets
    const imageOptions = getActiveModelOptions("image").map((o) => o.value);
    expect(imageOptions).toEqual([
      "gpt-image-2",
      "seedream-5-5",
      "gemini-nano-banana-3",
      "fal-ai/flux-2-pro",
    ]);

    // Text presets including Ollama local qwen3.5:4b
    const textOptions = getActiveModelOptions("text").map((o) => o.value);
    expect(textOptions[0]).toBe("deepseek-v4-flash");
    for (const id of ["gpt-5.4-mini", "qwen3.5-flash", "deepseek-v4-pro", "qwen3.5:4b"]) {
      expect(textOptions).toContain(id);
    }
    expect(getModelCatalog("text").find((m) => m.id === "qwen3.5:4b")?.localCompatible).toBe(true);
  });

  it("upgrades AI node defaults while preserving free-form custom Model ID strings", async () => {
    const videoDef = getNodeDefinition("video.generate")!;
    const videoModelParam = videoDef.params.find((p) => p.key === "model")!;
    expect(videoModelParam.type).toBe("string");
    expect(videoModelParam.defaultValue).toBe("seedance-2.6");
    expect(videoModelParam.options?.map((o) => o.value)).toContain("sand-ai/magi-2.5/text-to-video");
    expect(videoModelParam.options?.map((o) => o.value)).toContain("alibaba/happywan");
    expect(videoModelParam.options?.map((o) => o.value)).toContain("meta/muse-video-2");
    expect(videoDef.params.find((p) => p.key === "durationSec")?.max).toBe(45);

    const imageDef = getNodeDefinition("image.generate")!;
    expect(imageDef.params.find((p) => p.key === "model")?.defaultValue).toBe("gpt-image-2");
    expect(imageDef.params.find((p) => p.key === "model")?.type).toBe("string");

    for (const nodeType of ["llm.prompt", "llm.structured_json", "llm.script_writer", "prompt.expand"]) {
      const def = getNodeDefinition(nodeType)!;
      const modelParam = def.params.find((p) => p.key === "model")!;
      expect(modelParam.defaultValue, nodeType).toBe("deepseek-v4-flash");
      expect(modelParam.type, nodeType).toBe("string");
    }

    // Built-in AI short drama template reflects the 2026-12-31 upgraded defaults
    const drama = BUILTIN_TEMPLATES.find((t) => t.id === "ai-short-drama")!;
    expect(drama.nodes.find((n) => n.id === "shot_video")?.params.model).toBe("seedance-2.6");
    expect(drama.nodes.find((n) => n.id === "keyframe_art")?.params.model).toBe("gpt-image-2");
    expect(drama.nodes.find((n) => n.id === "script_gen")?.params.model).toBe("deepseek-v4-flash");

    // Arbitrary custom model ID passes validation and dry-run cleanly
    const customWf: WorkflowDocument = {
      id: "custom-model-test",
      name: "Custom Model",
      description: "",
      version: "1.0.0",
      schemaVersion: "1.0",
      nodes: [
        {
          id: "vid",
          type: "video.generate",
          position: { x: 0, y: 0 },
          params: { provider: "openai", model: "my-studio/custom-video-v9-beta", durationSec: 6, fps: 25 },
        },
      ],
      edges: [],
    };
    const val = validateWorkflow(customWf, NODE_REGISTRY);
    expect(val.valid).toBe(true);
    expect(val.issues.filter((i) => i.code === "DEPRECATED_MODEL")).toHaveLength(0);
    const run = await executeWorkflow(customWf, { dryRun: true });
    expect(run.status).toBe("completed");
    expect((run.nodeRuns[0]?.outputs?.video?.data as { model?: string })?.model).toBe(
      "my-studio/custom-video-v9-beta"
    );
  });
});

describe("Parameter Matrix Sweep across 2026-12 Frontline Video Models", () => {
  it("sweeps seedance-2.6, magi-2.5, alibaba/happywan, muse-video-2, magi-2 and ltx-2/fast while sharing upstream CAS", async () => {
    const models = [
      "seedance-2.6",
      "sand-ai/magi-2.5/text-to-video",
      "alibaba/happywan",
      "meta/muse-video-2",
      "sand-ai/magi-2/text-to-video",
      "fal-ai/ltx-2/text-to-video/fast",
    ];
    const cas = new MemoryCasStore();
    const sweep = await runParameterSweep(
      AI_SHORT_DRAMA_TEMPLATE,
      {
        axes: [{ key: "shot_video.model", label: "Video Model", values: models }],
        schedule: "parallel",
        maxConcurrency: 4,
      },
      { cas, dryRun: true }
    );

    expect(sweep.status).toBe("completed");
    expect(sweep.totalCombinations).toBe(6);
    expect(sweep.completedCombinations).toBe(6);
    expect(new Set(sweep.cells.map((c) => c.outputHash)).size).toBe(6);

    // Every common upstream node before shot_video executes STRICTLY ONCE and hits CAS 5 times!
    for (const upstreamId of ["premise_in", "script_gen", "prompt_polish", "keyframe_art", "voice_tts", "audio_lufs", "asr_subs"]) {
      expect(sweep.nodeReuseSummary.find((n) => n.nodeId === upstreamId), upstreamId).toMatchObject({
        executions: 1,
        cacheHits: 5,
      });
    }
    // shot_video executes once per distinct video model
    expect(sweep.nodeReuseSummary.find((n) => n.nodeId === "shot_video")).toMatchObject({
      executions: 6,
      cacheHits: 0,
    });

    // Default suggested axes for ai-short-drama sweep seedance-2.6 vs meta/muse-video-2
    const suggested = suggestSweepAxes(AI_SHORT_DRAMA_TEMPLATE);
    expect(suggested[0]?.key).toBe("shot_video.model");
    expect(suggested[0]?.values).toEqual(["seedance-2.6", "meta/muse-video-2"]);
  });
});

describe("Retired Sora API Interception & Historical Workflow Compatibility", () => {
  it("blocks live ByokAiClient calls for sora-2 / sora-2-pro / openai/sora-2 before any network fetch", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const client = new ByokAiClient({ openaiApiKey: "sk-test-only" });

    for (const retiredId of ["sora-2", "sora-2-pro", "openai/sora-2", "SORA-2-PRO"]) {
      const notice = checkModelDeprecation(retiredId);
      expect(notice?.retiredAt).toBe("2026-09-24");
      expect(notice?.replacement).toBe("seedance-2.6");
      expect(notice?.replacements).toContain("sand-ai/magi-2.5/text-to-video");
      expect(notice?.replacements).toContain("meta/muse-video-2");
      expect(notice?.replacements).toContain("sand-ai/magi-2/text-to-video");

      await expect(
        client.invoke({
          kind: "video_generate",
          model: retiredId,
          prompt: "cinematic drone shot",
          params: { provider: "openai", model: retiredId },
        })
      ).rejects.toThrow(DeprecatedModelError);
    }
    expect(fetchMock).not.toHaveBeenCalled();

    // Also blocks live BYOK node execution when a node explicitly configures sora-2
    const liveWf: WorkflowDocument = {
      id: "live-sora-block",
      name: "Live Sora Block",
      description: "",
      version: "1.0.0",
      schemaVersion: "1.0",
      nodes: [
        { id: "n1", type: "llm.prompt", position: { x: 0, y: 0 }, params: { provider: "openai", model: "sora-2" } },
      ],
      edges: [],
    };
    const failedRun = await executeWorkflow(liveWf, { dryRun: false, mode: "local", aiClient: client });
    expect(failedRun.status).toBe("failed");
    expect(failedRun.error).toContain("2026-09-24");
    expect(failedRun.error).toContain("seedance-2.6");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("emits preflight deprecation warnings & optional block in pack-validator while keeping legacy workflows loadable and dry-run compatible", async () => {
    const legacySoraWorkflow: WorkflowDocument = {
      id: "legacy-sora-2025",
      name: "Legacy Sora Workflow",
      description: "Historical workflow saved before Sora API shutdown",
      version: "1.0.0",
      schemaVersion: "1.0",
      nodes: [
        { id: "brief", type: "input.text", position: { x: 0, y: 0 }, params: { text: "Neon skyline at dusk" } },
        {
          id: "old_img",
          type: "image.generate",
          position: { x: 240, y: 0 },
          params: { provider: "openai", model: "gpt-image-1", aspect: "16:9" },
        },
        {
          id: "old_vid",
          type: "video.generate",
          position: { x: 520, y: 0 },
          params: { provider: "openai", model: "sora-2-pro", durationSec: 5, fps: 24 },
        },
      ],
      edges: [
        { id: "e1", source: "brief", sourcePort: "text", target: "old_img", targetPort: "prompt" },
        { id: "e2", source: "old_img", sourcePort: "image", target: "old_vid", targetPort: "keyframe" },
        { id: "e3", source: "brief", sourcePort: "text", target: "old_vid", targetPort: "prompt" },
      ],
    };

    // 1. validateWorkflow warns but keeps valid: true so old JSON loads cleanly
    const val = validateWorkflow(legacySoraWorkflow, NODE_REGISTRY);
    expect(val.valid).toBe(true);
    const depIssue = val.issues.find((i) => i.code === "DEPRECATED_MODEL");
    expect(depIssue?.severity).toBe("warning");
    expect(depIssue?.nodeId).toBe("old_vid");
    expect(depIssue?.message).toContain("2026-09-24");
    expect(depIssue?.message).toContain("seedance-2.6");
    expect(depIssue?.message).toContain("meta/muse-video-2");
    expect(depIssue?.message).toContain("sand-ai/magi-2/text-to-video");

    // 2. inspectWorkflowModels separates deprecated (sora-2-pro) and legacy (gpt-image-1)
    const audit = inspectWorkflowModels(legacySoraWorkflow);
    expect(audit.deprecated).toHaveLength(1);
    expect(audit.deprecated[0]?.modelId).toBe("sora-2-pro");
    expect(audit.legacy).toHaveLength(1);
    expect(audit.legacy[0]?.modelId).toBe("gpt-image-1");

    // 3. pack-validator preflightWorkflowModels warns by default and blocks when blockDeprecated=true
    const warnPreflight = preflightWorkflowModels(legacySoraWorkflow);
    expect(warnPreflight.valid).toBe(true);
    expect(warnPreflight.blocked).toBe(false);
    expect(warnPreflight.warnings[0]).toContain("2026-09-24");

    const strictPreflight = preflightWorkflowModels(legacySoraWorkflow, { blockDeprecated: true });
    expect(strictPreflight.valid).toBe(false);
    expect(strictPreflight.blocked).toBe(true);
    expect(strictPreflight.errors[0]).toContain("sora-2-pro");

    // 4. Historical workflow JSON still dry-runs cleanly with DEPRECATED badge in preview
    const dryRun = await executeWorkflow(legacySoraWorkflow, { dryRun: true });
    expect(dryRun.status).toBe("completed");
    const vidRun = dryRun.nodeRuns.find((n) => n.nodeId === "old_vid");
    expect(vidRun?.outputs?.video?.preview.badge).toBe("DEPRECATED");
    expect(vidRun?.outputs?.video?.preview.summary).toContain("2026-09-24");

    // 5. Portable .nodereel.zip pack with historical Sora workflow still verifies as valid with warnings
    const pack = exportWorkflowPack({ workflow: legacySoraWorkflow });
    const verified = verifyWorkflowPack(pack.zipBytes);
    expect(verified.valid).toBe(true);
    expect(verified.warnings.some((w) => w.includes("DEPRECATED_MODEL") && w.includes("2026-09-24"))).toBe(true);

    // 6. Declarative node pack fixtures referencing sora-2 surface deprecation warnings in validateNodePack
    const packDir = makeTempDir("sora-pack");
    writeFileSync(
      join(packDir, "nodereel-pack.json"),
      JSON.stringify({
        schemaVersion: "1.0",
        name: "legacy-sora-pack",
        version: "1.0.0",
        timeoutMs: 1000,
        license: "MIT",
        permissions: [],
        nodes: [
          {
            type: "demo.legacy_model_passthrough",
            operation: "identity",
            inputs: { model: "text" },
            outputs: { out: "text" },
            fixtures: [{ inputs: { model: "sora-2" }, expected: { out: "sora-2" } }],
          },
        ],
      })
    );
    const packReport = await validateNodePack(packDir);
    expect(packReport.valid).toBe(true);
    expect(packReport.warnings?.some((w) => w.includes("2026-09-24") && w.includes("sora-2"))).toBe(true);
  });
});

describe("ComfyUI Local Presets: LTX-2 (4K 50fps Audio-Video Local) & Wan 2.6+ Local", () => {
  it("provides zero-config LTX-2 4K 50fps AV and Wan 2.6+ Local preflight templates with exact inventory checks", async () => {
    expect(COMFY_WORKFLOW_PRESETS.map((p) => p.id)).toEqual([
      "default",
      "ltx-2.5-multi-shot-av",
      "ltx-2-4k-50fps-av",
      "wan-2.6-local",
    ]);

    const ltx2 = getComfyWorkflowPreset("ltx-2-4k-50fps-av")!;
    expect(ltx2.labelEn).toBe("LTX-2 (4K 50fps Audio-Video Local)");
    expect(ltx2.resolution).toBe("3840×2160");
    expect(ltx2.fps).toBe(50);
    expect(ltx2.nativeAudio).toBe(true);

    // Zero-config preflight passes against matching LTX-2 object_info
    const ltxPass = inspectComfyWorkflow(LTX2_4K_50FPS_AV_PROMPT, ltx2.sampleObjectInfo);
    expect(ltxPass.report.ready).toBe(true);
    expect(ltxPass.report.issues).toEqual([]);
    expect(ltxPass.report.missingNodes).toEqual([]);
    expect(ltxPass.report.missingModels).toEqual([]);
    expect(ltxPass.report.requiredModels).toEqual([
      "gemma-3-12b-it-fp8.safetensors",
      "ltx-2-19b-dev-fp8.safetensors",
    ]);
    expect(ltxPass.report.requiredNodes).toContain("LTXVConcatAVLatent");
    expect(ltxPass.report.requiredNodes).toContain("LTXVAudioVAEDecode");
    expect(ltxPass.report.requiredNodes).toContain("SaveVideo");

    // Removing the checkpoint model blocks preflight with exact missingModels entry
    const missingModelInventory = structuredClone(ltx2.sampleObjectInfo) as Record<string, unknown>;
    missingModelInventory.CheckpointLoaderSimple = { input: { required: { ckpt_name: [[]] } } };
    const ltxMissing = inspectComfyWorkflow(LTX2_4K_50FPS_AV_PROMPT, missingModelInventory);
    expect(ltxMissing.report.ready).toBe(false);
    expect(ltxMissing.report.missingModels).toEqual(["ltx-2-19b-dev-fp8.safetensors"]);

    // Wan 2.6+ Local zero-config preflight passes against matching Wan 2.6+ object_info
    const wan26 = getComfyWorkflowPreset("wan-2.6-local")!;
    expect(wan26.labelEn).toBe("Wan 2.6+ Local");
    const wanPass = inspectComfyWorkflow(WAN26_LOCAL_PROMPT, wan26.sampleObjectInfo);
    expect(wanPass.report.ready).toBe(true);
    expect(wanPass.report.issues).toEqual([]);
    expect(wanPass.report.requiredModels).toEqual([
      "umt5_xxl_fp8_e4m3fn_scaled.safetensors",
      "wan2.6_t2v_14B_fp8_e4m3fn.safetensors",
      "wan_2.6_vae.safetensors",
    ]);

    // Zero-config node execution on comfyui.validate_and_run with only `preset` specified
    const wf = structuredClone(COMFY_BRIDGE_TEMPLATE);
    const bridge = wf.nodes.find((n) => n.id === "bridge")!;
    bridge.params = {
      preset: "ltx-2-4k-50fps-av",
      mode: "offline",
      objectInfo: ltx2.sampleObjectInfo,
      endpoint: "http://127.0.0.1:8188",
    };
    const run = await executeWorkflow(wf, { dryRun: true });
    expect(run.status).toBe("completed");
    const report = run.nodeRuns.find((n) => n.nodeId === "bridge")?.outputs?.report?.data as {
      ready: boolean;
      requiredModels: string[];
      nodeCount: number;
    };
    expect(report.ready).toBe(true);
    expect(report.nodeCount).toBe(13);
    expect(report.requiredModels).toContain("ltx-2-19b-dev-fp8.safetensors");
  });
});
