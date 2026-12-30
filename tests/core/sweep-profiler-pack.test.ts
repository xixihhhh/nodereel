import { execFile } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { afterEach, describe, expect, it } from "vitest";
import {
  LOCAL_DELIVERY_TEMPLATE,
  MemoryCasStore,
  NODE_REGISTRY,
  NodeReelWorkspace,
  applySweepAssignments,
  buildDeterministicZip,
  checkFfmpegAvailable,
  createStudioServer,
  expandParameterGrid,
  exportWorkflowPack,
  parseAxisSpec,
  parseZipArchive,
  profileRun,
  renderFlamegraphSvg,
  runParameterSweep,
  suggestSweepAxes,
  validateZipEntryPath,
  verifyWorkflowPack,
  type NodeDefinition,
  type RunRecord,
  type WorkflowDocument,
} from "../../src/index.js";

const execFileAsync = promisify(execFile);
const CLI_DIST = resolve("dist/cli/index.js");
const hasFfmpeg = await checkFfmpegAvailable();
const itFfmpeg = hasFfmpeg ? it : it.skip;

const tempDirs: string[] = [];
function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), `nodereel-w7-${prefix}-`));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

/** Helper to craft an arbitrary raw PKZIP archive bypassing validateZipEntryPath for security tests. */
function craftRawZip(entries: Array<{ rawName: string; bytes: Uint8Array; unixMode?: number; crcOverride?: number }>): Uint8Array {
  const enc = new TextEncoder();
  const crcTable = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crcTable[i] = c >>> 0;
  }
  const calcCrc = (buf: Uint8Array) => {
    let c = 0xffffffff;
    for (const b of buf) c = crcTable[(c ^ b) & 0xff]! ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };

  const locals: Uint8Array[] = [];
  const centrals: Uint8Array[] = [];
  let offset = 0;
  for (const e of entries) {
    const nameBytes = enc.encode(e.rawName);
    const crc = e.crcOverride ?? calcCrc(e.bytes);
    const local = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0x0800, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, e.bytes.length, true);
    lv.setUint32(22, e.bytes.length, true);
    lv.setUint16(26, nameBytes.length, true);
    local.set(nameBytes, 30);

    const central = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(central.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, (3 << 8) | 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, e.bytes.length, true);
    cv.setUint32(24, e.bytes.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint32(38, ((e.unixMode ?? 0o100644) << 16) >>> 0, true);
    cv.setUint32(42, offset, true);
    central.set(nameBytes, 46);

    locals.push(local, e.bytes);
    centrals.push(central);
    offset += local.length + e.bytes.length;
  }
  const centralSize = centrals.reduce((s, p) => s + p.length, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);

  const out = new Uint8Array(offset + centralSize + 22);
  let pos = 0;
  for (const p of locals) { out.set(p, pos); pos += p.length; }
  for (const p of centrals) { out.set(p, pos); pos += p.length; }
  out.set(eocd, pos);
  return out;
}

