import { describe, expect, it } from "vitest";
import {
  AI_SHORT_DRAMA_TEMPLATE,
  BrowserStudioEngine,
  ECOMMERCE_BATCH_ADS_TEMPLATE,
  MemoryCasStore,
  NODE_REGISTRY,
  WorkflowRunner,
  executeWorkflow,
  interpolateTemplate,
  parseCsvRows,
  type NodeDefinition,
  type WorkflowDocument,
} from "../../src/browser-engine.js";

describe("CSV & Template Utilities", () => {
  it("parses RFC-4180 CSV with quoted commas, escaped quotes, CRLF, and UTF-8 BOM", () => {
    const csv =
      '\uFEFFsku,name,note\r\n"A-1","Aero, Pro","Uses ""titanium"" body"\r\nA-2,Lumen,Clean\r\n\r\n';
    const rows = parseCsvRows(csv);
    expect(rows).toEqual([
      { sku: "A-1", name: "Aero, Pro", note: 'Uses "titanium" body' },
      { sku: "A-2", name: "Lumen", note: "Clean" },
    ]);
  });

  it("interpolates nested dot-path variables and leaves missing keys blank", () => {
    const out = interpolateTemplate("Hi {{user.name}}, item={{item}}, missing={{nope}}", {
      user: { name: "Ada" },
      item: 42,
    });
    expect(out).toBe("Hi Ada, item=42, missing=");
  });
});

