/**
 * Real local FFmpeg / FFprobe Media Executor for Node.js runtime.
 * Uses `execFile` exclusively (zero shell injection) and outputs media files directly
 * into `.nodereel/cas/media/<cacheKey>.<ext>`.
 */

import { execFile } from "node:child_process";
import { mkdirSync, statSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import { fingerprintFile } from "./file-hash.js";
import { extname, join, resolve } from "node:path";
import { promisify } from "node:util";
import type {
  ArtifactValue,
  MediaExecutor,
  MediaOperationRequest,
  MediaOperationResult,
  SourceInfo,
} from "../types/graph.js";
import { boolParam, extractArtifactText, numParam, strParam } from "../nodes/helpers.js";

const execFileAsync = promisify(execFile);

export interface ProbeSummary {
  width?: number;
  height?: number;
  durationSec?: number;
  fps?: number;
  codec?: string;
  raw: {
    format?: { duration?: string; format_name?: string; bit_rate?: string };
    streams?: Array<{
      codec_type?: string; codec_name?: string; width?: number; height?: number;
      sample_rate?: string; channels?: number; duration?: string; avg_frame_rate?: string; r_frame_rate?: string;
    }>;
  };
}

function parseFrameRate(raw?: string): number | undefined {
  if (!raw) return undefined;
  const parts = raw.split("/");
  if (parts.length === 2) {
    const num = Number(parts[0]);
    const den = Number(parts[1]);
    if (Number.isFinite(num) && Number.isFinite(den) && den > 0) {
      if (num > 0) return num / den;
    }
  }
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? n : undefined;
}

export async function checkFfmpegAvailable(): Promise<boolean> {
  try {
    await Promise.all(["ffmpeg", "ffprobe"].map((tool) => execFileAsync(tool, ["-version"], { timeout: 5_000 })));
    return true;
  } catch {
    return false;
  }
}

export async function probeMediaFile(filePath: string, signal?: AbortSignal): Promise<ProbeSummary> {
  const { stdout } = await execFileAsync(
    "ffprobe",
    ["-v", "error", "-print_format", "json", "-show_format", "-show_streams", resolve(filePath)],
    { signal, timeout: 15_000, maxBuffer: 8 * 1024 * 1024 }
  ).catch(() => {
    signal?.throwIfAborted();
    throw new Error(`Cannot decode "${filePath}". Check the media file and ffprobe installation.`);
  });
  const parsed = JSON.parse(stdout) as ProbeSummary["raw"];
  const vStream = parsed.streams?.find((s) => s.codec_type === "video");
  const aStream = parsed.streams?.find((s) => s.codec_type === "audio");
  if (!vStream && !aStream) throw new Error("The file contains no readable video, audio or image stream.");
  const dur = Number(vStream?.duration ?? parsed.format?.duration);
  return {
    width: vStream?.width,
    height: vStream?.height,
    durationSec: Number.isFinite(dur) ? dur : undefined,
    fps: parseFrameRate(vStream?.avg_frame_rate) ?? parseFrameRate(vStream?.r_frame_rate),
    codec: vStream?.codec_name ?? aStream?.codec_name,
    raw: parsed,
  };
}

/** Reject truncated images that ffprobe can identify but cannot decode. */
export async function decodeImageFrame(filePath: string, signal?: AbortSignal): Promise<void> {
  await execFileAsync("ffmpeg", ["-nostdin", "-v", "error", "-xerror", "-i", resolve(filePath),
    "-map", "0:v:0", "-frames:v", "1", "-f", "null", "-"], { signal, timeout: 15_000 }).catch(() => {
    signal?.throwIfAborted();
    throw new Error("The image could not be decoded.");
  });
}

/** Generates a tiny valid MP4 video (with sine audio tone) via local FFmpeg — ideal for smoke tests. */
export async function generateSampleMediaFile(
  outputPath: string,
  opts: { durationSec?: number; width?: number; height?: number; fps?: number } = {}
): Promise<string> {
  const durationSec = opts.durationSec ?? 2;
  const width = opts.width ?? 320;
  const height = opts.height ?? 180;
  const fps = opts.fps ?? 24;
  mkdirSync(resolve(outputPath, ".."), { recursive: true });
  await execFileAsync(
    "ffmpeg",
    [
      "-y",
      "-f",
      "lavfi",
      "-i",
      `color=c=#14171D:s=${width}x${height}:r=${fps}:d=${durationSec}`,
      "-f",
      "lavfi",
      "-i",
      `sine=frequency=440:duration=${durationSec}`,
      "-c:v",
      "libx264",
      "-pix_fmt",
      "yuv420p",
      "-c:a",
      "aac",
      "-shortest",
      outputPath,
    ],
    { timeout: 30_000 }
  );
  return outputPath;
}

type Inputs = MediaOperationRequest["inputs"];

function items(inputs: Inputs, key: string): ArtifactValue[] {
  const value = inputs[key];
  return Array.isArray(value) ? value : value ? [value] : [];
}

function localFile(artifact: ArtifactValue | undefined, key: string): string {
  if (!artifact?.filePath || artifact.verified === false) throw new Error(`Connect a local file to "${key}".`);
  const path = resolve(artifact.filePath);
  if (!statSync(path).isFile()) throw new Error(`Not a media file: ${path}`);
  return path;
}

function seconds(probe: ProbeSummary): number {
  if (!probe.durationSec || probe.durationSec <= 0) throw new Error("The media has no measurable duration.");
  return probe.durationSec;
}

function bounded(value: number, low: number, high: number): number {
  return Math.min(high, Math.max(low, value));
}

function tempoFilters(factor: number): string {
  const chain: number[] = [];
  while (factor > 2) { chain.push(2); factor /= 2; }
  while (factor < 0.5) { chain.push(0.5); factor *= 2; }
  chain.push(factor);
  return chain.map((step) => `atempo=${step}`).join(",");
}

function position(corner: string, text: boolean, pad: number): [string, string] {
  const w = text ? "w-text_w" : "W-w";
  const h = text ? "h-text_h" : "H-h";
  if (corner === "center") return [`(${w})/2`, `(${h})/2`];
  return [corner.endsWith("left") ? String(pad) : `${w}-${pad}`, corner.startsWith("top") ? String(pad) : `${h}-${pad}`];
}

function streamInfo(summary: ProbeSummary) {
  const streams = summary.raw.streams ?? [];
  const audio = streams.find((s) => s.codec_type === "audio");
  const video = streams.find((s) => s.codec_type === "video");
  return { audio, video };
}

async function concatPlan(files: string[], params: MediaOperationRequest["params"], signal?: AbortSignal) {
  if (files.length < 2) throw new Error("Connect at least two video clips to concatenate.");
  const probes = await Promise.all(files.map((file) => probeMediaFile(file, signal)));
  const first = probes[0]!;
  const w = Math.ceil((first.width ?? 0) / 2) * 2;
  const h = Math.ceil((first.height ?? 0) / 2) * 2;
  if (!w || !h || probes.some((p) => !p.width)) throw new Error("Every clip needs a video stream.");
  const fps = first.fps ?? 30;
  const transition = strParam(params, "transition", "cut");
  if (!["cut", "fade", "wipeleft"].includes(transition)) throw new Error("Unknown video transition.");
  const overlap = transition === "cut" ? 0 : bounded(numParam(params, "transitionSec", 0.4), 0, 3);
  const durations = probes.map(seconds);
  if (durations.some((d, i) => d <= overlap * (i > 0 && i < files.length - 1 ? 2 : 1))) {
    throw new Error("The transition is too long for these clips. Shorten it or use a hard cut.");
  }
  const graph: string[] = [];
  const withAudio = probes.some((p) => streamInfo(p).audio);
  for (const [i, probe] of probes.entries()) {
    graph.push(`[${i}:v:0]scale=${w}:${h}:force_original_aspect_ratio=decrease,pad=${w}:${h}:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=${fps},format=yuv420p,settb=AVTB,setpts=PTS-STARTPTS[v${i}]`);
    if (withAudio) {
      const source = streamInfo(probe).audio
        ? `[${i}:a:0]aresample=48000,aformat=channel_layouts=stereo,apad=whole_dur=${durations[i]}`
        : `anullsrc=r=48000:cl=stereo:d=${durations[i]}`;
      graph.push(`${source},atrim=duration=${durations[i]},asetpts=PTS-STARTPTS[a${i}]`);
    }
  }
  let duration = durations[0]!;
  let video = "v0";
  let audio = "a0";
  for (let i = 1; i < files.length; i++) {
    const vf = overlap > 0
      ? `xfade=transition=${transition}:duration=${overlap}:offset=${(duration - overlap).toFixed(6)}`
      : "concat=n=2:v=1:a=0";
    graph.push(`[${video}][v${i}]${vf}[outv${i}]`);
    video = `outv${i}`;
    if (withAudio) {
      const af = overlap > 0 ? `acrossfade=d=${overlap}` : "concat=n=2:v=0:a=1";
      graph.push(`[${audio}][a${i}]${af}[outa${i}]`);
      audio = `outa${i}`;
    }
    duration += durations[i]! - overlap;
  }
  return [...files.flatMap((f) => ["-i", f]), "-filter_complex", graph.join(";"), "-map", `[${video}]`,
    ...(withAudio ? ["-map", `[${audio}]`] : []), "-t", duration.toFixed(6)];
}

function gridPlan(files: string[], params: MediaOperationRequest["params"]) {
  if (!files.length) throw new Error("Connect at least one image.");
  const columns = Math.min(files.length, bounded(Math.round(numParam(params, "columns", 2)), 1, 4));
  const gap = bounded(Math.round(numParam(params, "gapPx", 12)), 0, 64);
  const width = bounded(Math.round(numParam(params, "cellWidth", 640)), 16, 1920);
  const height = Math.round(width * 9 / 16);
  const graph = files.map((_, i) =>
    `[${i}:v:0]scale=${width}:${height}:force_original_aspect_ratio=decrease,format=rgb24,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2,setsar=1[t${i}]`
  );
  if (files.length > 1) {
    const locations = files.map((_, i) => `${(i % columns) * (width + gap)}_${Math.floor(i / columns) * (height + gap)}`);
    graph.push(`${files.map((_, i) => `[t${i}]`).join("")}xstack=inputs=${files.length}:layout=${locations.join("|")}:fill=black[grid]`);
  }
  return [...files.flatMap((f) => ["-i", f]), "-filter_complex", graph.join(";"), "-map", files.length > 1 ? "[grid]" : "[t0]"];
}

async function captionFilter(dir: string, subtitle: ArtifactValue | undefined, params: MediaOperationRequest["params"]) {
  const text = (subtitle?.filePath ? await readFile(subtitle.filePath, "utf8") : extractArtifactText(subtitle)).trim();
  if (!text) throw new Error("Supply SRT, ASS, or plain caption text.");
  const size = bounded(Math.round(numParam(params, "fontSize", 44)), 14, 96);
  const margin = bounded(Math.round(numParam(params, "marginBottom", 96)), 0, 400);
  const preset = strParam(params, "stylePreset", "cinema_gold");
  // Use fixed relative names in the private render directory. No user paths/text enter filter syntax.
  const ass = /^\[Script Info\]/im.test(text);
  if (!ass && !text.includes("-->")) {
    await writeFile(join(dir, "label.txt"), text);
    return { count: 1, filter: `drawtext=textfile=label.txt:expansion=none:fontsize=${size}:fontcolor=white:borderw=2:x=(w-text_w)/2:y=max(0\\,h-text_h-${margin})` };
  }
  const count = (text.match(ass ? /^Dialogue:/gim : /-->/g) ?? []).length;
  if (!count) throw new Error("The subtitle file does not contain any captions.");
  const file = ass ? "captions.ass" : "captions.srt";
  await writeFile(join(dir, file), text + "\n");
  const style = preset === "clean_box" ? "BorderStyle=3,BackColour=&H80000000"
    : preset === "reels_bold" ? "Bold=1,Outline=3" : "PrimaryColour=&H0080D7FF,Outline=2";
  return { count, filter: `subtitles=filename=${file}:force_style='FontSize=${size},MarginV=${margin},${style}'` };
}

function activeSegments(log: string, duration: number) {
  let startSec = 0;
  const segments: Array<{ startSec: number; endSec: number }> = [];
  for (const match of log.matchAll(/silence_(start|end):\s*([0-9.]+)/g)) {
    const at = Math.min(duration, Number(match[2]));
    if (match[1] === "start" && at > startSec) segments.push({ startSec, endSec: at });
    startSec = match[1] === "start" ? duration : at;
  }
  if (duration - startSec > 0.001) segments.push({ startSec, endSec: duration });
  return segments;
}

/** Read FFmpeg's machine-readable output while it is still encoding. */
async function encode(args: string[], cwd: string, req: MediaOperationRequest) {
  const { signal, reportProgress, operation, params, inputs } = req;
  const source = Object.values(inputs).flat().find((v) => v?.preview.durationSec);
  const sourceSeconds = source?.preview.durationSec;
  const start = Number(params.startSec ?? 0);
  const expected = operation === "video.trim"
    ? Math.min(sourceSeconds ?? Infinity, Number(params.endSec ?? 8)) - start
    : ["video.speed", "video.concat", "audio.silence_cut"].includes(operation) ? undefined : sourceSeconds;
  const task = execFileAsync("ffmpeg", args, { cwd, signal, timeout: 60_000, maxBuffer: 4 * 1024 * 1024 });
  let pending = "";
  let previous = 0;
  task.child.stdout?.setEncoding("utf8").on("data", (chunk: string) => {
    pending += chunk;
    const lines = pending.split(/\r?\n/);
    pending = lines.pop() ?? "";
    for (const line of lines) {
      if (!line.startsWith("out_time_us=")) continue;
      const seconds = Number(line.slice(12)) / 1e6;
      if (!(seconds > previous)) continue;
      previous = seconds;
      // Reserve the last step for probing the actual output. If the operation
      // changes length unpredictably, show elapsed media time only.
      const progress = expected && expected > 0 ? 10 + Math.min(80, Math.round(seconds / expected * 80)) : 10;
      reportProgress?.(progress, `Encoding · ${seconds.toFixed(2)}s`);
    }
  });
  return task;
}

export class NodeMediaExecutor implements MediaExecutor {
  private availableCache: boolean | null = null;
  private samplePromise: Promise<string> | null = null;
  public readonly mediaDir: string;
  readonly fingerprintFile = fingerprintFile;

  constructor(workspaceDir: string) {
    this.mediaDir = join(resolve(workspaceDir), "cas", "media");
  }

  async isAvailable(): Promise<boolean> {
    this.availableCache ??= await checkFfmpegAvailable();
    return this.availableCache;
  }

  /** Only the explicit built-in input may create a fixture. Missing user files
   * must surface an error instead of silently changing the content. */
  async resolveSource(filePath: string, signal?: AbortSignal): Promise<string> {
    if (filePath !== "sample://local-delivery") return filePath;
    const dir = join(this.mediaDir, "..", "..", "samples");
    const sample = join(dir, "local-delivery-v1.mp4");
    if (statSync(sample, { throwIfNoEntry: false })?.isFile()) return sample;
    signal?.throwIfAborted();
    if (!this.samplePromise) {
      this.samplePromise = (async () => {
        if (statSync(sample, { throwIfNoEntry: false })?.isFile()) return sample;
        await mkdir(dir, { recursive: true });
        const scratch = await mkdtemp(join(dir, ".sample-"));
        try {
          const temp = join(scratch, "sample.mp4");
          await execFileAsync("ffmpeg", [
            "-nostdin", "-hide_banner", "-v", "error", "-f", "lavfi", "-i",
            "testsrc2=s=1280x720:r=30:d=2", "-f", "lavfi", "-i", "sine=frequency=440:duration=2",
            "-c:v", "libx264", "-preset", "veryfast", "-threads", "2", "-pix_fmt", "yuv420p",
            "-c:a", "aac", "-af", "volume=0.12", "-shortest", temp,
          ], { timeout: 30_000 }).catch(() => {
            throw new Error("Install ffmpeg with H.264 and AAC to create the sample clip.");
          });
          await rename(temp, sample);
          return sample;
        } finally {
          await rm(scratch, { recursive: true, force: true });
        }
      })().finally(() => {
        this.samplePromise = null;
      });
    }
    const resolved = await this.samplePromise;
    signal?.throwIfAborted();
    return resolved;
  }

  /** Bounded derivatives from decoded pixels and mono PCM. Missing codecs
   * leave the preview empty; they never trigger synthetic replacements. */
  async previewFile(path: string, kind: "image" | "video" | "audio", signal?: AbortSignal) {
    const audio = kind === "audio";
    const options = audio
      ? ["-map", "0:a:0", "-t", "60", "-ac", "1", "-ar", "4000", "-f", "s16le"]
      : ["-map", "0:v:0", "-frames:v", "1", "-vf", "scale=320:180:force_original_aspect_ratio=decrease",
        "-threads", "1", "-c:v", "mjpeg", "-q:v", "4", "-f", "image2pipe"];
    const { stdout } = await execFileAsync("ffmpeg", [
      "-nostdin", "-v", "error", "-i", resolve(path), ...options, "pipe:1",
    ], { encoding: "buffer", signal, timeout: 12_000, maxBuffer: 1024 * 1024 });
    if (!stdout.length) return {};
    if (!audio) return { thumbnailDataUrl: `data:image/jpeg;base64,${stdout.toString("base64")}` };
    const samples = Math.floor(stdout.length / 2);
    const waveform = Array.from({ length: 32 }, (_, index) => {
      const start = Math.floor(index * samples / 32);
      const end = Math.floor((index + 1) * samples / 32);
      let peak = 0;
      for (let i = start; i < end; i++) peak = Math.max(peak, Math.abs(stdout.readInt16LE(i * 2)));
      return peak / 32768;
    });
    return { waveform };
  }

  async inspectSource(filePath: string, signal?: AbortSignal): Promise<SourceInfo> {
    const path = resolve(filePath);
    const probe = await probeMediaFile(path, signal);
    const { audio, video } = streamInfo(probe);
    const format = probe.raw.format?.format_name ?? "";
    const image = /image2|_pipe|^gif$|^apng$/.test(format);
    const kind = image ? "image" : video ? "video" : "audio";
    const types: Record<string, string> = {
      png: "image/png", mjpeg: "image/jpeg", webp: "image/webp", gif: "image/gif",
      wav: "audio/wav", mp3: "audio/mpeg", flac: "audio/flac", ogg: "audio/ogg", aac: "audio/aac",
    };
    const mimeType = image ? types[video?.codec_name ?? ""] ?? `image/${video?.codec_name}`
      : kind === "audio" ? types[format] ?? "audio/mp4"
      : extname(path).toLowerCase() === ".mov" ? "video/quicktime"
      : format.includes("webm") ? "video/webm" : "video/mp4";
    return {
      filePath: path, kind, mimeType, hasAudio: !!audio, byteSize: statSync(path).size,
      durationSec: probe.durationSec, width: probe.width, height: probe.height,
      fps: image ? undefined : probe.fps, codec: probe.codec,
    };
  }

  async execute(req: MediaOperationRequest): Promise<MediaOperationResult> {
    if (!await this.isAvailable()) throw new Error("Install ffmpeg and ffprobe to run local media nodes.");
    const { operation, inputs, params, signal } = req;
    signal?.throwIfAborted();
    const file = (key: string) => localFile(items(inputs, key)[0], key);
    const files = (...keys: string[]) => keys.flatMap((key) => items(inputs, key).map((v) => localFile(v, key)));
    const num = (key: string, fallback: number) => numParam(params, key, fallback);
    const str = (key: string, fallback: string) => strParam(params, key, fallback);

    req.reportProgress?.(5, "Reading media");
    if (operation === "video.probe") {
      const key = ["media", "video", "audio", "image"].find((k) => items(inputs, k).length);
      const src = file(key ?? "media");
      const p = await probeMediaFile(src, signal);
      const { audio, video } = streamInfo(p);
      req.reportProgress?.(90, "Streams checked");
      const { raw, ...summary } = p;
      return {
        executedRealFfmpeg: true, outputPath: src, mimeType: "application/json",
        byteSize: statSync(src).size, ...summary,
        probe: {
          ...summary, videoCodec: video?.codec_name, audioCodec: audio?.codec_name,
          sampleRate: audio?.sample_rate ? Number(audio.sample_rate) : undefined,
          bitrateKbps: raw.format?.bit_rate ? Number(raw.format.bit_rate) / 1000 : undefined,
          streams: boolParam(params, "includeStreams", true) ? raw.streams : undefined,
          executedRealFfmpeg: true,
        },
      };
    }

    await mkdir(this.mediaDir, { recursive: true });
    const dir = await mkdtemp(join(this.mediaDir, ".render-"));
    try {
      let args: string[];
      let ext = "mp4";
      let mimeType = "video/mp4";
      let encodeVideo = true;
      const metadata: Record<string, unknown> = {};
      const audioMap = ["-map", "0:a:0?"];
      if (operation.startsWith("audio.")) {
        ext = "wav";
        mimeType = "audio/wav";
      }
      if (operation.startsWith("image.")) {
        ext = "png";
        mimeType = "image/png";
      }

      switch (operation) {
        case "video.mux_audio": {
          const video = file("video"), audio = file("audio");
          const videoSeconds = seconds(await probeMediaFile(video, signal));
          const replacement = await probeMediaFile(audio, signal);
          if (!streamInfo(replacement).audio) throw new Error("The replacement must include an audio track.");
          args = ["-i", video, "-i", audio, "-map", "0:v:0", "-map", "1:a:0", "-c:v", "copy",
            "-c:a", "aac", "-b:a", "192k", "-ar", "48000", "-af", "apad", "-t", videoSeconds.toFixed(6), "-movflags", "+faststart"];
          encodeVideo = false;
          break;
        }
        case "video.contact_sheet": {
          const src = file("video");
          const probe = await probeMediaFile(src, signal);
          const duration = seconds(probe);
          const cols = bounded(Math.round(num("columns", 3)), 1, 6);
          const rows = bounded(Math.round(num("rows", 2)), 1, 6);
          const count = rows * cols;
          const step = duration / count;
          const ratio = (probe.width ?? 1) / (probe.height ?? 1);
          const w = Math.max(2, Math.round(320 * Math.min(1, ratio) / 2) * 2);
          const h = Math.max(2, Math.round(320 / Math.max(1, ratio) / 2) * 2);
          Object.assign(metadata, { frameCount: count, columns: cols, rows, intervalSec: step });
          // Sample the middle of each interval. Clone the final frame for
          // very short inputs so all cells come from real decoded media.
          const filter = ["setpts=PTS-STARTPTS", `tpad=stop_mode=clone:stop_duration=${step.toFixed(8)}`,
            `fps=fps=${count}/${duration.toFixed(8)}:start_time=0:round=near`,
            `scale=${w}:${h},setsar=1`, `tile=${cols}x${rows}:nb_frames=${count}:margin=4:padding=4:color=0x151820`];
          args = ["-i", src, "-an", "-vf", filter.join(",")];
          ext = "png";
          mimeType = "image/png";
          break;
        }
        case "video.trim": {
          const start = Math.max(0, num("startSec", 0));
          const end = Math.max(start + 0.1, num("endSec", 8));
          args = ["-ss", String(start), "-i", file("video"), "-t", String(end - start)];
          encodeVideo = boolParam(params, "reencode", true);
          if (!encodeVideo) args.push("-c", "copy");
          break;
        }
        case "video.resize_crop": {
          const aspect = str("aspect", "9:16");
          const [w, h] = boolParam(params, "fullHD", false)
            ? aspect === "9:16" ? [1080, 1920] : aspect === "1:1" ? [1080, 1080] : aspect === "4:3" ? [1440, 1080] : [1920, 1080]
            : aspect === "9:16" ? [360, 640] : aspect === "1:1" ? [480, 480]
            : aspect === "4:3" ? [640, 480] : [640, 360];
          const filter = str("fitMode", "cover") === "contain"
            ? `scale=${w}:${h}:force_original_aspect_ratio=decrease,pad=${w}:${h}:(ow-iw)/2:(oh-ih)/2`
            : `scale=${w}:${h}:force_original_aspect_ratio=increase,crop=${w}:${h}`;
          args = ["-i", file("video"), "-vf", filter + ",setsar=1"];
          break;
        }
        case "video.speed": {
          const src = file("video");
          const p = await probeMediaFile(src, signal);
          const factor = bounded(num("factor", 1.25), 0.25, 4);
          const duration = seconds(p) / factor;
          const fps = p.fps ?? 30;
          // FFmpeg 8.0.1 can deadlock when atempo and apad share a graph at >1×.
          // Limit audio with atrim and cap both streams at the measured video endpoint.
          const end = duration.toFixed(6);
          const vf = `settb=AVTB,setpts=(PTS-STARTPTS)/${factor},fps=${fps},tpad=stop_mode=clone:stop_duration=1,trim=duration=${end}`;
          args = ["-i", src, "-vf", vf];
          if (streamInfo(p).audio) {
            const af = boolParam(params, "preservePitch", true)
              ? tempoFilters(factor) : `aresample=48000,asetrate=${Math.round(48_000 * factor)},aresample=48000`;
            args.push("-af", `${af},atrim=duration=${end}`);
          }
          args.push("-t", end);
          break;
        }
        case "video.concat":
          args = await concatPlan(files("clips", "videoB"), params, signal);
          break;
        case "video.burn_subtitles": {
          const caption = await captionFilter(dir, items(inputs, "subtitle")[0], params);
          metadata.cueCount = caption.count;
          args = ["-i", file("video"), "-vf", caption.filter];
          break;
        }
        case "video.overlay_pip": {
          const base = file("base");
          const p = await probeMediaFile(base, signal);
          const ratio = bounded(num("scaleRatio", 0.28), 0.05, 1);
          const width = Math.max(2, Math.round((p.width ?? 0) * ratio / 2) * 2);
          const opacity = bounded(num("opacity", 1), 0, 1);
          const [x, y] = position(str("position", "bottom-right"), false, 0);
          const graph = `[1:v]scale=${width}:-2,format=rgba,colorchannelmixer=aa=${opacity}[pip];[0:v][pip]overlay=x=${x}:y=${y}:eof_action=repeat[out]`;
          args = ["-i", base, "-i", file("overlay"), "-filter_complex", graph, "-map", "[out]", ...audioMap];
          break;
        }
        case "video.chroma_key": {
          const foreground = file("foreground");
          const p = await probeMediaFile(foreground, signal);
          const duration = seconds(p);
          const size = `${p.width}:${p.height}`;
          const color = str("keyColor", "0x00FF00").replace(/^(?:0x|#)/i, "");
          if (!/^[a-fA-F0-9]{6}$/.test(color)) throw new Error("Use a six-digit hex key color.");
          const similarity = bounded(num("similarity", 0.28), 0.01, 1);
          const blend = bounded(num("blend", 0.08), 0, 1);
          const background = items(inputs, "background").length
            ? ["-i", file("background")]
            : ["-f", "lavfi", "-i", `color=black:s=${p.width}x${p.height}:d=${duration}`];
          const graph = [
            `[1:v]scale=${size},setsar=1,fps=${p.fps ?? 30},tpad=stop_mode=clone:stop_duration=${duration},trim=duration=${duration}[bg]`,
            `[0:v]format=rgba,colorkey=0x${color}:${similarity}:${blend}[keyed]`,
            "[bg][keyed]overlay=shortest=1[out]",
          ].join(";");
          args = ["-i", foreground, ...background, "-filter_complex", graph, "-map", "[out]", ...audioMap, "-t", String(duration)];
          break;
        }
        case "video.extract_audio": {
          const format = str("format", "wav");
          ext = format === "mp3" ? "mp3" : format === "aac" ? "m4a" : "wav";
          mimeType = format === "mp3" ? "audio/mpeg" : format === "aac" ? "audio/mp4" : "audio/wav";
          args = ["-i", file("video"), "-vn", "-ar", String(num("sampleRate", 48000))];
          if (format === "mp3") args.push("-b:a", "192k");
          break;
        }
        case "audio.normalize_lufs":
          args = ["-i", file("audio"), "-vn", "-af", `loudnorm=I=${num("targetLufs", -14)}:TP=${num("truePeakDb", -1.5)}:LRA=11:print_format=json`, "-ar", "48000"];
          break;
        case "audio.mix_duck": {
          const voice = file("voice");
          const duration = seconds(await probeMediaFile(voice, signal)).toFixed(6);
          const gain = bounded(num("musicGainDb", -8), -24, 6);
          const duck = Math.abs(bounded(num("duckDb", -12), -30, -2));
          const graph = [
            "[0:a]asplit=2[voice][key]",
            `[1:a]volume=${gain}dB,apad=whole_dur=${duration},atrim=duration=${duration}[bed]`,
            `[bed][key]sidechaincompress=threshold=0.025:ratio=${1 + duck / 2}:attack=20:release=250[ducked]`,
            "[voice][ducked]amix=inputs=2:duration=first:normalize=0[out]",
          ].join(";");
          args = ["-i", voice, "-i", file("music"), "-filter_complex", graph, "-map", "[out]"];
          break;
        }
        case "audio.silence_cut": {
          const src = file("audio");
          const originalSec = seconds(await probeMediaFile(src, signal));
          const threshold = `${num("thresholdDb", -36)}dB`;
          const min = bounded(num("minSilenceSec", 0.45), 0.01, 60);
          const { stderr } = await execFileAsync("ffmpeg", [
            "-nostdin", "-hide_banner", "-nostats", "-i", src, "-vn",
            "-af", `asetpts=PTS-STARTPTS,silencedetect=noise=${threshold}:d=${min}`, "-f", "null", "-",
          ], { signal, timeout: 60_000, maxBuffer: 8 * 1024 * 1024 });
          const segments = activeSegments(stderr, originalSec);
          if (!segments.length) throw new Error("No audio remains above the silence threshold.");
          Object.assign(metadata, { originalSec, segments });
          // Some FFmpeg versions retain the entire stop_duration before every cut. Trim
          // the measured ranges first, preserving short pauses, then clean up boundaries.
          const ranges = segments.map(({ startSec, endSec }, i) =>
            `[0:a]asetpts=PTS-STARTPTS,atrim=start=${startSec}:end=${endSec},asetpts=PTS-STARTPTS[s${i}]`
          );
          const concat = segments.map((_, i) => `[s${i}]`).join("") + `concat=n=${segments.length}:v=0:a=1`;
          const trim = `silenceremove=start_periods=1:start_duration=0:start_threshold=${threshold}:stop_periods=-1:stop_duration=${min}:stop_threshold=${threshold}`;
          args = ["-i", src, "-filter_complex", [...ranges, `${concat},${trim}[out]`].join(";"), "-map", "[out]"];
          break;
        }
        case "image.compose_grid":
          args = gridPlan(files("images"), params);
          break;
        case "video.watermark":
        case "image.watermark": {
          const text = extractArtifactText(items(inputs, "text")[0]).trim() || str("watermarkText", "NODEREEL STUDIO").trim();
          if (!text) throw new Error("Enter the watermark text.");
          await writeFile(join(dir, "label.txt"), text);
          const [x, y] = position(str("corner", "bottom-right"), true, 8);
          const alpha = bounded(num("opacity", 0.72), 0, 1);
          const filter = `drawtext=textfile=label.txt:expansion=none:fontcolor=white@${alpha}:fontsize=max(12\\,h/16):borderw=1:bordercolor=black@${alpha}:x=${x}:y=${y}`;
          args = ["-i", file(operation === "video.watermark" ? "video" : "image"), "-vf", filter];
          break;
        }
        default:
          throw new Error(`Unsupported media operation: ${operation}`);
      }

      if (ext === "mp4" && encodeVideo) args.push("-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac");
      if (ext === "png") args.push("-frames:v", "1", "-c:v", "png", "-update", "1");
      const logDetails = operation === "audio.normalize_lufs";
      const temp = join(dir, `render.${ext}`);
      const command = ["-nostdin", "-hide_banner", "-loglevel", logDetails ? "info" : "error", "-y",
        "-progress", "pipe:1", "-nostats", "-stats_period", "0.2",
        "-filter_threads", "2", "-filter_complex_threads", "2", ...args, "-threads", "2", temp];
      req.reportProgress?.(10, "Encoding");
      const { stderr } = await encode(command, dir, req).catch((err: Error & { stderr?: string }) => {
        const detail = err.stderr?.trim().split("\n").slice(-4).join(" ").slice(0, 400);
        throw new Error(`FFmpeg could not render ${operation}. ${detail || "Check the input files and installed filters."}`);
      });
      req.reportProgress?.(93, "Checking output");
      const probed = await probeMediaFile(temp, signal);
      const { audio, video } = streamInfo(probed);
      if (ext === "mp4" || ext === "png" ? !video : !audio) throw new Error("The output is missing its required media stream.");
      if (operation === "video.mux_audio" && !audio) throw new Error("The replacement audio was not muxed.");
      if (ext !== "png") seconds(probed);
      const lufs = Number(/"output_i"\s*:\s*"(-?[\d.]+)"/.exec(stderr)?.[1]);
      const key = req.cacheKey.replace(/[^A-Za-z0-9_-]/g, "_");
      const outputPath = join(this.mediaDir, `${key}_${operation.replace(".", "_")}.${ext}`);
      signal?.throwIfAborted();
      await rename(temp, outputPath);
      return {
        executedRealFfmpeg: true, outputPath, mimeType, byteSize: statSync(outputPath).size,
        durationSec: probed.durationSec, width: probed.width, height: probed.height,
        fps: probed.fps, codec: probed.codec, lufs: Number.isFinite(lufs) ? lufs : undefined,
        ffmpegArgs: [...command.slice(0, -1), outputPath], metadata: { ...metadata, channels: audio?.channels },
      };
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }
}
