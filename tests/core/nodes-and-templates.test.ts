import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  BUILTIN_TEMPLATES,
  BrowserStudioEngine,
  executeWorkflow,
  getNodeDefinition,
  listNodeDefinitions,
  NODE_CATEGORIES,
  NODE_REGISTRY,
  validateWorkflow,
  type NodeDefinition,
  type WorkflowDocument,
} from "../../src/browser-engine.js";

describe("46+ Production Nodes Registry & Execution", () => {
  it("registers all 46 required nodes across all 7 categories with bilingual metadata", () => {
    const nodes = listNodeDefinitions();
    expect(nodes.length).toBeGreaterThanOrEqual(46);

    const requiredIds = [
      // 14 Local FFmpeg / Media
      "video.mux_audio",
      "video.contact_sheet",
      "video.watermark",
      "comfyui.validate_and_run",
      "video.trim",
      "video.concat",
      "video.resize_crop",
      "video.speed",
      "video.burn_subtitles",
      "video.overlay_pip",
      "video.chroma_key",
      "video.extract_audio",
      "video.probe",
      "audio.normalize_lufs",
      "audio.mix_duck",
      "audio.silence_cut",
      "image.compose_grid",
      "image.watermark",
      // 10 BYOK Multimodal AI
      "llm.prompt",
      "llm.structured_json",
      "llm.script_writer",
      "image.generate",
      "image.edit",
      "video.generate",
      "tts.synthesize",
      "asr.transcribe",
      "vision.analyze",
      "prompt.expand",
      // 18 Data, Control Flow, Ecosystem, Output
      "input.text",
      "input.media",
      "input.csv_batch",
      "data.json_map",
      "data.template",
      "data.merge_rows",
      "data.filter",
      "flow.branch_if",
      "flow.switch",
      "flow.merge",
      "flow.delay",
      "flow.subgraph",
      "ecosystem.shot_manifest",
      "ecosystem.cutbridge_fcpxml",
      "ecosystem.thumblab_audit",
      "ecosystem.hotclip_score",
      "output.save_asset",
      "output.zip_bundle",
    ];

    for (const id of requiredIds) {
      const def = getNodeDefinition(id);
      expect(def, `Missing node ${id}`).toBeDefined();
      expect(def!.labelEn.length).toBeGreaterThan(0);
      expect(def!.labelZh.length).toBeGreaterThan(0);
    }

    const representedCategories = new Set(nodes.map((n) => n.category));
    expect(NODE_CATEGORIES).toHaveLength(7);
    for (const cat of NODE_CATEGORIES) {
      expect(representedCategories.has(cat.id)).toBe(true);
    }
  });

  it("executes every registered node cleanly in dry-run mode producing valid previews", async () => {
    for (const def of listNodeDefinitions()) {
      const wf: WorkflowDocument = {
        id: `single_${def.type}`,
        name: def.labelEn,
        description: "",
        version: "1.0.0",
        schemaVersion: "1.0",
        nodes: [{ id: "n1", type: def.type, position: { x: 0, y: 0 }, params: {} }],
        edges: [],
      };
      const run = await executeWorkflow(wf, { dryRun: true });
      expect(run.status, `Node ${def.type} failed: ${run.error}`).toBe("completed");
      expect(run.nodeRuns).toHaveLength(1);
      expect(Object.keys(run.nodeRuns[0]!.outputs ?? {}).length).toBeGreaterThan(0);
    }
  });
});

describe("9 Prebuilt Templates & Ecosystem Interop", () => {
  it("keeps all 9 built-in templates valid and synchronized with templates/*.nodereel.json", () => {
    expect(BUILTIN_TEMPLATES).toHaveLength(9);
    for (const tpl of BUILTIN_TEMPLATES) {
      const validation = validateWorkflow(tpl, NODE_REGISTRY);
      expect(validation.valid, `Template ${tpl.id} invalid: ${JSON.stringify(validation.issues)}`).toBe(true);

      const diskPath = resolve("templates", `${tpl.id}.nodereel.json`);
      expect(existsSync(diskPath), `Missing ${diskPath}`).toBe(true);
      const fromDisk = JSON.parse(readFileSync(diskPath, "utf8")) as WorkflowDocument;
      expect(fromDisk.id).toBe(tpl.id);
      expect(fromDisk.nodes.length).toBe(tpl.nodes.length);
      expect(fromDisk.edges.length).toBe(tpl.edges.length);
    }
  });

  it("runs all 9 built-in templates end-to-end in BrowserStudioEngine and hits 100% CAS on 2nd run", async () => {
    const engine = new BrowserStudioEngine();
    for (const tpl of BUILTIN_TEMPLATES) {
      const first = await engine.runWorkflow(tpl, { dryRun: true });
      expect(first.status, `Template ${tpl.id} failed: ${first.error}`).toBe("completed");
      expect(first.cacheMisses).toBeGreaterThan(0);

      const second = await engine.runWorkflow(tpl, { dryRun: true });
      expect(second.status).toBe("completed");
      expect(second.cacheMisses).toBe(0);
      expect(second.cacheHits).toBe(first.cacheHits + first.cacheMisses);
      expect(second.costUsd).toBe(0);
      expect(second.costSavedUsd).toBeCloseTo(first.costUsd + first.costSavedUsd, 5);
    }
  });

  it("emits valid shot-manifest v1.0 and DaVinci Resolve FCPXML v1.10 from AI Short-Drama Pipeline", async () => {
    const engine = new BrowserStudioEngine();
    const drama = BUILTIN_TEMPLATES.find((tpl) => tpl.id === "ai-short-drama")!;
    const run = await engine.runWorkflow(drama, { dryRun: true });
    expect(run.status).toBe("completed");

    const manifestRun = run.nodeRuns.find((n) => n.nodeType === "ecosystem.shot_manifest");
    const manifest = manifestRun?.outputs?.manifest?.data as Record<string, unknown>;
    expect(manifest.schema_version).toBe("1.0");
    expect(manifest.source_tool).toBe("nodereel");
    expect(Array.isArray(manifest.tracks)).toBe(true);
    expect(Array.isArray(manifest.shots)).toBe(true);
    expect((manifest.shots as unknown[]).length).toBe(4);

    const fcpxmlRun = run.nodeRuns.find((n) => n.nodeType === "ecosystem.cutbridge_fcpxml");
    const xml = fcpxmlRun?.outputs?.fcpxml?.text ?? "";
    expect(xml).toContain('<?xml version="1.0" encoding="UTF-8"?>');
    expect(xml).toContain('<fcpxml version="1.10">');
    expect(xml).toContain("<resources>");
    expect(xml).toContain("<sequence ");
    expect(xml).toContain("<asset-clip ");
    expect(xml).toContain("</fcpxml>");
  });
});

