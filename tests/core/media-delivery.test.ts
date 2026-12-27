import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ByokAiClient, checkFfmpegAvailable, createStudioServer, executeWorkflow, NodeReelWorkspace, probeMediaFile,
  type RunRecord, type WorkflowDocument, type WorkflowNode,
} from "../../src/index.js";

const ff = (...args: string[]) => execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", ...args]);
const sha = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
const digest = (path: string) => sha(readFileSync(path));
const available = await checkFfmpegAvailable();
const fullFilters = available && execFileSync("ffmpeg", ["-hide_banner", "-filters"], { encoding: "utf8" });
const allMedia = fullFilters && ["subtitles", "drawtext", "xstack", "xfade", "colorkey"].every((f) => fullFilters.includes(" " + f + " "));
let dir: string;
let workspace: NodeReelWorkspace;
function setup() {
  dir = mkdtempSync(join(tmpdir(), "nodereel me'dia-"));
  workspace = new NodeReelWorkspace(join(dir, "workspace"));
}
afterEach(() => {
  vi.unstubAllGlobals();
  workspace?.close();
  if (dir) rmSync(dir, { recursive: true, force: true });
});

function video(path: string, color: string, duration = 2) {
  ff("-f", "lavfi", "-i", `color=c=${color}:s=320x180:r=30:d=${duration}`, "-f", "lavfi", "-i",
    `sine=frequency=440:sample_rate=48000:duration=${duration}`, "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", path);
}
function node(id: string, type: string, params: Record<string, unknown> = {}): WorkflowNode {
  return { id, type, params, position: { x: 0, y: 0 } };
}
function graph(nodes: WorkflowNode[], wires: string[]): WorkflowDocument {
  return {
    id: "media", name: "Real media", description: "", schemaVersion: "1.0", version: "1", nodes,
    edges: wires.map((wire, i) => {
      const [source, sourcePort, target, targetPort] = wire.split(" ") as [string, string, string, string];
      return { id: String(i), source, sourcePort, target, targetPort };
    }),
  };
}
function output(run: RunRecord, id: string, port = "video") {
  return run.nodeRuns.find((r) => r.nodeId === id)!.outputs![port]!;
}
function pixels(path: string, second = 0) {
  return ff("-ss", String(second), "-i", path, "-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "rgb24", "-");
}
function rgb(frame: Buffer, width: number, x: number, y: number) {
  const start = (y * width + x) * 3;
  return [...frame.subarray(start, start + 3)];
}
function unpack(zip: string, entry: string) {
  if (process.platform !== "win32") return execFileSync("unzip", ["-p", zip, entry], { maxBuffer: 8 * 1024 * 1024 });
  // The built-in ZIP reader in PowerShell gives an independent extraction on Windows.
  const target = join(dir, "extracted");
  execFileSync("powershell", ["-NoProfile", "-Command",
    "Expand-Archive -LiteralPath $env:NR_ZIP -DestinationPath $env:NR_DEST -Force"],
    { env: { ...process.env, NR_ZIP: zip, NR_DEST: target } });
  return readFileSync(join(target, entry));
}

describe.skipIf(!available)("Binary delivery and content-addressed receipts", () => {
  it("saves and unpacks an exact MP4, revalidates CAS, and detects replacements, deletion and tampering", async () => {
    setup();
    const src = join(dir, "same.mp4");
    video(src, "red");
    const wf = graph([
      node("src", "input.media", { filePath: src }), node("trim", "video.trim", { endSec: 1 }),
      node("probe", "video.probe"), node("save", "output.save_asset", { filename: "master.mp4" }),
      node("zip", "output.zip_bundle", { bundleName: "delivery.zip" }),
    ], ["src video trim video", "src video probe media", "trim video save asset", "trim video zip assets"]);
    const run = () => workspace.runWorkflow(wf, { dryRun: false });
    const first = await run();
    expect(first.status, first.error).toBe("completed");
    expect(first.verified).toBe(true);
    expect(first.nodeRuns.every((n) => n.verified && n.executionMode === "real")).toBe(true);
    const trim = output(first, "trim");
    const saved = output(first, "save", "saved");
    const bundle = output(first, "zip", "bundle");
    expect(output(first, "src").fileSha256).toBe(digest(src));
    expect(trim.fileSha256).toBe(digest(trim.filePath!));
    expect(digest(saved.filePath!)).toBe(trim.fileSha256);
    expect(sha(unpack(bundle.filePath!, "artifact_01.mp4"))).toBe(trim.fileSha256);
    expect((await probeMediaFile(saved.filePath!)).codec).toBe("h264");
    expect(pixels(saved.filePath!).length).toBe(320 * 180 * 3);
    workspace.close();
    workspace = new NodeReelWorkspace(join(dir, "workspace"));
    const repeat = await run();
    expect(repeat.cacheHits).toBe(5);
    expect(repeat.nodeRuns.every((n) => n.executionMode === "cached" && n.verified)).toBe(true);
    expect(workspace.sqlite.getRun(first.id)?.nodeRuns.every((n) => n.verified && n.executionMode === "real")).toBe(true);
    video(src, "blue", 4);
    const changed = await run();
    expect(changed.status, changed.error).toBe("completed");
    expect(changed.cacheHits).toBe(0);
    expect(output(changed, "probe", "info").data).toMatchObject({ durationSec: 4 });
    expect(output(changed, "src").fileSha256).not.toBe(output(first, "src").fileSha256);
    expect(output(changed, "save", "saved").filePath).not.toBe(saved.filePath);
    const derived = output(changed, "trim").filePath!;
    rmSync(derived);
    expect(await workspace.cas.has(changed.nodeRuns.find((n) => n.nodeId === "trim")!.cacheKey)).toBe(false);
    const repaired = await run();
    expect(repaired.nodeRuns.filter((n) => !n.cacheHit).map((n) => n.nodeId)).toEqual(["trim"]);
    expect(existsSync(derived)).toBe(true);
    const corrupted = readFileSync(derived);
    corrupted[0] = corrupted[0]! ^ 1;
    writeFileSync(derived, corrupted);
    rmSync(output(changed, "zip", "bundle").filePath!);
    const fixed = await run();
    expect(fixed.nodeRuns.filter((n) => !n.cacheHit).map((n) => n.nodeId)).toEqual(["trim", "zip"]);
    expect(digest(derived)).toBe(output(changed, "trim").fileSha256);
    rmSync(src);
    const missing = await run();
    expect(missing.status).toBe("failed");
    expect(missing.nodeRuns[0]).toMatchObject({ nodeId: "src", verified: false, status: "failed" });
    writeFileSync(src, "not a movie");
    expect((await run()).status).toBe("failed");
  });

  it("serves byte ranges and deletes only managed media and JSON on prune", async () => {
    setup();
    const src = join(dir, "original.mp4");
    video(src, "blue");
    const wf = graph([
      node("src", "input.media", { filePath: src }), node("trim", "video.trim", { endSec: 1 }),
      node("save", "output.save_asset", { filename: "master.mp4" }),
    ], ["src video trim video", "trim video save asset"]);
    const run = await workspace.runWorkflow(wf, { dryRun: false });
    expect(run.status, run.error).toBe("completed");
    const derived = output(run, "trim").filePath!;
    const saved = output(run, "save", "saved").filePath!;
    const bytes = readFileSync(derived);
    const server = await createStudioServer({ workspace, host: "127.0.0.1", port: 0 });
    try {
      const url = `${server.url}/api/artifacts/${run.nodeRuns.find((n) => n.nodeId === "trim")!.cacheKey}?raw=1`;
      const chunk = await fetch(url, { headers: { Range: "bytes=0-99" } });
      expect(chunk.status).toBe(206);
      expect(chunk.headers.get("content-range")).toBe(`bytes 0-99/${bytes.length}`);
      expect(Buffer.from(await chunk.arrayBuffer())).toEqual(bytes.subarray(0, 100));
      const suffix = await fetch(url, { headers: { Range: "bytes=-16" } });
      expect(suffix.status).toBe(206);
      expect(Buffer.from(await suffix.arrayBuffer())).toEqual(bytes.subarray(-16));
      const head = await fetch(url, { method: "HEAD" });
      expect(head.headers.get("accept-ranges")).toBe("bytes");
      expect(Number(head.headers.get("content-length"))).toBe(bytes.length);
      expect((await fetch(url, { headers: { Range: "bytes=999999999-" } })).status).toBe(416);
    } finally {
      await server.close();
    }
    const mediaDir = workspace.mediaExecutor.mediaDir;
    const foreign = join(mediaDir, "keep-this.mp4");
    writeFileSync(foreign, "unmanaged bytes");
    const jsonBytes = readdirSync(workspace.cas.casDir).filter((f) => f.endsWith(".json"))
      .reduce((sum, p) => sum + statSync(join(workspace.cas.casDir, p)).size, 0);
    const receipt = await workspace.pruneCache({ clearAll: true });
    expect(receipt).toEqual({ removedCount: 3, freedBytes: jsonBytes + bytes.length, remainingBytes: 0, remainingArtifacts: 0 });
    expect(existsSync(derived)).toBe(false);
    expect(readdirSync(mediaDir)).toEqual(["keep-this.mp4"]);
    expect(existsSync(src)).toBe(true);
    expect(digest(saved)).toBe(sha(bytes));
  });

  it("verifies inline provider PNGs before publishing and rejects malformed bytes without a delivery", async () => {
    setup();
    await workspace.init();
    const png = join(dir, "fixture.png");
    ff("-f", "lavfi", "-i", "color=s=96x64:c=blue:d=1", "-frames:v", "1", "-threads", "1", png);
    const fetch = vi.fn()
      .mockResolvedValueOnce(Response.json({ data: [{ b64_json: Buffer.from("not PNG").toString("base64") }] }))
      .mockResolvedValueOnce(Response.json({ data: [{ b64_json: readFileSync(png).toString("base64") }], cost_usd: 0.02 }));
    vi.stubGlobal("fetch", fetch);
    const aiClient = new ByokAiClient({ openaiApiKey: "test-only", openaiBaseUrl: "https://fixture.invalid" });
    const wf = graph([node("image", "image.generate")], []);
    const execute = () => executeWorkflow(wf, { mode: "local", dryRun: false, aiClient, cas: workspace.cas,
      mediaExecutor: workspace.mediaExecutor, artifactWriter: workspace.artifactWriter });
    const rejected = await execute();
    expect(rejected).toMatchObject({ status: "failed", verified: false, costUsd: 0 });
    const declared = join(workspace.artifactWriter.outputsDir, rejected.nodeRuns[0]!.cacheKey, "image.png");
    expect(existsSync(declared)).toBe(false);
    const real = await execute();
    expect(real).toMatchObject({ verified: true, costUsd: 0.02 });
    expect(output(real, "image", "image")).toMatchObject({ fileSha256: digest(png), data: { width: 96, height: 64 } });
    const cached = await execute();
    expect(cached).toMatchObject({ verified: true, costSavedUsd: 0.02, costUsd: 0, cacheHits: 1 });
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("never writes a JSON description as a movie", async () => {
    setup();
    const workflow = graph([node("txt", "input.text", { text: "fake" }), node("save", "output.save_asset", { filename: "fake.mp4" })],
      ["txt text save asset"]);
    const run = await workspace.runWorkflow(workflow, { dryRun: false });
    expect(run.status).toBe("failed");
    expect(existsSync(workspace.artifactWriter.outputsDir)).toBe(false);
  });
});

describe.skipIf(!allMedia)("All 14 FFmpeg / ffprobe operations", () => {
  it("checks decoded pixels, timing, tracks, silence and byte-identical WAV/PNG exports", async () => {
    setup();
    const black = join(dir, "black.mp4"), plate = join(dir, "plate.mp4");
    const green = join(dir, "green.mp4"), red = join(dir, "red.png"), blue = join(dir, "blue.png");
    const wav = join(dir, "pause.wav");
    video(black, "black");
    ff("-f", "lavfi", "-i", "color=c=blue:s=192x144:r=24:d=2", "-c:v", "libx264", plate);
    ff("-f", "lavfi", "-i", "color=c=0x00ff00:s=320x180:r=30:d=2,drawbox=100:60:80:60:red:t=fill", "-c:v", "libx264", green);
    for (const [color, path] of [["red", red], ["blue", blue]] as const) {
      ff("-f", "lavfi", "-i", `color=c=${color}:s=160x90:d=1`, "-frames:v", "1", "-threads", "1", path);
    }
    ff("-f", "lavfi", "-i", "sine=d=3:r=48000,volume=0:enable='between(t,1,2)'", wav);
    const wf = graph([
      ...Object.entries({ black, plate, green, red, blue, wav }).map(([id, filePath]) => node(id, "input.media", { filePath })),
      node("srt", "input.text", { text: "1\n00:00:00,000 --> 00:00:01,000\nCode: 42%!\n" }),
      node("trim", "video.trim", { startSec: 0.4, endSec: 1.4 }),
      node("concat", "video.concat", { transition: "fade", transitionSec: 0.4 }),
      node("resize", "video.resize_crop", { aspect: "9:16" }),
      node("fast", "video.speed", { factor: 4 }), node("slow", "video.speed", { factor: 0.25 }),
      node("raw", "video.speed", { factor: 4, preservePitch: false }),
      node("burn", "video.burn_subtitles", { fontSize: 36, marginBottom: 32 }),
      node("pip", "video.overlay_pip", { position: "top-left", scaleRatio: 0.5 }),
      node("key", "video.chroma_key"), node("extract", "video.extract_audio"), node("probe", "video.probe"),
      node("norm", "audio.normalize_lufs"), node("mix", "audio.mix_duck"), node("cut", "audio.silence_cut"),
      node("grid", "image.compose_grid", { columns: 2, gapPx: 10, cellWidth: 160 }),
      node("mark", "image.watermark", { watermarkText: "60%: 'real' [ok]" }),
      node("audioFile", "output.save_asset", { filename: "voice.wav" }), node("imageFile", "output.save_asset", { filename: "grid.png" }),
      node("zip", "output.zip_bundle"),
    ], [
      "black video trim video", "black video concat clips", "plate video concat clips", "black video resize video",
      "black video fast video", "black video slow video", "black video raw video",
      "black video burn video", "srt text burn subtitle", "black video pip base", "red image pip overlay",
      "green video key foreground", "blue image key background", "black video extract video", "black video probe media",
      "wav audio norm audio", "wav audio mix voice", "extract audio mix music", "wav audio cut audio",
      "red image grid images", "blue image grid images", "grid image mark image", "cut audio audioFile asset",
      "mark image imageFile asset", "audioFile saved zip assets", "mark image zip assets",
    ]);
    const run = await workspace.runWorkflow(wf, { dryRun: false });
    expect(run.status, run.nodeRuns.filter((n) => n.error).map((n) => n.nodeId + " " + n.error).join("\n")).toBe("completed");
    const media = run.nodeRuns.filter((n) => /^(audio|video|image)\./.test(n.nodeType));
    expect(new Set(media.map((n) => n.nodeType)).size).toBe(14);
    for (const n of media) {
      expect(n).toMatchObject({ verified: true, executionMode: "real" });
      const result = Object.values(n.outputs!)[0]!;
      expect(result.data, n.nodeType).toMatchObject({ executedRealFfmpeg: true });
      if (n.nodeType !== "video.probe") {
        expect(result.fileSha256).toBe(digest(result.filePath!));
        expect((await probeMediaFile(result.filePath!)).codec).toBeTruthy();
      }
    }
    for (const [id, target] of [["fast", 0.5], ["raw", 0.5], ["slow", 8], ["concat", 3.6], ["trim", 1]] as const) {
      const probe = await probeMediaFile(output(run, id).filePath!);
      expect(Math.abs(probe.durationSec! - target), id).toBeLessThan(0.09);
      const audio = probe.raw.streams!.find((s) => s.codec_type === "audio");
      expect(Math.abs(Number(audio?.duration) - target), id).toBeLessThan(0.1);
    }
    expect(output(run, "fast").preview.summary).toContain("4×");
    expect(output(run, "slow").preview.summary).toContain("0.25×");
    expect(output(run, "resize").preview.resolution).toBe("360×640");
    expect(rgb(pixels(output(run, "concat").filePath!, 1.8), 320, 160, 90)[2]).toBeGreaterThan(50);
    expect(rgb(pixels(output(run, "concat").filePath!, 1.8), 320, 160, 90)[2]).toBeLessThan(220);
    const burn = output(run, "burn").filePath!;
    expect(pixels(burn, 0.5).some((v) => v > 120)).toBe(true);
    expect(pixels(burn, 1.5).every((v) => v < 30)).toBe(true);
    const pip = pixels(output(run, "pip").filePath!);
    expect(rgb(pip, 320, 20, 20)[0]).toBeGreaterThan(200);
    expect(rgb(pip, 320, 240, 140)[0]).toBeLessThan(20);
    const keyed = pixels(output(run, "key").filePath!, 1);
    expect(rgb(keyed, 320, 20, 20)[2]).toBeGreaterThan(200);
    expect(rgb(keyed, 320, 120, 80)[0]).toBeGreaterThan(200);
    const grid = pixels(output(run, "grid", "image").filePath!);
    expect(grid.length).toBe(330 * 90 * 3);
    expect(rgb(grid, 330, 10, 10)[0]).toBeGreaterThan(200);
    expect(rgb(grid, 330, 165, 10)[0]).toBeLessThan(20);
    expect(rgb(grid, 330, 220, 10)[2]).toBeGreaterThan(200);
    const marked = output(run, "mark", "image");
    expect(sha(pixels(marked.filePath!))).not.toBe(sha(grid));
    const cut = output(run, "cut", "audio");
    expect(cut.preview.durationSec).toBeGreaterThan(1.9);
    expect(cut.preview.durationSec).toBeLessThan(2.15);
    const pcm = ff("-i", cut.filePath!, "-ar", "8000", "-ac", "1", "-f", "s16le", "-");
    for (let i = 0; i + 1600 < pcm.length; i += 1600) {
      expect(pcm.subarray(i, i + 1600).some((v) => v !== 0)).toBe(true);
    }
    expect((output(run, "cut", "segments").data as { segments: unknown[] }).segments).toHaveLength(2);
    const zip = output(run, "zip", "bundle").filePath!;
    expect(digest(output(run, "audioFile", "saved").filePath!)).toBe(cut.fileSha256);
    expect(digest(output(run, "imageFile", "saved").filePath!)).toBe(marked.fileSha256);
    expect(sha(unpack(zip, "artifact_01.wav"))).toBe(cut.fileSha256);
    expect(sha(unpack(zip, "artifact_02.png"))).toBe(marked.fileSha256);
  }, 90_000);
});
