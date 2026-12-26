/**
 * Local Disk Artifact Writer + zero-dependency RFC-1951/PKZIP standard ZIP writer (STORE + CRC-32).
 */

import { mkdirSync, writeFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import type { ArtifactWriter } from "../types/graph.js";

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

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC32_TABLE[(crc ^ bytes[i]!) & 0xff]! ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/** Builds a valid standard PKZIP archive buffer (STORE method) with zero external packages. */
export function buildZipBuffer(
  entries: Array<{ name: string; content: string | Uint8Array }>
): Buffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  for (const entry of entries) {
    const safeName = entry.name.replace(/^\/+/, "").replace(/\.\./g, "_");
    const nameBuf = Buffer.from(safeName, "utf8");
    const dataBuf =
      typeof entry.content === "string"
        ? Buffer.from(entry.content, "utf8")
        : Buffer.from(entry.content);
    const checksum = crc32(dataBuf);

    // Local file header (30 bytes + name)
    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0); // local header signature
    localHeader.writeUInt16LE(20, 4); // version needed
    localHeader.writeUInt16LE(0x0800, 6); // UTF-8 flag
    localHeader.writeUInt16LE(0, 8); // method 0 = STORE
    localHeader.writeUInt16LE(0, 10); // mod time
    localHeader.writeUInt16LE(0, 12); // mod date
    localHeader.writeUInt32LE(checksum, 14);
    localHeader.writeUInt32LE(dataBuf.length, 18);
    localHeader.writeUInt32LE(dataBuf.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28); // extra length

    localParts.push(localHeader, nameBuf, dataBuf);

    // Central directory header (46 bytes + name)
    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4); // version made by
    centralHeader.writeUInt16LE(20, 6); // version needed
    centralHeader.writeUInt16LE(0x0800, 8); // UTF-8 flag
    centralHeader.writeUInt16LE(0, 10); // STORE
    centralHeader.writeUInt16LE(0, 12);
    centralHeader.writeUInt16LE(0, 14);
    centralHeader.writeUInt32LE(checksum, 16);
    centralHeader.writeUInt32LE(dataBuf.length, 20);
    centralHeader.writeUInt32LE(dataBuf.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE(0, 38);
    centralHeader.writeUInt32LE(offset, 42);

    centralParts.push(centralHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + dataBuf.length;
  }

  const centralBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0); // EOCD signature
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralBuf, eocd]);
}

export class DiskArtifactWriter implements ArtifactWriter {
  public readonly outputsDir: string;

  constructor(workspaceDir: string) {
    this.outputsDir = join(resolve(workspaceDir), "outputs");
  }

  async saveAsset(
    filename: string,
    data: string | Uint8Array,
    _mimeType: string
  ): Promise<{ filePath: string; byteSize: number }> {
    mkdirSync(this.outputsDir, { recursive: true });
    const safeName = basename(filename).replace(/[^a-zA-Z0-9._-]/g, "_") || "artifact.bin";
    const filePath = join(this.outputsDir, safeName);
    const buf = typeof data === "string" ? Buffer.from(data, "utf8") : Buffer.from(data);
    writeFileSync(filePath, buf);
    return { filePath, byteSize: buf.length };
  }

  async createZipBundle(
    bundleName: string,
    entries: Array<{ name: string; content: string | Uint8Array }>
  ): Promise<{ filePath: string; byteSize: number; entryCount: number }> {
    mkdirSync(this.outputsDir, { recursive: true });
    const safeName = basename(bundleName).replace(/[^a-zA-Z0-9._-]/g, "_") || "deliverable.zip";
    const finalName = safeName.endsWith(".zip") ? safeName : `${safeName}.zip`;
    const filePath = join(this.outputsDir, finalName);
    const zipBuf = buildZipBuffer(entries);
    writeFileSync(filePath, zipBuf);
    return { filePath, byteSize: zipBuf.length, entryCount: entries.length };
  }
}