describe("Control Flow Branching, Retry/Backoff & Timeout", () => {
  it("skips untaken branch downstream of flow.branch_if", async () => {
    const wf: WorkflowDocument = {
      id: "branch-test",
      name: "Branch Test",
      description: "",
      version: "1.0.0",
      schemaVersion: "1.0",
      nodes: [
        { id: "src", type: "input.csv_batch", position: { x: 0, y: 0 }, params: { csv: "score\n92" } },
        {
          id: "gate",
          type: "flow.branch_if",
          position: { x: 200, y: 0 },
          params: { field: "score", operator: "gte", threshold: "80" },
        },
        { id: "win", type: "output.save_asset", position: { x: 400, y: -80 }, params: { filename: "win.json" } },
        { id: "lose", type: "output.save_asset", position: { x: 400, y: 80 }, params: { filename: "lose.json" } },
      ],
      edges: [
        { id: "e1", source: "src", sourcePort: "firstRow", target: "gate", targetPort: "input" },
        { id: "e2", source: "gate", sourcePort: "true", target: "win", targetPort: "asset" },
        { id: "e3", source: "gate", sourcePort: "false", target: "lose", targetPort: "asset" },
      ],
    };
    const run = await executeWorkflow(wf, { dryRun: true });
    expect(run.status).toBe("completed");
    expect(run.nodeRuns.find((n) => n.nodeId === "win")?.status).toBe("completed");
    expect(run.nodeRuns.find((n) => n.nodeId === "lose")?.status).toBe("skipped");
  });

  it("retries flaky nodes with backoff and enforces per-node timeouts", async () => {
    let calls = 0;
    const customRegistry = new Map<string, NodeDefinition>(NODE_REGISTRY);
    customRegistry.set("test.flaky", {
      type: "test.flaky",
      version: "1.0.0",
      category: "data_flow",
      labelEn: "Flaky",
      labelZh: "重试测试",
      descriptionEn: "",
      descriptionZh: "",
      estimatedCostUsd: 0,
      inputs: [],
      outputs: [{ id: "out", labelEn: "Out", labelZh: "出", type: "text" }],
      params: [],
      async execute() {
        calls += 1;
        if (calls < 3) throw new Error(`transient-${calls}`);
        return {
          outputs: {
            out: {
              type: "text",
              mimeType: "text/plain",
              data: "recovered",
              text: "recovered",
              byteSize: 9,
              preview: { kind: "text", summary: "recovered" },
            },
          },
        };
      },
    });
    customRegistry.set("test.slow", {
      type: "test.slow",
      version: "1.0.0",
      category: "data_flow",
      labelEn: "Slow",
      labelZh: "超时测试",
      descriptionEn: "",
      descriptionZh: "",
      estimatedCostUsd: 0,
      inputs: [],
      outputs: [{ id: "out", labelEn: "Out", labelZh: "出", type: "text" }],
      params: [],
      async execute() {
        await new Promise((r) => setTimeout(r, 250));
        return { outputs: {} };
      },
    });

    const retryWf: WorkflowDocument = {
      id: "retry-wf",
      name: "Retry",
      description: "",
      version: "1.0.0",
      schemaVersion: "1.0",
      nodes: [
        {
          id: "flaky",
          type: "test.flaky",
          position: { x: 0, y: 0 },
          params: {},
          retry: { maxRetries: 3, retryDelayMs: 5 },
        },
      ],
      edges: [],
    };
    const retryRun = await executeWorkflow(retryWf, { registry: customRegistry });
    expect(retryRun.status).toBe("completed");
    expect(retryRun.nodeRuns[0]!.attempts).toBe(3);

    const timeoutWf: WorkflowDocument = {
      id: "timeout-wf",
      name: "Timeout",
      description: "",
      version: "1.0.0",
      schemaVersion: "1.0",
      nodes: [
        { id: "slow", type: "test.slow", position: { x: 0, y: 0 }, params: {}, timeoutMs: 30 },
      ],
      edges: [],
    };
    const timeoutRun = await executeWorkflow(timeoutWf, { registry: customRegistry });
    expect(timeoutRun.status).toBe("failed");
    expect(timeoutRun.error).toContain("timed out");
  });
});
