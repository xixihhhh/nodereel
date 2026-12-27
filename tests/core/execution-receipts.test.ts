import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  AI_SHORT_DRAMA_TEMPLATE, NODE_REGISTRY, SqliteWorkspaceStore, ByokAiClient, MemoryCasStore, NodeReelWorkspace,
  buildFcpxmlV110, executeMcpTool, executeWorkflow, listNodeDefinitions, listNodeMetadata, runBatchMatrix,
  type AiClient, type UnifiedShotManifestV1, type WorkflowDocument,
} from "../../src/index.js";

let workspace: NodeReelWorkspace | undefined;
function local() {
  workspace = new NodeReelWorkspace(mkdtempSync(join(tmpdir(), "nodereel-receipts-")));
  return workspace;
}
afterEach(() => {
  if (workspace) {
    workspace.close();
    rmSync(workspace.workspaceDir, { recursive: true, force: true });
    workspace = undefined;
  }
  vi.unstubAllGlobals();
});

function one(type: string, params: Record<string, unknown> = {}): WorkflowDocument {
  return { id: "workflow", name: "Workflow", description: "", schemaVersion: "1.0", version: "1",
    nodes: [{ id: "n", type, params, position: { x: 0, y: 0 } }], edges: [] };
}
const localMode = { mode: "local", dryRun: false } as const;

