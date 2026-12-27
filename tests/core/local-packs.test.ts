import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  BUILTIN_TEMPLATES, checkFfmpegAvailable, compareRuns, getNodeDefinition,
  NodeReelWorkspace, probeMediaFile, type RunRecord,
} from "../../src/index.js";

const ff = (...args: string[]) => execFileSync("ffmpeg", ["-v", "error", "-nostdin", ...args], { maxBuffer: 8 * 1024 * 1024 });
const filters = await checkFfmpegAvailable() && execFileSync("ffmpeg", ["-hide_banner", "-filters"], { encoding: "utf8" });
const available = filters && ["drawtext", "subtitles", "tile"].every(f => filters.includes(" " + f + " "));

function asset(run: RunRecord, id: string, port: string) {
  return run.nodeRuns.find(n => n.nodeId === id)!.outputs![port]!;
}

// Read ZIP32 STORE records from the actual deliverable, not just the receipt.
function files(zip: string) {
  const bytes = readFileSync(zip);
  const entries = new Map<string, Buffer>();
  let at = 0;
  while (bytes.readUInt32LE(at) === 0x04034b50) {
    const size = bytes.readUInt32LE(at + 18);
    const length = bytes.readUInt16LE(at + 26);
    const name = bytes.toString("utf8", at + 30, at + 30 + length);
    at += 30 + length + bytes.readUInt16LE(at + 28);
    entries.set(name, bytes.subarray(at, at + size));
    at += size;
  }
  expect(bytes.readUInt32LE(at)).toBe(0x02014b50);
  return entries;
}

function gray(path: string, crop: string, at = "0.4") {
  return ff("-ss", at, "-i", path, "-vf", `crop=${crop},format=gray`, "-frames:v", "1", "-f", "rawvideo", "-");
}