describe("Batch Parameter Sweep Matrix Runner & CAS Cross-Variant Deduplication", () => {
  it("expands multi-dimensional Cartesian parameter grids deterministically and validates bounds", () => {
    const combos = expandParameterGrid([
      { key: "aspect", values: ["16:9", "9:16"] },
      { key: "fps", values: [24, 30, 60] },
    ]);
    expect(combos).toHaveLength(6);
    expect(combos[0]).toMatchObject({
      cellIndex: 0,
      cellId: "cell_0",
      params: { aspect: "16:9", fps: 24 },
    });
    expect(combos[5]).toMatchObject({
      cellIndex: 5,
      cellId: "cell_5",
      params: { aspect: "9:16", fps: 60 },
    });

    expect(() => expandParameterGrid([])).toThrow(/at least one axis/i);
    expect(() => expandParameterGrid([{ key: "fps", values: [] }])).toThrow(/at least one value/i);
    expect(() =>
      expandParameterGrid([
        { key: "fps", values: [24] },
        { key: "fps", values: [30] },
      ])
    ).toThrow(/Duplicate sweep axis/i);
    expect(() =>
      expandParameterGrid(
        [
          { key: "a", values: [1, 2, 3, 4] },
          { key: "b", values: [1, 2, 3, 4] },
        ],
        10
      )
    ).toThrow(/exceeding maxCombinations/i);

    expect(parseAxisSpec("trim.endSec=0.6,1.0")).toEqual({
      key: "trim.endSec",
      values: [0.6, 1],
    });
    expect(parseAxisSpec("flag=true,false")).toEqual({
      key: "flag",
      values: [true, false],
    });
  });

  it("executes shared upstream node STRICTLY ONCE across a parallel 2x2 sweep via CAS lock + deduplication", async () => {
    const counts = { shared: 0, stageA: 0, stageB: 0 };

    const makeTextArtifact = (text: string) => ({
      type: "text" as const,
      mimeType: "text/plain",
      data: text,
      text,
      byteSize: text.length,
      preview: { kind: "text" as const, summary: text },
    });

    const registry = new Map<string, NodeDefinition>([
      [
        "test.shared",
        {
          type: "test.shared",
          version: "1.0.0",
          category: "input",
          labelEn: "Shared Upstream",
          labelZh: "公共上游",
          descriptionEn: "Expensive shared upstream step",
          descriptionZh: "耗时公共上游",
          estimatedCostUsd: 0,
          inputs: [],
          outputs: [{ id: "out", labelEn: "Out", labelZh: "输出", type: "text" }],
          params: [{ key: "seed", labelEn: "Seed", labelZh: "种子", type: "number", defaultValue: 42 }],
          async execute(ctx) {
            counts.shared += 1;
            // Delay to force all 4 parallel sweep cells to contend on the exact same cacheKey
            await new Promise((r) => setTimeout(r, 25));
            return {
              executionMode: "real",
              verified: true,
              outputs: { out: makeTextArtifact(`shared:${ctx.params.seed}`) },
            };
          },
        },
      ],
      [
        "test.stage_a",
        {
          type: "test.stage_a",
          version: "1.0.0",
          category: "data_flow",
          labelEn: "Filter Stage A",
          labelZh: "滤镜阶段 A",
          descriptionEn: "Parameterized by filter preset",
          descriptionZh: "按滤镜参数变化",
          estimatedCostUsd: 0,
          inputs: [{ id: "in", labelEn: "In", labelZh: "输入", type: "text", required: true }],
          outputs: [{ id: "out", labelEn: "Out", labelZh: "输出", type: "text" }],
          params: [{ key: "filter", labelEn: "Filter", labelZh: "滤镜", type: "string", defaultValue: "clean" }],
          async execute(ctx) {
            counts.stageA += 1;
            await new Promise((r) => setTimeout(r, 15));
            return {
              executionMode: "real",
              verified: true,
              outputs: { out: makeTextArtifact(`${ctx.inputs.in?.text}|f=${ctx.params.filter}`) },
            };
          },
        },
      ],
      [
        "test.stage_b",
        {
          type: "test.stage_b",
          version: "1.0.0",
          category: "output",
          labelEn: "Render Stage B",
          labelZh: "渲染阶段 B",
          descriptionEn: "Parameterized by fps",
          descriptionZh: "按帧率参数变化",
          estimatedCostUsd: 0,
          inputs: [{ id: "in", labelEn: "In", labelZh: "输入", type: "text", required: true }],
          outputs: [{ id: "out", labelEn: "Out", labelZh: "输出", type: "text" }],
          params: [{ key: "fps", labelEn: "FPS", labelZh: "帧率", type: "number", defaultValue: 24 }],
          async execute(ctx) {
            counts.stageB += 1;
            await new Promise((r) => setTimeout(r, 10));
            return {
              executionMode: "real",
              verified: true,
              outputs: { out: makeTextArtifact(`${ctx.inputs.in?.text}|fps=${ctx.params.fps}`) },
            };
          },
        },
      ],
    ]);

    const wf: WorkflowDocument = {
      id: "sweep-cas-proof",
      name: "Sweep CAS Proof",
      description: "Verifies shared upstream executes strictly once",
      version: "1.0.0",
      schemaVersion: "1.0",
      nodes: [
        { id: "shared", type: "test.shared", label: "Shared Upstream", position: { x: 0, y: 0 }, params: { seed: 42 } },
        { id: "stageA", type: "test.stage_a", label: "Filter Stage A", position: { x: 200, y: 0 }, params: { filter: "clean" } },
        { id: "stageB", type: "test.stage_b", label: "Render Stage B", position: { x: 400, y: 0 }, params: { fps: 24 } },
      ],
      edges: [
        { id: "e1", source: "shared", sourcePort: "out", target: "stageA", targetPort: "in" },
        { id: "e2", source: "stageA", sourcePort: "out", target: "stageB", targetPort: "in" },
      ],
    };

    const cas = new MemoryCasStore();
    const sweep = await runParameterSweep(
      wf,
      {
        axes: [
          { key: "stageA.filter", values: ["noir", "vivid"] },
          { key: "fps", values: [24, 60] },
        ],
        schedule: "parallel",
        maxConcurrency: 4,
      },
      { cas, registry, dryRun: true }
    );

    expect(sweep.status).toBe("completed");
    expect(sweep.totalCombinations).toBe(4);
    expect(sweep.completedCombinations).toBe(4);

    // STRICT ASSERTION: shared upstream executed ONLY ONCE across all 4 parallel combinations!
    expect(counts.shared).toBe(1);
    // stageA executed ONLY TWICE (once per unique filter)!
    expect(counts.stageA).toBe(2);
    // stageB executed 4 times (4 unique filter x fps combinations)!
    expect(counts.stageB).toBe(4);

    const sharedReuse = sweep.nodeReuseSummary.find((n) => n.nodeId === "shared");
    expect(sharedReuse).toMatchObject({ executions: 1, cacheHits: 3, cacheMisses: 1, hitRate: 0.75 });
    const stageAReuse = sweep.nodeReuseSummary.find((n) => n.nodeId === "stageA");
    expect(stageAReuse).toMatchObject({ executions: 2, cacheHits: 2, cacheMisses: 2, hitRate: 0.5 });

    expect(sweep.totalCacheHits).toBe(5);
    expect(sweep.totalCacheMisses).toBe(7);
    expect(new Set(sweep.cells.map((c) => c.outputHash)).size).toBe(4);

    // Running the same sweep serially immediately afterwards hits 100% CAS (0 new executions!)
    const serialSweep = await runParameterSweep(
      wf,
      {
        axes: [
          { key: "stageA.filter", values: ["noir", "vivid"] },
          { key: "fps", values: [24, 60] },
        ],
        schedule: "serial",
      },
      { cas, registry, dryRun: true }
    );
    expect(counts.shared).toBe(1);
    expect(counts.stageA).toBe(2);
    expect(counts.stageB).toBe(4);
    expect(serialSweep.totalCacheHits).toBe(12);
    expect(serialSweep.totalCacheMisses).toBe(0);
    expect(serialSweep.overallCacheHitRate).toBe(1);
  });

  it("supports template variable substitution (var:topic) without invalidating unrelated upstream nodes", () => {
    const wf: WorkflowDocument = {
      id: "var-sweep",
      name: "Var Sweep",
      description: "",
      version: "1",
      schemaVersion: "1.0",
      nodes: [
        { id: "fixed", type: "input.text", position: { x: 0, y: 0 }, params: { text: "static prompt" } },
        { id: "templated", type: "input.text", position: { x: 200, y: 0 }, params: { text: "Ad for {{topic}}" } },
      ],
      edges: [],
    };
    const { workflow: applied, appliedOverrides } = applySweepAssignments(
      wf,
      [{ key: "var:topic", values: ["Kettle", "Lamp"] }],
      { "var:topic": "Kettle" },
      NODE_REGISTRY
    );
    expect(applied.nodes[0]!.params.text).toBe("static prompt");
    expect(applied.nodes[1]!.params.text).toBe("Ad for Kettle");
    expect(appliedOverrides).toEqual({ templated: { text: "Ad for Kettle" } });
    expect(suggestSweepAxes(LOCAL_DELIVERY_TEMPLATE)).toHaveLength(2);
  });
});