describe("Execution receipts and CAS provenance", () => {
  it("labels all 42 definitions and all preview results, including cached previews", async () => {
    const definitions = listNodeMetadata();
    expect(definitions).toHaveLength(42);
    expect(definitions.every((n) => n.capability)).toBe(true);
    expect(definitions.filter((n) => n.capability === "media")).toHaveLength(14);
    expect(definitions.filter((n) => n.capability === "byok")).toHaveLength(5);
    expect(definitions.filter((n) => n.capability === "demo")).toHaveLength(7);
    const cas = new MemoryCasStore();
    for (const def of listNodeDefinitions()) {
      const first = await executeWorkflow(one(def.type), { cas, dryRun: true });
      const repeat = await executeWorkflow(one(def.type), { cas, dryRun: true });
      expect(first.nodeRuns[0], def.type).toMatchObject({ executionMode: "simulated", verified: false, costUsd: 0 });
      expect(repeat.nodeRuns[0], def.type).toMatchObject({ executionMode: "cached", verified: false, costSavedUsd: 0 });
    }
    expect((await cas.stats()).cumulativeCostSavedUsd).toBe(0);
  });

  it("isolates fixtures, live BYOK and dry run, and records provider-reported charges only", async () => {
    const cas = new MemoryCasStore();
    const graph = one("llm.prompt");
    const offline: AiClient = { hasLiveCredentials: () => false, invoke: vi.fn() };
    const invoke = vi.fn(async () => ({ live: true, model: "test", provider: "test", text: "provider result", costUsd: 0.035 }));
    const live: AiClient = { hasLiveCredentials: () => true, invoke };
    const preview = await executeWorkflow(graph, { ...localMode, cas, aiClient: offline });
    const dry = await executeWorkflow(graph, { ...localMode, cas, dryRun: true, aiClient: live });
    expect(preview.nodeRuns[0]).toMatchObject({ executionMode: "simulated", verified: false, costUsd: 0 });
    expect(dry.nodeRuns[0]!.cacheKey).not.toBe(preview.nodeRuns[0]!.cacheKey);
    expect(invoke).not.toHaveBeenCalled();
    const real = await executeWorkflow(graph, { ...localMode, cas, aiClient: live });
    expect(real).toMatchObject({ status: "completed", verified: true, cacheHits: 0, costUsd: 0.035, costSavedUsd: 0 });
    expect(real.nodeRuns[0]!.cacheKey).not.toBe(preview.nodeRuns[0]!.cacheKey);
    expect(real.nodeRuns[0]!.outputs!.text).toMatchObject({ verified: true, executionMode: "real", text: "provider result" });
    const again = await executeWorkflow(graph, { ...localMode, cas, aiClient: live });
    expect(again.nodeRuns[0]).toMatchObject({ executionMode: "cached", verified: true, costSavedUsd: 0.035, costUsd: 0 });
    const repeatOffline = await executeWorkflow(graph, { ...localMode, cas, aiClient: offline });
    expect(repeatOffline.nodeRuns[0]).toMatchObject({ executionMode: "cached", verified: false, costSavedUsd: 0 });
    expect(invoke).toHaveBeenCalledTimes(1);
    expect((await cas.stats()).cumulativeCostSavedUsd).toBe(0.035);
  });

  it("does not let a credentialed client returning a fixture satisfy the next live run", async () => {
    const cas = new MemoryCasStore();
    const graph = one("llm.prompt");
    let calls = 0;
    const client: AiClient = {
      hasLiveCredentials: () => true,
      invoke: async () => ({ live: ++calls > 1, provider: "test", model: "model", text: "response", costUsd: 0.01 }),
    };
    const first = await executeWorkflow(graph, { ...localMode, aiClient: client, cas });
    const second = await executeWorkflow(graph, { ...localMode, aiClient: client, cas });
    expect(first).toMatchObject({ verified: false, costUsd: 0 });
    expect(second).toMatchObject({ verified: true, cacheHits: 0, costUsd: 0.01 });
    expect(calls).toBe(2);
  });

  it("deduplicates identical in-flight requests, separates endpoints and never treats token guesses as a charge", async () => {
    const fetch = vi.fn(async () => Response.json({ choices: [{ message: { content: "ok" } }], usage: { total_tokens: 500 } }));
    vi.stubGlobal("fetch", fetch);
    const ws = local();
    await ws.init();
    const aiClient = new ByokAiClient({ openaiApiKey: "local-test-key", openaiBaseUrl: "https://one.invalid/v1" });
    const graph = one("llm.prompt");
    graph.nodes.push({ ...graph.nodes[0]!, id: "twin" });
    const real = await executeWorkflow(graph, { ...localMode, aiClient, cas: ws.cas });
    expect(real).toMatchObject({ verified: true, cacheHits: 1, costUsd: 0, costSavedUsd: 0 });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(await ws.cas.list())).not.toContain("local-test-key");
    const alternate = new ByokAiClient({ openaiApiKey: "local-test-key", openaiBaseUrl: "https://two.invalid/v1" });
    await executeWorkflow(graph, { ...localMode, aiClient: alternate, cas: ws.cas });
    expect(fetch).toHaveBeenCalledTimes(2);
    fetch.mockImplementationOnce(async () => Response.json({ choices: [] }));
    const blank = await executeWorkflow(one("llm.prompt", { model: "blank" }), { ...localMode, aiClient, cas: ws.cas });
    expect(blank.status).toBe("failed");
    expect(blank.nodeRuns[0]).toMatchObject({ verified: false, costUsd: 0 });
  });

  it("blocks simulated output delivery, missing files and absent media inputs", async () => {
    const ws = local();
    const graph = one("llm.prompt");
    graph.nodes.push({ ...one("output.save_asset", { filename: "fake.txt" }).nodes[0]!, id: "save" });
    graph.edges = [{ id: "e", source: "n", sourcePort: "text", target: "save", targetPort: "asset" }];
    const result = await ws.runWorkflow(graph, { dryRun: false });
    expect(result).toMatchObject({ status: "failed", verified: false, costUsd: 0 });
    expect(result.nodeRuns.at(-1)?.error).toMatch(/preview/i);
    expect(existsSync(ws.artifactWriter.outputsDir)).toBe(false);
    for (const graph of [one("video.probe"), one("input.media", { filePath: join(ws.workspaceDir, "gone.mp4") })]) {
      const run = await ws.runWorkflow(graph, { dryRun: false });
      expect(run).toMatchObject({ status: "failed", verified: false });
      expect(run.nodeRuns[0]).toMatchObject({ status: "failed", verified: false, executionMode: "real" });
    }
  });

  it("keeps a demo-only operation offline even when keys are present", async () => {
    const client = { hasLiveCredentials: () => true, invoke: vi.fn() };
    const graph = one("input.text", { text: "a script" });
    graph.nodes.push({ ...one("tts.synthesize").nodes[0]!, id: "tts" });
    graph.edges.push({ id: "e", source: "n", sourcePort: "text", target: "tts", targetPort: "text" });
    const run = await executeWorkflow(graph, { ...localMode, aiClient: client });
    expect(run.nodeRuns.at(-1)).toMatchObject({ status: "completed", executionMode: "simulated", verified: false });
    expect(client.invoke).not.toHaveBeenCalled();
    expect(run.costUsd).toBe(0);
  });
});