describe("Local delivery templates", () => {
  it("ships four editable local graphs with identical disk and browser definitions", async () => {
    const workspace = new NodeReelWorkspace();
    const hero = workspace.listTemplates().slice(0, 4);
    expect(hero).toEqual(BUILTIN_TEMPLATES.slice(0, 4));
    expect(hero.map(t => t.id)).toEqual(["local-delivery", "podcast-chapter-cut", "social-multi-aspect-pack", "comfyui-workflow-bridge"]);
    for (const graph of hero) for (const node of graph.nodes) {
      const def = getNodeDefinition(node.type)!;
      expect(["media", "local"]).toContain(def.capability);
      expect(def.estimatedCostUsd).toBe(0);
      expect(def.requiresByok).toBe(false);
    }
  });

  it.skipIf(!available)("delivers audible, captioned and watermarked media from an external clip, then reuses all outputs", async () => {
    const dir = mkdtempSync(join(tmpdir(), "nr-hero-"));
    const workspace = new NodeReelWorkspace(dir);
    const source = join(dir, "my clip.mp4");
    try {
      ff("-f", "lavfi", "-i", "color=c=0x171717:s=640x360:d=2:r=25,drawbox=x=10:y=10:w=50:h=30:t=fill:color=red:enable='lt(t,1)'",
        "-f", "lavfi", "-i", "sine=r=48000:d=2:f=440", "-c:v", "libx264", "-c:a", "aac", "-af", "volume=0.2", source);
      for (const template of BUILTIN_TEMPLATES.slice(0, 4)) {
        const graph = structuredClone(template);
        graph.nodes.find(n => n.id === "src")!.params.filePath = source;
        const run = await workspace.runWorkflow(graph, { dryRun: false, maxConcurrency: 4 });
        expect(run.status, run.error).toBe("completed");
        expect(run.verified).toBe(true);
        expect(run.costUsd).toBe(0);
        const bundle = asset(run, graph.id === "comfyui-workflow-bridge" ? "bridge" : "zip", "bundle");
        const unpacked = files(bundle.filePath!);
        expect(unpacked.size).toBeGreaterThanOrEqual(2);
        for (const [name, bytes] of unpacked) {
          expect(bytes.length).toBeGreaterThan(0);
          if (name.endsWith(".png")) {
            const sheet = join(dir, name);
            writeFileSync(sheet, bytes);
            expect((await probeMediaFile(sheet)).codec).toBe("png");
            expect(ff("-i", sheet, "-vf", "scale=8:8", "-f", "rawvideo", "-").length).toBeGreaterThan(0);
          }
        }
        if (graph.id === "podcast-chapter-cut") {
          expect([...unpacked.keys()]).toEqual(["chapter.mp4", "chapter.srt", "contact-sheet.png", "shot-manifest.json"]);
          const video = join(dir, "chapter.mp4");
          writeFileSync(video, unpacked.get("chapter.mp4")!);
          expect(readFileSync(asset(run, "save", "saved").filePath!).equals(readFileSync(video))).toBe(true);
          expect((await probeMediaFile(video)).durationSec).toBeCloseTo(1.6, 1);
          const loudness = spawnSync("ffmpeg", ["-i", video, "-vn", "-af", "loudnorm=I=-14:TP=-1.5:LRA=11:print_format=json",
            "-f", "null", "-"], { encoding: "utf8" }).stderr;
          const lufs = Number(/"input_i"\s*:\s*"(-?[\d.]+)"/.exec(loudness)?.[1]);
          expect(Math.abs(lufs + 14)).toBeLessThan(0.5);
          const manifest = JSON.parse(unpacked.get("shot-manifest.json")!.toString());
          expect(manifest.fps).toBe(25);
          expect(manifest.shots[0].source_uri).toBe("chapter.mp4");
          expect(manifest.shots[0].subtitles.map((s: { text: string }) => s.text)).toEqual(["Chapter 01", "Behind the scenes"]);
          expect(unpacked.get("chapter.srt")!.toString()).toContain("Chapter 01");
          expect(gray(source, "400:150:120:210").some(v => v > 150)).toBe(false);
          for (const time of ["0.45", "1.2"]) expect(gray(video, "400:150:120:210", time).filter(v => v > 150).length).toBeGreaterThan(80);
          console.log("Chapter ZIP measured LUFS", lufs);
        }
        if (graph.id === "social-multi-aspect-pack") {
          expect([...unpacked.keys()]).toEqual(["portrait.mp4", "square.mp4", "portrait-sheet.png", "square-sheet.png"]);
          for (const [id, height] of [["portrait", 1920], ["square", 1080]] as const) {
            const file = join(dir, id + ".mp4");
            writeFileSync(file, unpacked.get(id + ".mp4")!);
            const probe = await probeMediaFile(file);
            expect([probe.width, probe.height]).toEqual([1080, height]);
            expect(probe.raw.streams?.some(stream => stream.codec_type === "audio")).toBe(true);
            expect(gray(file, "720:220:iw-720:ih-220").filter(v => v > 120).length).toBeGreaterThan(100);
            expect(gray(asset(run, id, "video").filePath!, "720:220:iw-720:ih-220").some(v => v > 120)).toBe(false);
          }
        }
        if (graph.id === "comfyui-workflow-bridge") {
          expect([...unpacked.keys()]).toEqual(["preflight.json", "workflow.json", "contact-sheet.png"]);
          expect(JSON.parse(unpacked.get("preflight.json")!.toString())).toMatchObject({
            inventoryChecked: false, ready: false, requiredNodes: ["ImageScale", "LoadImage", "SaveImage"],
          });
          expect(JSON.parse(unpacked.get("workflow.json")!.toString())["1"].inputs.image).toBe("contact-sheet.png");
          expect(run.nodeRuns.at(-1)!.outputs!.image).toBeUndefined();
        }
        const repeat = await workspace.runWorkflow(graph, { dryRun: false });
        expect(repeat).toMatchObject({ status: "completed", verified: true, cacheHits: graph.nodes.length, cacheMisses: 0 });
        expect(compareRuns(run, repeat).nodes.every(n => !n.outputChanged)).toBe(true);
      }
    } finally {
      workspace.close();
      rmSync(dir, { recursive: true, force: true });
    }
  }, 120000);
});