describe("Run Profiler, Critical Path DP & SVG Flamegraph Export", () => {
  it("computes the exact DAG critical path on an asymmetric diamond graph and exports valid SVG", () => {
    const diamondWorkflow: WorkflowDocument = {
      id: "diamond",
      name: "Diamond Benchmark",
      description: "",
      version: "1",
      schemaVersion: "1.0",
      nodes: [
        { id: "root", type: "input.text", label: "Root", position: { x: 0, y: 0 }, params: {} },
        { id: "fast", type: "data.template", label: "Fast Branch", position: { x: 200, y: 0 }, params: {} },
        { id: "slow", type: "data.template", label: "Slow Branch", position: { x: 200, y: 120 }, params: {} },
        { id: "sink", type: "output.save_asset", label: "Sink", position: { x: 400, y: 60 }, params: {} },
      ],
      edges: [
        { id: "e1", source: "root", sourcePort: "text", target: "fast", targetPort: "data" },
        { id: "e2", source: "root", sourcePort: "text", target: "slow", targetPort: "data" },
        { id: "e3", source: "fast", sourcePort: "text", target: "sink", targetPort: "asset" },
        { id: "e4", source: "slow", sourcePort: "text", target: "sink", targetPort: "asset" },
      ],
    };

    const run: RunRecord = {
      id: "run_diamond_1",
      workflowId: "diamond",
      workflowName: "Diamond Benchmark",
      status: "completed",
      verified: true,
      mode: "local",
      dryRun: false,
      startedAt: "2026-12-30T00:00:00.000Z",
      finishedAt: "2026-12-30T00:00:00.120Z",
      durationMs: 120,
      totalNodes: 4,
      cacheHits: 0,
      cacheMisses: 4,
      costUsd: 0,
      costSavedUsd: 0,
      nodeRuns: [
        {
          id: "nr1", runId: "run_diamond_1", nodeId: "root", nodeType: "input.text", nodeLabel: "Root",
          status: "completed", executionMode: "real", verified: true, cacheHit: false, cacheKey: "k1",
          startedAt: "2026-12-30T00:00:00.000Z", finishedAt: "2026-12-30T00:00:00.010Z",
          startOffsetMs: 0, endOffsetMs: 10, durationMs: 10, costUsd: 0, costSavedUsd: 0, attempts: 1,
        },
        {
          id: "nr2", runId: "run_diamond_1", nodeId: "fast", nodeType: "data.template", nodeLabel: "Fast Branch",
          status: "completed", executionMode: "real", verified: true, cacheHit: false, cacheKey: "k2",
          startedAt: "2026-12-30T00:00:00.010Z", finishedAt: "2026-12-30T00:00:00.025Z",
          startOffsetMs: 10, endOffsetMs: 25, durationMs: 15, costUsd: 0, costSavedUsd: 0, attempts: 1,
        },
        {
          id: "nr3", runId: "run_diamond_1", nodeId: "slow", nodeType: "data.template", nodeLabel: "Slow Branch",
          status: "completed", executionMode: "real", verified: true, cacheHit: false, cacheKey: "k3",
          startedAt: "2026-12-30T00:00:00.010Z", finishedAt: "2026-12-30T00:00:00.095Z",
          startOffsetMs: 10, endOffsetMs: 95, durationMs: 85, costUsd: 0, costSavedUsd: 0, attempts: 1,
        },
        {
          id: "nr4", runId: "run_diamond_1", nodeId: "sink", nodeType: "output.save_asset", nodeLabel: "Sink",
          status: "completed", executionMode: "real", verified: true, cacheHit: false, cacheKey: "k4",
          startedAt: "2026-12-30T00:00:00.095Z", finishedAt: "2026-12-30T00:00:00.115Z",
          startOffsetMs: 95, endOffsetMs: 115, durationMs: 20, costUsd: 0, costSavedUsd: 0, attempts: 1,
        },
      ],
    };

    const prof = profileRun(run, diamondWorkflow);
    expect(prof.criticalPath).toEqual(["root", "slow", "sink"]);
    expect(prof.criticalPathDurationMs).toBe(115);
    expect(prof.laneCount).toBeGreaterThanOrEqual(2);
    expect(prof.spans.find((s) => s.nodeId === "slow")?.isCritical).toBe(true);
    expect(prof.spans.find((s) => s.nodeId === "fast")?.isCritical).toBe(false);

    const svgEn = renderFlamegraphSvg(prof, { locale: "en" });
    expect(svgEn).toContain("<svg ");
    expect(svgEn).toContain("Diamond Benchmark");
    expect(svgEn).toContain('data-node-id="slow" data-cache-hit="false" data-critical="true"');
    expect(svgEn).toContain("CRITICAL PATH");

    const svgZh = renderFlamegraphSvg(prof, { locale: "zh" });
    expect(svgZh).toContain("关键路径");
    expect(svgZh).toContain("CAS 缓存命中");
  });
});