describe("Workspace writer, cancellation and demo boundaries", () => {
  it("does not overwrite another open store on close or accept a competing writer process", async () => {
    const ws = local();
    const other = new SqliteWorkspaceStore(ws.workspaceDir);
    await Promise.all([ws.init(), other.init()]);
    ws.sqlite.saveWorkflow({ ...one("input.text"), id: "A" });
    other.saveWorkflow({ ...one("input.text"), id: "B" });
    expect(ws.sqlite.getWorkflow("B")?.id).toBe("B");
    ws.close();
    other.close();
    const lock = join(ws.workspaceDir, "workspace.sqlite.lock");
    writeFileSync(lock, String(process.pid));
    await expect(ws.init()).rejects.toThrow("open in another process");
    rmSync(lock);
    await ws.init();
    expect(ws.sqlite.listWorkflows().map((g) => g.id).sort()).toEqual(["A", "B"]);
  });

  it("aborts attempts at timeout, suppresses late effects and does not submit a second time", async () => {
    const registry = new Map(NODE_REGISTRY);
    const def = registry.get("input.text")!;
    let started = 0, completed = 0;
    const graph = one("input.text");
    graph.nodes[0]!.timeoutMs = 15;
    graph.nodes[0]!.retry = { maxRetries: 1, retryDelayMs: 0 };
    registry.set("input.text", { ...def, execute: async (ctx) => {
      started++;
      await new Promise((resolve) => setTimeout(resolve, 120));
      ctx.signal?.throwIfAborted();
      completed++;
      return def.execute(ctx);
    } });
    const cas = new MemoryCasStore();
    const run = await executeWorkflow(graph, { ...localMode, registry, cas });
    expect(run.status).toBe("failed");
    expect(run.error).toMatch(/timed out/);
    await new Promise((resolve) => setTimeout(resolve, 160));
    expect([started, completed]).toEqual([1, 0]);
    expect(await cas.list()).toHaveLength(0);
  });

  it("does not repeat an uncertain BYOK request even with a retry policy", async () => {
    const client = { hasLiveCredentials: () => true, invoke: vi.fn(async () => { throw new Error("Lost response"); }) };
    const graph = one("llm.prompt");
    graph.nodes[0]!.retry = { maxRetries: 2, retryDelayMs: 0 };
    const run = await executeWorkflow(graph, { ...localMode, aiClient: client });
    expect(run.status).toBe("failed");
    expect(client.invoke).toHaveBeenCalledTimes(1);
  });

  it("never invents an out-of-bounds highlight for a short clip or an image audit score", async () => {
    const def = NODE_REGISTRY.get("ecosystem.hotclip_score")!;
    const context: Parameters<typeof def.execute>[0] = {
      node: one(def.type).nodes[0]!, runId: "preview", cacheKey: "preview", params: {}, dryRun: false,
      inputLists: {}, reportProgress() {},
      inputs: {
        video: { type: "video", data: { durationSec: 5 }, mimeType: "video/mp4", byteSize: 1, preview: { kind: "video", summary: "5s" } },
        transcript: { type: "text", text: "", data: "", mimeType: "text/plain", byteSize: 0, preview: { kind: "text", summary: "" } },
      },
    };
    const empty = await def.execute(context);
    expect(empty.outputs.scorecard!.data).toMatchObject({ verified: false, demoOnly: true, highlights: [] });
    context.inputs.transcript!.text = "short hook";
    const sample = await def.execute(context);
    expect(sample.outputs.scorecard!.data).toMatchObject({ highlights: [{ startSec: 0, endSec: 5 }] });
    const audit = await NODE_REGISTRY.get("ecosystem.thumblab_audit")!.execute(context);
    expect(audit.outputs.audit!.data).toMatchObject({ demoOnly: true, verified: false, score: null });
  });
});

