import { readFile, stat } from "node:fs/promises";
import { createHash } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import type { ArtifactValue, ComfyClient } from "../types/graph.js";
import { isObject, type ComfyPrompt } from "./comfy-preflight.js";

const MAX_IMAGE = 32 * 1024 * 1024;
const MAX_INFO = 16 * 1024 * 1024;

export function localComfyOrigin(endpoint: string): string {
  const match = /^http:\/\/(?:127\.0\.0\.1|localhost):([1-9]\d{0,4})\/?$/.exec(endpoint);
  if (!match || Number(match[1]) > 65535) throw new Error("Use a local ComfyUI address such as http://127.0.0.1:8188.");
  return `http://127.0.0.1:${match[1]}`;
}

async function request(endpoint: string, path: string, signal?: AbortSignal, body?: BodyInit, limit = MAX_INFO) {
  const url = localComfyOrigin(endpoint) + path;
  const response = await fetch(url, {
    method: body ? "POST" : "GET", credentials: "omit", redirect: "error", signal, body,
    headers: typeof body === "string" ? { "Content-Type": "application/json" } : {},
  });
  if (!response.ok || !response.body || Number(response.headers.get("content-length")) > limit) {
    await response.body?.cancel();
    throw new Error(`ComfyUI returned no usable data (HTTP ${response.status}). Check the local server and workflow.`);
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if ((size += value.byteLength) > limit) throw new Error("ComfyUI response exceeds the local size limit.");
      chunks.push(value);
    }
  } finally { await reader.cancel().catch(() => {}); }
  return Buffer.concat(chunks, size);
}

async function json(endpoint: string, path: string, signal?: AbortSignal, body?: BodyInit) {
  const bytes = await request(endpoint, path, signal, body);
  let parsed: unknown;
  try { parsed = JSON.parse(bytes.toString("utf8")); } catch { throw new Error("Expected a JSON response from ComfyUI."); }
  if (!isObject(parsed)) throw new Error("Invalid ComfyUI response.");
  return parsed;
}

function validFile(name: unknown): name is string {
  return typeof name === "string" && name.length <= 255 && !/[\\/\x00-\x1f:]/.test(name) && /\.png$/i.test(name);
}

export class LocalComfyClient implements ComfyClient {
  async inventory(endpoint: string, signal?: AbortSignal) {
    return json(endpoint, "/object_info", signal);
  }

  async generate(endpoint: string, document: ComfyPrompt, reference?: ArtifactValue, signal?: AbortSignal,
    onJob?: (id: string) => void) {
    const prompt = structuredClone(document);
    const slots = Object.values(prompt).filter(n => n.class_type === "LoadImage" && n.inputs.image === "contact-sheet.png");
    if (slots.length && reference) {
      const path = reference.filePath;
      if (!path || !reference.verified || !reference.fileSha256 || reference.mimeType !== "image/png" ||
          (await stat(path)).size > MAX_IMAGE) throw new Error("Connect a verified local PNG under 32 MiB.");
      const bytes = await readFile(path, { signal });
      const digest = createHash("sha256").update(bytes).digest("hex");
      if (digest !== reference.fileSha256) throw new Error("The input image changed. Re-run the source.");
      const upload = new FormData();
      upload.set("image", new Blob([bytes], { type: "image/png" }), `nodereel-${digest}.png`);
      upload.set("type", "input");
      const result = await json(endpoint, "/upload/image", signal, upload);
      if (!validFile(result.name) || result.subfolder) throw new Error("ComfyUI did not accept the reference image.");
      for (const slot of slots) slot.inputs.image = result.name;
    }
    const submitted = await json(endpoint, "/prompt", signal, JSON.stringify({ prompt }));
    const promptId = submitted.prompt_id;
    if (typeof promptId !== "string" || !/^[a-zA-Z0-9_-]{1,128}$/.test(promptId) ||
        (isObject(submitted.node_errors) && Object.keys(submitted.node_errors).length)) {
      throw new Error("ComfyUI rejected the prompt. Review its inputs and models.");
    }
    onJob?.(promptId);
    for (let attempt = 0; attempt < 600; attempt++) {
      if (attempt) await delay(500, undefined, { signal });
      const history = await json(endpoint, "/history/" + promptId, signal);
      const entry = history[promptId];
      if (!isObject(entry)) continue;
      const status = entry.status;
      if (isObject(status) && (status.status_str === "error" || status.status_str === "interrupted")) {
        throw new Error("ComfyUI stopped the job. Check its local history.");
      }
      if (!isObject(entry.outputs)) continue;
      for (const [id, output] of Object.entries(entry.outputs)) {
        if (!["SaveImage", "PreviewImage"].includes(prompt[id]?.class_type ?? "") || !isObject(output) ||
            !Array.isArray(output.images)) continue;
        const image = output.images.find(item => isObject(item) && validFile(item.filename));
        if (!isObject(image) || !validFile(image.filename)) continue;
        const type = image.type ?? "output", subfolder = image.subfolder ?? "";
        if ((type !== "output" && type !== "temp") || typeof subfolder !== "string" ||
            subfolder.startsWith("/") || /[\\:\x00-\x1f]/.test(subfolder) || subfolder.split("/").includes("..")) {
          throw new Error("ComfyUI returned an invalid output location.");
        }
        const params = new URLSearchParams({ filename: image.filename, type, subfolder });
        const png = await request(endpoint, "/view?" + params, signal, undefined, MAX_IMAGE);
        if (png.length < 33 || !png.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex")) ||
            png.toString("ascii", 12, 16) !== "IHDR" || png.readUInt32BE(16) * png.readUInt32BE(20) > 32_000_000) {
          throw new Error("Expected a PNG of at most 32 megapixels from ComfyUI.");
        }
        return { promptId, png };
      }
      if (isObject(status) && status.completed) throw new Error("The completed job did not produce a PNG.");
    }
    throw new Error("Timed out waiting for a local ComfyUI image.");
  }
}