describe("Portable .nodereel.zip Workflow Pack Export, Determinism & Security Verification", () => {
  it("exports deterministic byte-identical .nodereel.zip archives and verifies exact round-trip reproduction", () => {
    const sweep = {
      axes: [
        { key: "trim.endSec", values: [0.6, 1.0] },
        { key: "save.filename", values: ["cut-a.mp4", "cut-b.mp4"] },
      ],
      schedule: "parallel" as const,
      maxConcurrency: 4,
    };
    const assets = [
      { path: "assets/sample-brief.txt", content: "Deterministic brief content\n" },
    ];

    const pack1 = exportWorkflowPack({ workflow: LOCAL_DELIVERY_TEMPLATE, sweep, assets });
    const pack2 = exportWorkflowPack({ workflow: LOCAL_DELIVERY_TEMPLATE, sweep, assets });

    expect(pack1.packSha256).toBe(pack2.packSha256);
    expect(Buffer.compare(Buffer.from(pack1.zipBytes), Buffer.from(pack2.zipBytes))).toBe(0);
    expect(pack1.filename).toBe("local-delivery.nodereel.zip");

    const verified = verifyWorkflowPack(pack1.zipBytes);
    expect(verified.valid, verified.errors.join("; ")).toBe(true);
    expect(verified.workflow).toEqual(LOCAL_DELIVERY_TEMPLATE);
    expect(verified.sweep).toEqual(sweep);
    expect(verified.assets).toHaveLength(1);
    expect(new TextDecoder().decode(verified.assets[0]!.bytes)).toBe("Deterministic brief content\n");
  });

  it("rejects CRC-32 corruption, SHA-256 content tampering, manifest tampering, and rogue unlisted files", () => {
    const pack = exportWorkflowPack({ workflow: LOCAL_DELIVERY_TEMPLATE });
    const files = parseZipArchive(pack.zipBytes);

    // 1. Single-byte corruption inside ZIP payload (CRC-32 mismatch)
    const flipped = new Uint8Array(pack.zipBytes);
    flipped[50] = flipped[50]! ^ 0xff;
    const corruptReport = verifyWorkflowPack(flipped);
    expect(corruptReport.valid).toBe(false);

    // 2. Re-zipped tampered workflow.nodereel.json (valid CRC-32, stale SHA-256)
    const tamperedWorkflow = new TextEncoder().encode(
      new TextDecoder().decode(files.get("workflow.nodereel.json")!).replace("Local delivery", "Tampered delivery")
    );
    const tamperedEntries = [...files.entries()].map(([path, bytes]) => ({
      path,
      bytes: path === "workflow.nodereel.json" ? tamperedWorkflow : bytes,
    }));
    const tamperedZip = buildDeterministicZip(tamperedEntries);
    const tamperedReport = verifyWorkflowPack(tamperedZip);
    expect(tamperedReport.valid).toBe(false);
    expect(tamperedReport.errors.some((e) => e.includes("SHA-256 mismatch"))).toBe(true);

    // 3. Re-zipped tampered manifest.json (stale SHA256SUMS.txt)
    const tamperedManifest = new TextEncoder().encode(
      new TextDecoder().decode(files.get("manifest.json")!).replace("Local delivery", "Evil")
    );
    const manifestTamperedZip = buildDeterministicZip(
      [...files.entries()].map(([path, bytes]) => ({
        path,
        bytes: path === "manifest.json" ? tamperedManifest : bytes,
      }))
    );
    const manifestReport = verifyWorkflowPack(manifestTamperedZip);
    expect(manifestReport.valid).toBe(false);
    expect(manifestReport.errors.some((e) => e.includes("manifest.json"))).toBe(true);

    // 4. Rogue undeclared file injected into ZIP
    const rogueZip = buildDeterministicZip([
      ...[...files.entries()].map(([path, bytes]) => ({ path, bytes })),
      { path: "assets/rogue.sh", bytes: new TextEncoder().encode("echo pwn\n") },
    ]);
    const rogueReport = verifyWorkflowPack(rogueZip);
    expect(rogueReport.valid).toBe(false);
    expect(rogueReport.errors.some((e) => e.includes("Undeclared file"))).toBe(true);
  });

  it("blocks path traversal, backslashes, absolute paths, POSIX symlinks, duplicate entries, and prototype pollution", () => {
    for (const dangerous of [
      "../escape.txt",
      "assets/../../etc/passwd",
      "/etc/passwd",
      "C:/Windows/win.ini",
      "assets\\evil.txt",
      "./hidden",
      "assets/.",
    ]) {
      expect(() => validateZipEntryPath(dangerous)).toThrow();
      const maliciousZip = craftRawZip([
        { rawName: dangerous, bytes: new TextEncoder().encode("bad") },
      ]);
      const report = verifyWorkflowPack(maliciousZip);
      expect(report.valid, dangerous).toBe(false);
      expect(report.errors[0]).toMatch(/traversal|Invalid ZIP entry/i);
    }

    // POSIX symlink rejection
    const symlinkZip = craftRawZip([
      { rawName: "assets/link", bytes: new TextEncoder().encode("/etc/passwd"), unixMode: 0o120777 },
    ]);
    const symlinkReport = verifyWorkflowPack(symlinkZip);
    expect(symlinkReport.valid).toBe(false);
    expect(symlinkReport.errors[0]).toMatch(/symbolic link/i);

    // Duplicate entry shadowing rejection
    const dupZip = craftRawZip([
      { rawName: "workflow.nodereel.json", bytes: new TextEncoder().encode("{}") },
      { rawName: "workflow.nodereel.json", bytes: new TextEncoder().encode("{}") },
    ]);
    const dupReport = verifyWorkflowPack(dupZip);
    expect(dupReport.valid).toBe(false);
    expect(dupReport.errors[0]).toMatch(/duplicate/i);

    // Reserved JSON prototype pollution key in manifest.json
    const protoZip = craftRawZip([
      { rawName: "manifest.json", bytes: new TextEncoder().encode('{"__proto__":{"polluted":true}}') },
      { rawName: "workflow.nodereel.json", bytes: new TextEncoder().encode("{}") },
      { rawName: "SHA256SUMS.txt", bytes: new TextEncoder().encode("") },
    ]);
    const protoReport = verifyWorkflowPack(protoZip);
    expect(protoReport.valid).toBe(false);
    expect(protoReport.errors[0]).toMatch(/Reserved property|Invalid JSON/i);
  });
});