describe("Data & Control Flow Nodes", () => {
  it("data.json_map extracts nested dot-paths and picks specified fields", async () => {
    const wf: WorkflowDocument = {
      id: "json-map-test",
      name: "JSON Map",
      description: "",
      version: "1.0.0",
      schemaVersion: "1.0",
      nodes: [
        {
          id: "csv",
          type: "input.csv_batch",
          position: { x: 0, y: 0 },
          params: { csv: "sku,product,price\nK1,Kettle,$89\nK2,Lamp,$129" },
        },
        {
          id: "map",
          type: "data.json_map",
          position: { x: 250, y: 0 },
          params: { pickFields: "sku,price" },
        },
      ],
      edges: [{ id: "e1", source: "csv", sourcePort: "table", target: "map", targetPort: "data" }],
    };
    const run = await executeWorkflow(wf);
    expect(run.status).toBe("completed");
    const mapped = run.nodeRuns.find((n) => n.nodeId === "map")?.outputs?.json?.data;
    expect(mapped).toEqual([
      { sku: "K1", price: "$89" },
      { sku: "K2", price: "$129" },
    ]);
  });

  it("data.merge_rows supports both concat and zip column merging", async () => {
    const makeWf = (mode: "concat" | "zip"): WorkflowDocument => ({
      id: `merge-${mode}`,
      name: "Merge",
      description: "",
      version: "1.0.0",
      schemaVersion: "1.0",
      nodes: [
        { id: "a", type: "input.csv_batch", position: { x: 0, y: 0 }, params: { csv: "id\n1\n2" } },
        { id: "b", type: "input.csv_batch", position: { x: 0, y: 150 }, params: { csv: "tag\nalpha\nbeta" } },
        { id: "m", type: "data.merge_rows", position: { x: 300, y: 80 }, params: { mode } },
      ],
      edges: [
        { id: "e1", source: "a", sourcePort: "table", target: "m", targetPort: "left" },
        { id: "e2", source: "b", sourcePort: "table", target: "m", targetPort: "right" },
      ],
    });
    const concatRun = await executeWorkflow(makeWf("concat"));
    expect((concatRun.nodeRuns.find((n) => n.nodeId === "m")?.outputs?.table?.data as unknown[]).length).toBe(4);

    const zipRun = await executeWorkflow(makeWf("zip"));
    expect(zipRun.nodeRuns.find((n) => n.nodeId === "m")?.outputs?.table?.data).toEqual([
      { id: "1", tag: "alpha" },
      { id: "2", tag: "beta" },
    ]);
  });

  it("data.filter filters rows by numeric gte and substring contains", async () => {
    const wf: WorkflowDocument = {
      id: "filter-test",
      name: "Filter",
      description: "",
      version: "1.0.0",
      schemaVersion: "1.0",
      nodes: [
        {
          id: "csv",
          type: "input.csv_batch",
          position: { x: 0, y: 0 },
          params: { csv: "title,score\nHook A,92\nHook B,61\nHook C,85" },
        },
        {
          id: "flt",
          type: "data.filter",
          position: { x: 250, y: 0 },
          params: { field: "score", operator: "gte", value: "80" },
        },
      ],
      edges: [{ id: "e1", source: "csv", sourcePort: "table", target: "flt", targetPort: "table" }],
    };
    const run = await executeWorkflow(wf);
    const rows = run.nodeRuns.find((n) => n.nodeId === "flt")?.outputs?.table?.data as Array<{ title: string }>;
    expect(rows.map((r) => r.title)).toEqual(["Hook A", "Hook C"]);
  });

  it("flow.switch routes exclusively to matching case and skips inactive branches", async () => {
    const wf: WorkflowDocument = {
      id: "switch-test",
      name: "Switch",
      description: "",
      version: "1.0.0",
      schemaVersion: "1.0",
      nodes: [
        { id: "in", type: "input.csv_batch", position: { x: 0, y: 0 }, params: { csv: "platform\ntiktok" } },
        {
          id: "sw",
          type: "flow.switch",
          position: { x: 200, y: 0 },
          params: { field: "platform", matchA: "youtube", matchB: "tiktok" },
        },
        { id: "outA", type: "output.save_asset", position: { x: 450, y: -80 }, params: { filename: "a.json" } },
        { id: "outB", type: "output.save_asset", position: { x: 450, y: 0 }, params: { filename: "b.json" } },
        { id: "outD", type: "output.save_asset", position: { x: 450, y: 80 }, params: { filename: "d.json" } },
      ],
      edges: [
        { id: "e0", source: "in", sourcePort: "firstRow", target: "sw", targetPort: "input" },
        { id: "e1", source: "sw", sourcePort: "caseA", target: "outA", targetPort: "asset" },
        { id: "e2", source: "sw", sourcePort: "caseB", target: "outB", targetPort: "asset" },
        { id: "e3", source: "sw", sourcePort: "default", target: "outD", targetPort: "asset" },
      ],
    };
    const run = await executeWorkflow(wf);
    expect(run.nodeRuns.find((n) => n.nodeId === "outA")?.status).toBe("skipped");
    expect(run.nodeRuns.find((n) => n.nodeId === "outB")?.status).toBe("completed");
    expect(run.nodeRuns.find((n) => n.nodeId === "outD")?.status).toBe("skipped");
  });

  it("flow.merge supports first strategy and flow.delay forwards payload", async () => {
    const wf: WorkflowDocument = {
      id: "merge-delay",
      name: "Merge Delay",
      description: "",
      version: "1.0.0",
      schemaVersion: "1.0",
      nodes: [
        { id: "t1", type: "input.text", position: { x: 0, y: 0 }, params: { text: "alpha" } },
        { id: "d1", type: "flow.delay", position: { x: 200, y: 0 }, params: { delayMs: 5 } },
        { id: "m1", type: "flow.merge", position: { x: 400, y: 0 }, params: { strategy: "first" } },
      ],
      edges: [
        { id: "e1", source: "t1", sourcePort: "text", target: "d1", targetPort: "in" },
        { id: "e2", source: "d1", sourcePort: "out", target: "m1", targetPort: "inA" },
      ],
    };
    const run = await executeWorkflow(wf, { dryRun: true });
    expect(run.status).toBe("completed");
    expect(run.nodeRuns.find((n) => n.nodeId === "m1")?.outputs?.out?.text).toBe("alpha");
  });

  it("executes inline flow.subgraph seamlessly during DAG execution", async () => {
    const sub: WorkflowDocument = {
      id: "mini-sub",
      name: "Mini Sub",
      description: "",
      version: "1.0.0",
      schemaVersion: "1.0",
      nodes: [{ id: "exp", type: "prompt.expand", position: { x: 0, y: 0 }, params: { style: "noir" } }],
      edges: [],
    };
    const wf: WorkflowDocument = {
      id: "with-sub",
      name: "With Subgraph",
      description: "",
      version: "1.0.0",
      schemaVersion: "1.0",
      nodes: [
        { id: "in1", type: "input.text", position: { x: 0, y: 0 }, params: { text: "neon alley" } },
        {
          id: "sg",
          type: "flow.subgraph",
          position: { x: 250, y: 0 },
          params: { subgraphId: "mini-sub", entryPort: "brief", exitPort: "prompt", subgraphWorkflow: sub },
        },
      ],
      edges: [{ id: "e1", source: "in1", sourcePort: "text", target: "sg", targetPort: "in" }],
    };
    const run = await executeWorkflow(wf, { dryRun: true });
    expect(run.status).toBe("completed");
    expect(run.nodeRuns.some((n) => n.nodeId === "sg__exp")).toBe(true);
  });
});

