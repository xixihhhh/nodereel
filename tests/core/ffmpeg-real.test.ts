import { existsSync, mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  checkFfmpegAvailable,
  generateSampleMediaFile,
  NodeReelWorkspace,
  probeMediaFile,
  type WorkflowDocument,
} from "../../src/index.js";

const hasFfmpeg = await checkFfmpegAvailable();
const describeFfmpeg = hasFfmpeg ? describe : describe.skip;

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), `nodereel-ff-${prefix}-`));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describeFfmpeg("Real Local FFmpeg & FFprobe Execution", () => {
  it("executes trim -> 9:16 resize_crop -> extract_audio -> normalize_lufs + probe on real MP4 and hits CAS on 2nd run", async () => {
    const dir = makeTempDir("pipeline");
    const sampleMp4 = join(dir, "input_sample.mp4");
    await generateSampleMediaFile(sampleMp4, { durationSec: 2, width: 320, height: 180, fps: 24 });
    expect(existsSync(sampleMp4)).toBe(true);

    const wf: WorkflowDocument = {
      id: "real-ffmpeg-test",
      name: "Real FFmpeg Pipeline",
      description: "Verifies real local FFmpeg execution",
      version: "1.0.0",
      schemaVersion: "1.0",
      nodes: [
        {
          id: "src",
          type: "input.media",
          position: { x: 0, y: 0 },
          params: { filePath: sampleMp4, mediaKind: "video", durationSec: 2, width: 320, height: 180 },
        },
        {
          id: "trim",
          type: "video.trim",
          position: { x: 250, y: 0 },
          params: { startSec: 0, endSec: 1.2, reencode: true },
        },
        {
          id: "reframe",
          type: "video.resize_crop",
          position: { x: 500, y: 0 },
          params: { aspect: "9:16", fitMode: "cover" },
        },
        {
          id: "probe",
          type: "video.probe",
          position: { x: 750, y: -100 },
          params: { includeStreams: true },
        },
        {
          id: "demux",
          type: "video.extract_audio",
          position: { x: 750, y: 100 },
          params: { format: "wav", sampleRate: 48000 },
        },
        {
          id: "loudnorm",
          type: "audio.normalize_lufs",
          position: { x: 1000, y: 100 },
          params: { targetLufs: -14, truePeakDb: -1.5 },
        },
      ],
      edges: [
        { id: "e1", source: "src", sourcePort: "video", target: "trim", targetPort: "video" },
        { id: "e2", source: "trim", sourcePort: "video", target: "reframe", targetPort: "video" },
        { id: "e3", source: "reframe", sourcePort: "video", target: "probe", targetPort: "media" },
        { id: "e4", source: "reframe", sourcePort: "video", target: "demux", targetPort: "video" },
        { id: "e5", source: "demux", sourcePort: "audio", target: "loudnorm", targetPort: "audio" },
      ],
    };

    const ws = new NodeReelWorkspace(join(dir, ".nodereel"));
    await ws.init();

    const run1 = await ws.runWorkflow(wf, { dryRun: false });
    expect(run1.status).toBe("completed");

    const reframeOut = run1.nodeRuns.find((n) => n.nodeId === "reframe")?.outputs?.video;
    expect(reframeOut?.filePath && existsSync(reframeOut.filePath)).toBe(true);
    expect((reframeOut?.data as Record<string, unknown>).executedRealFfmpeg).toBe(true);

    const probedReframe = await probeMediaFile(reframeOut!.filePath!);
    expect(probedReframe.width).toBe(360);
    expect(probedReframe.height).toBe(640);
    expect(probedReframe.durationSec).toBeGreaterThan(0.8);
    expect(probedReframe.durationSec).toBeLessThan(1.6);

    const lufsOut = run1.nodeRuns.find((n) => n.nodeId === "loudnorm")?.outputs?.audio;
    expect(lufsOut?.filePath && existsSync(lufsOut.filePath)).toBe(true);
    expect(statSync(lufsOut!.filePath!).size).toBeGreaterThan(10_000);
    expect((lufsOut?.data as Record<string, unknown>).executedRealFfmpeg).toBe(true);

    // 2nd run must hit 100% CAS cache in 0ms without re-running FFmpeg
    const run2 = await ws.runWorkflow(wf, { dryRun: false });
    expect(run2.status).toBe("completed");
    expect(run2.cacheHits).toBe(wf.nodes.length);
    expect(run2.cacheMisses).toBe(0);

    ws.close();
  });
});