describe("Content-based batch recovery", () => {
  it("matches normalized rows across reorder, removal, insertion and duplicate occurrences", async () => {
    const wf = one("input.text", { text: "{{sku}}" });
    const first = await runBatchMatrix(wf, { rows: [{ sku: "A", a: 1 }, { sku: "B" }] });
    const after = await runBatchMatrix(wf, { previousBatch: first, rows: [{ sku: "C" }] });
    expect(after).toMatchObject({ totalJobs: 1, completedJobs: 1, failedJobs: 0 });
    expect(after.results).toHaveLength(1);
    expect(after.results[0]!.row.sku).toBe("C");
    expect(after.results[0]!.runId).not.toBe(first.results[0]!.runId);
    const shuffled = await runBatchMatrix(wf, { previousBatch: first, rows: [{ sku: "B" }, { a: 1, sku: "A" }, { sku: "B" }] });
    expect(shuffled.results.map((r) => r.rowIndex)).toEqual([0, 1, 2]);
    expect(shuffled.results[0]!.runId).toBe(first.results[1]!.runId);
    expect(shuffled.results[1]!.runId).toBe(first.results[0]!.runId);
    expect(shuffled.results[2]!.runId).not.toBe(first.results[1]!.runId);
    const empty = await runBatchMatrix(wf, { previousBatch: first, rows: [] });
    expect(empty).toMatchObject({ totalJobs: 0, completedJobs: 0, results: [] });
    const variant = await runBatchMatrix(wf, { previousBatch: first, rows: [{ sku: "B" }],
      variants: [{ id: "default", label: "Default", overrides: { text: "override" } }] });
    expect(variant.results[0]!.runId).not.toBe(first.results[1]!.runId);
    const revised = await runBatchMatrix(one("input.text", { text: "new {{sku}}" }),
      { previousBatch: first, rows: [{ sku: "B" }] });
    expect(revised.results[0]!.runId).not.toBe(first.results[1]!.runId);
  });

  it("interpolates variant-defined templates independently for each SKU", async () => {
    const ws = local();
    const batch = await ws.runBatch(one("input.text", { text: "constant" }), {
      dryRun: false, rows: [{ sku: "A" }, { sku: "B" }],
      variants: [{ id: "v", label: "row", overrides: { text: "product {{sku}}" } }],
    });
    const outputs = batch.results.map((r) => ws.sqlite.getRun(r.runId!)?.nodeRuns[0]?.outputs?.text?.text);
    expect(outputs).toEqual(["product A", "product B"]);
  });

  it("keeps same-named files distinct and rechecks persisted output digests on resume", async () => {
    const ws = local();
    const graph = one("input.text", { text: "{{sku}}" });
    graph.nodes.push({ ...one("output.save_asset", { filename: "same.txt" }).nodes[0]!, id: "save" });
    graph.edges = [{ id: "e", source: "n", sourcePort: "text", target: "save", targetPort: "asset" }];
    const rows = [{ sku: "A" }, { sku: "B" }];
    const batch = await ws.runBatch(graph, { rows, dryRun: false });
    const paths = batch.results.map((job) => ws.sqlite.getRun(job.runId!)!.nodeRuns.find((n) => n.nodeId === "save")!.outputs!.saved!.filePath!);
    expect(new Set(paths).size).toBe(2);
    expect(paths.map((p) => readFileSync(p, "utf8"))).toEqual(["A", "B"]);
    writeFileSync(paths[1]!, "X");
    const fixed = await ws.runBatch(graph, { rows, dryRun: false, resumeBatchId: batch.id });
    expect(fixed.results[0]!.runId).toBe(batch.results[0]!.runId);
    expect(fixed.results[1]!.runId).not.toBe(batch.results[1]!.runId);
    expect(readFileSync(paths[1]!, "utf8")).toBe("B");
    const changed = await ws.runBatch(graph, { rows: [{ sku: "C" }], dryRun: false, resumeBatchId: batch.id });
    expect(changed).toMatchObject({ completedJobs: 1, totalJobs: 1 });
    expect(changed.results[0]!.row).toEqual({ sku: "C" });
    expect(readFileSync(changed.results[0]!.files![0]!.filePath, "utf8")).toBe("C");
  });
});

describe("Manifest and FCPXML receipts", () => {
  it("quantizes 0.1 s to three frames at 30000/1001 without adding a minimum half-second", async () => {
    const run = await executeWorkflow(AI_SHORT_DRAMA_TEMPLATE, { dryRun: true });
    const manifest = run.nodeRuns.find((n) => n.nodeType === "ecosystem.shot_manifest")!.outputs!.manifest!.data as UnifiedShotManifestV1;
    const shot = { ...manifest.shots[0]!, source_out_s: 0.1, timeline_out_s: 0.1 };
    for (const fps of [30000 / 1001, 29.97, "30000/1001"]) {
      const xml = buildFcpxmlV110({ ...manifest, fps, shots: [shot] });
      expect(xml).toContain('frameDuration="1001/30000s"');
      expect(xml).toMatch(/<sequence [^>]*duration="1001\/10000s"/);
      expect(xml).toMatch(/<asset-clip [^>]*duration="1001\/10000s"/);
    }
    expect(buildFcpxmlV110({ ...manifest, fps: 23.976, shots: [shot] })).toContain('frameDuration="1001/24000s"');
    expect(() => buildFcpxmlV110({ ...manifest, shots: [] })).toThrow(/manifest/i);
    expect(() => buildFcpxmlV110({ ...manifest, fps: "30/0" })).toThrow(/frame rate/i);
  });

  it("strict graph and MCP exports never fabricate a fallback shot", async () => {
    const wf = one("ecosystem.cutbridge_fcpxml", { strict: true });
    for (const dryRun of [true, false]) expect((await executeWorkflow(wf, { dryRun })).status).toBe("failed");
    const ws = local();
    for (const tool of ["export_shot_manifest", "export_fcpxml"]) {
      const outputPath = join(ws.workspaceDir, tool);
      const error = await executeMcpTool(ws, tool, { workflow: one("input.text"), dryRun: false, outputPath });
      expect(error.isError).toBe(true);
      expect(existsSync(outputPath)).toBe(false);
    }
  });
});