describe("Ecosystem Scoring Nodes", () => {
  it("ecosystem.thumblab_audit reports headline length without a fabricated image score", async () => {
    const makeCoverWf = (headline: string): WorkflowDocument => ({
      id: "thumb-audit",
      name: "Thumb Audit",
      description: "",
      version: "1.0.0",
      schemaVersion: "1.0",
      nodes: [
        { id: "img", type: "image.generate", position: { x: 0, y: 0 }, params: {} },
        { id: "txt", type: "input.text", position: { x: 0, y: 120 }, params: { text: headline } },
        { id: "aud", type: "ecosystem.thumblab_audit", position: { x: 260, y: 60 }, params: { platform: "youtube" } },
      ],
      edges: [
        { id: "e1", source: "img", sourcePort: "image", target: "aud", targetPort: "image" },
        { id: "e2", source: "txt", sourcePort: "text", target: "aud", targetPort: "headline" },
      ],
    });
    const shortRun = await executeWorkflow(makeCoverWf("Zero Cloud Cost"));
    const longRun = await executeWorkflow(
      makeCoverWf("This Is A Way Too Long YouTube Thumbnail Headline That Nobody Can Read On Mobile")
    );
    const short = shortRun.nodeRuns.find((n) => n.nodeId === "aud")!.outputs!.audit!.data;
    const long = longRun.nodeRuns.find((n) => n.nodeId === "aud")!.outputs!.audit!.data;
    expect(short).toMatchObject({ demoOnly: true, score: null, checks: { headlineWordCount: 3 }, recommendations: [] });
    expect(long).toMatchObject({ demoOnly: true, score: null, recommendations: [expect.any(String)] });
  });

  it("ecosystem.hotclip_score boosts clips with strong opening hook signals", async () => {
    const runHook = await executeWorkflow({
      id: "hc-hook",
      name: "Hook",
      description: "",
      version: "1.0.0",
      schemaVersion: "1.0",
      nodes: [
        { id: "t", type: "input.text", position: { x: 0, y: 0 }, params: { text: "Stop making this 90% cost mistake — 0ms cache!" } },
        { id: "s", type: "ecosystem.hotclip_score", position: { x: 250, y: 0 }, params: { minScore: 80 } },
      ],
      edges: [{ id: "e1", source: "t", sourcePort: "text", target: "s", targetPort: "transcript" }],
    });
    const data = runHook.nodeRuns.find((n) => n.nodeId === "s")?.outputs?.scorecard?.data as {
      score: number;
      passedThreshold: boolean;
      highlights: unknown[];
    };
    expect(data.score).toBeGreaterThanOrEqual(88);
    expect(data.passedThreshold).toBe(true);
    expect(data.highlights.length).toBeGreaterThanOrEqual(2);
  });
});