describe("CLI (sweep / profile / pack export|verify) & Local Studio REST Endpoints", () => {
  itFfmpeg("runs real FFmpeg 2x2 sweep on local-delivery via NodeReelWorkspace reusing shared upstream via Disk CAS", async () => {
    const dir = makeTempDir("real-sweep");
    const ws = new NodeReelWorkspace(dir);
    try {
      const sweep = await ws.runSweep(
        LOCAL_DELIVERY_TEMPLATE,
        {
          axes: [
            { key: "trim.endSec", values: [0.6, 1.0] },
            { key: "save.filename", values: ["cut-a.mp4", "cut-b.mp4"] },
          ],
          schedule: "parallel",
          maxConcurrency: 4,
        },
        { dryRun: false }
      );
      expect(sweep.status).toBe("completed");
      expect(sweep.completedCombinations).toBe(4);
      expect(sweep.cells.every((c) => c.verified)).toBe(true);
      // Shared upstream `src` and `probe` executed strictly ONCE!
      expect(sweep.nodeReuseSummary.find((n) => n.nodeId === "src")).toMatchObject({
        executions: 1,
        cacheHits: 3,
      });
      expect(sweep.nodeReuseSummary.find((n) => n.nodeId === "probe")).toMatchObject({
        executions: 1,
        cacheHits: 3,
      });
    } finally {
      ws.close();
    }
  });

  it("exercises CLI sweep, profile, pack export/verify and Studio HTTP endpoints end-to-end", async () => {
    const dir = makeTempDir("cli-rest");
    const wsDir = join(dir, ".nodereel");
    const sweepSvg = join(dir, "sweep.svg");
    const profileSvg = join(dir, "profile.svg");
    const packZipPath = join(dir, "delivery.nodereel.zip");
    const sampleAsset = join(dir, "notes.txt");
    writeFileSync(sampleAsset, "hello pack asset\n", "utf8");

    // 1. CLI sweep + SVG export
    const sweepCli = await execFileAsync(process.execPath, [
      CLI_DIST,
      "sweep",
      "local-delivery",
      "--axis",
      "trim.endSec=0.6,1.0",
      "--axis",
      "save.filename=a.mp4,b.mp4",
      "--dry-run",
      "--svg",
      sweepSvg,
      "--workspace",
      wsDir,
      "--json",
    ]);
    const sweepJson = JSON.parse(sweepCli.stdout);
    expect(sweepJson.status).toBe("completed");
    expect(sweepJson.totalCombinations).toBe(4);
    expect(sweepJson.nodeReuseSummary.find((n: { nodeId: string }) => n.nodeId === "src").executions).toBe(1);
    expect(readFileSync(sweepSvg, "utf8")).toContain("<svg ");

    // 2. CLI profile existing runId + SVG export
    const firstRunId = sweepJson.cells[0].runId as string;
    const profCli = await execFileAsync(process.execPath, [
      CLI_DIST,
      "profile",
      firstRunId,
      "--svg",
      profileSvg,
      "--workspace",
      wsDir,
      "--json",
    ]);
    const profJson = JSON.parse(profCli.stdout);
    expect(profJson.profile.runId).toBe(firstRunId);
    expect(profJson.profile.spans.length).toBe(5);
    expect(readFileSync(profileSvg, "utf8")).toContain("<svg ");

    // 3. CLI pack export & verify
    const exportCli = await execFileAsync(process.execPath, [
      CLI_DIST,
      "pack",
      "export",
      "local-delivery",
      "--out",
      packZipPath,
      "--asset",
      sampleAsset,
      "--json",
    ]);
    const exportJson = JSON.parse(exportCli.stdout);
    expect(exportJson.packSha256).toMatch(/^[a-f0-9]{64}$/);

    const verifyCli = await execFileAsync(process.execPath, [
      CLI_DIST,
      "pack",
      "verify",
      packZipPath,
      "--json",
    ]);
    const verifyJson = JSON.parse(verifyCli.stdout);
    expect(verifyJson.valid).toBe(true);
    expect(verifyJson.workflowId).toBe("local-delivery");
    expect(verifyJson.assets.some((a: { path: string }) => a.path === "assets/notes.txt")).toBe(true);

    // 4. Studio HTTP Server REST endpoints
    const srv = await createStudioServer({
      port: 0,
      host: "127.0.0.1",
      workspaceDir: join(dir, ".studio-ws"),
      staticDir: resolve("docs"),
    });
    try {
      const sweepRes = await fetch(`${srv.url}/api/sweep`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          workflowId: "local-delivery",
          axes: [
            { key: "trim.endSec", values: [0.6, 1.0] },
            { key: "save.filename", values: ["a.mp4", "b.mp4"] },
          ],
          dryRun: true,
        }),
      });
      expect(sweepRes.status).toBe(200);
      const { sweep } = (await sweepRes.json()) as { sweep: { totalCombinations: number; cells: Array<{ runId: string }> } };
      expect(sweep.totalCombinations).toBe(4);

      const profRes = await fetch(`${srv.url}/api/runs/${sweep.cells[0]!.runId}/profile`);
      expect(profRes.status).toBe(200);
      const profBody = (await profRes.json()) as { profile: { spans: unknown[] }; svg: string };
      expect(profBody.profile.spans).toHaveLength(5);
      expect(profBody.svg).toContain("<svg ");

      const packExportRes = await fetch(`${srv.url}/api/pack/export`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ workflowId: "local-delivery" }),
      });
      expect(packExportRes.status).toBe(200);
      const packBody = (await packExportRes.json()) as { base64: string; packSha256: string };

      const packVerifyRes = await fetch(`${srv.url}/api/pack/verify`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ base64: packBody.base64 }),
      });
      expect(packVerifyRes.status).toBe(200);
      const verifyBody = (await packVerifyRes.json()) as { valid: boolean; packSha256: string };
      expect(verifyBody.valid).toBe(true);
      expect(verifyBody.packSha256).toBe(packBody.packSha256);
    } finally {
      await srv.close();
    }
  });
});
