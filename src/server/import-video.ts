import { createHash, randomUUID } from "node:crypto";
import { createWriteStream } from "node:fs";
import { mkdir, rename, rm } from "node:fs/promises";
import type { IncomingMessage } from "node:http";
import { join } from "node:path";
import { pipeline } from "node:stream/promises";
import type { NodeReelWorkspace } from "../engine/node-runtime.js";

const MAX_BYTES = 512 * 1024 * 1024;

/** The picker sends bytes to Local Studio only. Never use a browser filename
 * as a path, and never overwrite a user's original file. */
export async function importVideo(workspace: NodeReelWorkspace, req: IncomingMessage) {
  const length = Number(req.headers["content-length"]);
  if (!Number.isSafeInteger(length) || length <= 0 || length > MAX_BYTES) {
    throw new Error("Choose a video up to 512 MiB or enter its local path.");
  }
  const dir = join(workspace.workspaceDir, "inputs");
  await mkdir(dir, { recursive: true });
  const temp = join(dir, `.${randomUUID()}.part`);
  try {
    const hash = createHash("sha256");
    let prefix = Buffer.alloc(0);
    await pipeline(req, async function* (source) {
      let size = 0;
      for await (const chunk of source) {
        size += chunk.length;
        if (size > length) throw new Error("The upload exceeded its declared size.");
        if (prefix.length < 12) prefix = Buffer.concat([prefix, chunk.subarray(0, 12 - prefix.length)]);
        hash.update(chunk);
        yield chunk;
      }
      if (size !== length) throw new Error("The video upload was interrupted.");
    }, createWriteStream(temp, { flags: "wx" }));
    const webm = prefix.subarray(0, 4).toString("hex") === "1a45dfa3";
    if (!webm && prefix.subarray(4, 8).toString() !== "ftyp") throw new Error("Choose an MP4, MOV or WebM video.");
    const info = await workspace.mediaExecutor.inspectSource(temp);
    if (info.kind !== "video" || !info.width || !info.height) throw new Error("The file has no video track.");
    const filePath = join(dir, `${hash.digest("hex")}.${webm ? "webm" : "mp4"}`);
    await rename(temp, filePath);
    return { filePath, width: info.width, height: info.height, durationSec: info.durationSec };
  } finally {
    await rm(temp, { force: true });
  }
}