describe("BrowserStudioEngine, MemoryCasStore & Parallel Worker Pool", () => {
  it("exports & re-imports full BrowserStudioEngine snapshot preserving CAS hits and run history", async () => {
    const engine1 = new BrowserStudioEngine();
    engine1.saveWorkflow(AI_SHORT_DRAMA_TEMPLATE);
    await engine1.runWorkflow(AI_SHORT_DRAMA_TEMPLATE);
    await engine1.runBatch(ECOMMERCE_BATCH_ADS_TEMPLATE, {
      csv: "sku,product,benefit,price\nP1,Stand,Light,$39",
    });

    const snap = engine1.exportSnapshot();
    const engine2 = new BrowserStudioEngine();
    engine2.importSnapshot(snap);

    expect(engine2.getRuns()).toHaveLength(1);
    expect(engine2.getBatches()).toHaveLength(1);
    expect(engine2.listWorkflows()).toHaveLength(1);

    // Rerunning in engine2 hits imported CAS cache!
    const rerun = await engine2.runWorkflow(AI_SHORT_DRAMA_TEMPLATE);
    expect(rerun.cacheHits).toBe(AI_SHORT_DRAMA_TEMPLATE.nodes.length);
    expect(rerun.costUsd).toBe(0);
  });

  it("emits ordered live RunEvents (run:start -> node:* -> run:done)", async () => {
    const engine = new BrowserStudioEngine();
    const { events, onEvent } = engine.createEventCollector();
    await engine.runWorkflow(AI_SHORT_DRAMA_TEMPLATE, { onEvent });
    expect(events[0]?.type).toBe("run:start");
    expect(events[events.length - 1]?.type).toBe("run:done");
    expect(events.some((e) => e.type === "node:done")).toBe(true);

    const { events: events2, onEvent: onEvent2 } = engine.createEventCollector();
    await engine.runWorkflow(AI_SHORT_DRAMA_TEMPLATE, { onEvent: onEvent2 });
    expect(events2.filter((e) => e.type === "node:cache_hit")).toHaveLength(
      AI_SHORT_DRAMA_TEMPLATE.nodes.length
    );
  });

  it("invalidates only changed node and downstream when mid-graph param changes", async () => {
    const runner = new WorkflowRunner();
    const wf1 = structuredClone(AI_SHORT_DRAMA_TEMPLATE);
    const run1 = await runner.execute(wf1, { dryRun: true });
    expect(run1.cacheMisses).toBe(wf1.nodes.length);

    // Mutate only `burn_captions` fontSize (affects burn_captions + deliverable_zip = 2 nodes)
    const wf2 = structuredClone(AI_SHORT_DRAMA_TEMPLATE);
    wf2.nodes.find((n) => n.id === "burn_captions")!.params.fontSize = 64;

    const run2 = await runner.execute(wf2, { dryRun: true });
    expect(run2.cacheMisses).toBe(2);
    expect(run2.cacheHits).toBe(wf2.nodes.length - 2);
    expect(run2.costUsd).toBe(0); // Only free local nodes recomputed!
    expect(run2.costSavedUsd).toBeCloseTo(run1.costUsd, 5);
  });

  it("evicts LRU entries in MemoryCasStore when maxBytes budget is exceeded", async () => {
    const cas = new MemoryCasStore();
    await cas.set({ hash: "h1", nodeType: "a", nodeVersion: "1", mimeType: "text/plain", byteSize: 500, outputs: {}, costUsd: 0.01 });
    await new Promise((r) => setTimeout(r, 5));
    await cas.set({ hash: "h2", nodeType: "b", nodeVersion: "1", mimeType: "text/plain", byteSize: 500, outputs: {}, costUsd: 0.01 });
    await new Promise((r) => setTimeout(r, 5));
    await cas.set({ hash: "h3", nodeType: "c", nodeVersion: "1", mimeType: "text/plain", byteSize: 500, outputs: {}, costUsd: 0.01 });

    const pruned = await cas.prune({ maxBytes: 1000 });
    expect(pruned.removedCount).toBe(1);
    expect(await cas.has("h1")).toBe(false);
    expect(await cas.has("h2")).toBe(true);
    expect(await cas.has("h3")).toBe(true);
  });

  it("executes parallel sibling nodes concurrently up to maxConcurrency", async () => {
    let active = 0;
    let peakActive = 0;
    const reg = new Map<string, NodeDefinition>(NODE_REGISTRY);
    reg.set("test.sleep", {
      type: "test.sleep",
      version: "1.0.0",
      category: "data_flow",
      labelEn: "Sleep",
      labelZh: "并行测试",
      descriptionEn: "",
      descriptionZh: "",
      estimatedCostUsd: 0,
      inputs: [],
      outputs: [{ id: "out", labelEn: "Out", labelZh: "出", type: "text" }],
      params: [{ key: "tag", labelEn: "Tag", labelZh: "标识", type: "string", defaultValue: "x" }],
      async execute(ctx) {
        active += 1;
        peakActive = Math.max(peakActive, active);
        await new Promise((r) => setTimeout(r, 40));
        active -= 1;
        return {
          outputs: {
            out: {
              type: "text",
              mimeType: "text/plain",
              data: ctx.params.tag,
              text: String(ctx.params.tag),
              byteSize: 4,
              preview: { kind: "text", summary: String(ctx.params.tag) },
            },
          },
        };
      },
    });

    const wf: WorkflowDocument = {
      id: "parallel-4",
      name: "Parallel 4",
      description: "",
      version: "1.0.0",
      schemaVersion: "1.0",
      nodes: [
        { id: "p1", type: "test.sleep", position: { x: 0, y: 0 }, params: { tag: "1" } },
        { id: "p2", type: "test.sleep", position: { x: 0, y: 100 }, params: { tag: "2" } },
        { id: "p3", type: "test.sleep", position: { x: 0, y: 200 }, params: { tag: "3" } },
        { id: "p4", type: "test.sleep", position: { x: 0, y: 300 }, params: { tag: "4" } },
      ],
      edges: [],
    };

    const run = await executeWorkflow(wf, { registry: reg, maxConcurrency: 3 });
    expect(run.status).toBe("completed");
    expect(peakActive).toBe(3);
  });
});
