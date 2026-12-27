/** Atomic binary delivery and streaming, dependency-free PKZIP (STORE + CRC-32). */
import { createHash, randomUUID } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdir, open, rename, rm, stat, type FileHandle } from "node:fs/promises";
import { basename, join, resolve } from "node:path";
import type { ArtifactContent, ArtifactWriter } from "../types/graph.js";
import { fingerprintFile } from "./file-hash.js";
import { decodeImageFrame, probeMediaFile } from "./media-runner.js";

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function updateCrc(crc: number, bytes: Uint8Array): number {
  for (const byte of bytes) crc = CRC32_TABLE[(crc ^ byte) & 0xff]! ^ (crc >>> 8);
  return crc;
}

function safeName(filename: string): string {
  const name = basename(filename.replace(/\\/g, "/")).replace(/[^\p{L}\p{N}._-]/gu, "_");
  if (!name || /^\.+$/.test(name)) throw new Error("Choose a valid output filename.");
  return name;
}

function checkZipSize(size: number): void {
  if (size >= 0xffffffff) throw new Error("This bundle needs ZIP64. Split it into smaller archives under 4 GiB.");
}

function headers(name: Buffer, size: number, crc: number, offset: number) {
  checkZipSize(offset + 30 + name.length + size);
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(20, 4);
  local.writeUInt16LE(0x0800, 6); // UTF-8, STORE
  local.writeUInt16LE(33, 12); // 1980-01-01
  local.writeUInt32LE(crc, 14);
  local.writeUInt32LE(size, 18);
  local.writeUInt32LE(size, 22);
  local.writeUInt16LE(name.length, 26);
  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50, 0);
  central.writeUInt16LE(20, 4);
  local.copy(central, 6, 4, 30);
  central.writeUInt32LE(offset, 42);
  return { local, central };
}

function directory(entries: Buffer[], offset: number): Buffer {
  const central = Buffer.concat(entries);
  const count = entries.length / 2;
  if (count >= 0xffff) throw new Error("Too many files for a ZIP32 archive.");
  checkZipSize(offset + central.length + 22);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(count, 8);
  end.writeUInt16LE(count, 10);
  end.writeUInt32LE(central.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([central, end]);
}

/** In-memory helper for small callers. DiskArtifactWriter streams large media below. */
export function buildZipBuffer(entries: Array<{ name: string; content: string | Uint8Array }>): Buffer {
  const parts: Buffer[] = [];
  const records: Buffer[] = [];
  let offset = 0;
  for (const entry of entries) {
    const name = Buffer.from(safeName(entry.name));
    const data = Buffer.from(entry.content);
    const crc = (updateCrc(0xffffffff, data) ^ 0xffffffff) >>> 0;
    const { local, central } = headers(name, data.length, crc, offset);
    parts.push(local, name, data);
    records.push(central, name);
    offset += local.length + name.length + data.length;
  }
  return Buffer.concat([...parts, directory(records, offset)]);
}

async function writeBytes(file: FileHandle, position: number, data: Uint8Array) {
  let written = 0;
  while (written < data.byteLength) {
    const { bytesWritten } = await file.write(data, written, data.byteLength - written, position + written);
    if (!bytesWritten) throw new Error("Could not finish writing the file.");
    written += bytesWritten;
  }
}

async function copyContent(file: FileHandle, start: number, content: ArtifactContent, zip: boolean, signal?: AbortSignal) {
  let size = 0;
  let crc = 0xffffffff;
  const reference = typeof content === "string" || content instanceof Uint8Array ? undefined : content;
  const hash = reference?.fileSha256 ? createHash("sha256") : undefined;
  const chunks = typeof content === "string" || content instanceof Uint8Array
    ? [Buffer.from(content)]
    : createReadStream(content.filePath);
  for await (const chunk of chunks) {
    signal?.throwIfAborted();
    if (zip) {
      checkZipSize(start + size + chunk.length);
      crc = updateCrc(crc, chunk);
    }
    hash?.update(chunk);
    await writeBytes(file, start + size, chunk);
    size += chunk.length;
  }
  if (hash && hash.digest("hex") !== reference?.fileSha256) {
    throw new Error("The source changed during export. Run the workflow again.");
  }
  return { size, crc: (crc ^ 0xffffffff) >>> 0 };
}

export class DiskArtifactWriter implements ArtifactWriter {
  public readonly outputsDir: string;
  readonly fingerprintFile = fingerprintFile;

  constructor(workspaceDir: string) {
    this.outputsDir = join(resolve(workspaceDir), "outputs");
  }

  private async publish(filename: string, scope: string | undefined, write: (file: FileHandle) => Promise<void>, signal?: AbortSignal, imageMime?: string) {
    signal?.throwIfAborted();
    const folder = scope ? join(this.outputsDir, safeName(scope)) : this.outputsDir;
    await mkdir(folder, { recursive: true });
    const filePath = join(folder, safeName(filename));
    const temp = join(folder, `.${randomUUID()}.part`);
    try {
      const file = await open(temp, "wx");
      try {
        await write(file);
        await file.sync();
      } finally {
        await file.close();
      }
      if (imageMime) {
        const probe = await probeMediaFile(temp, signal);
        const codec = imageMime === "image/jpeg" ? "mjpeg" : "png";
        if (probe.codec !== codec || !probe.width || !probe.height) throw new Error("The provider returned invalid image data.");
        await decodeImageFrame(temp, signal);
      }
      const byteSize = (await stat(temp)).size;
      signal?.throwIfAborted();
      await rename(temp, filePath);
      return { filePath, byteSize };
    } finally {
      await rm(temp, { force: true });
    }
  }

  async saveAsset(filename: string, data: ArtifactContent, mimeType: string, scope?: string, signal?: AbortSignal) {
    if (typeof data === "string" && (/^(audio|video|image)\//.test(mimeType) ||
        /\.(mp4|mov|webm|wav|mp3|m4a|png|jpe?g|zip)$/i.test(filename))) {
      throw new Error("A binary file is required for this media format.");
    }
    return this.publish(filename, scope, async (file) => {
      await copyContent(file, 0, data, false, signal);
    }, signal, data instanceof Uint8Array && ["image/jpeg", "image/png"].includes(mimeType) ? mimeType : undefined);
  }

  async createZipBundle(bundleName: string, entries: Array<{ name: string; content: ArtifactContent }>, scope?: string, signal?: AbortSignal) {
    const filename = /\.zip$/i.test(bundleName) ? bundleName : `${bundleName}.zip`;
    const result = await this.publish(filename, scope, async (file) => {
      const records: Buffer[] = [];
      let offset = 0;
      for (const entry of entries) {
        const name = Buffer.from(safeName(entry.name));
        // Reserve the local header, then seek back to fill in the measured CRC and size.
        const start = offset + 30 + name.length;
        const { size, crc } = await copyContent(file, start, entry.content, true, signal);
        const { local, central } = headers(name, size, crc, offset);
        await writeBytes(file, offset, Buffer.concat([local, name]));
        records.push(central, name);
        offset = start + size;
      }
      await writeBytes(file, offset, directory(records, offset));
    }, signal);
    return { ...result, entryCount: entries.length };
  }
}
