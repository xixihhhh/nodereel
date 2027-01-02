/**
 * Portable `.nodereel.zip` Workflow Pack Exporter & Verifier (`src/engine/pack-export.ts`).
 *
 * Bundles:
 *   - `workflow.nodereel.json` (canonical workflow DAG definition)
 *   - `sweep.json` (optional parameter sweep matrix configuration)
 *   - `assets/<path>` (optional small sample assets, size-capped)
 *   - `manifest.json` (schema v1.0 SHA-256 inventory)
 *   - `SHA256SUMS.txt` (standard checksum list covering every bundled file including manifest.json)
 *
 * Security & Determinism:
 *   - 100% browser-safe & Node-identical (zero `node:*` imports, pure-TS PKZIP STORE + CRC-32).
 *   - Fixed deterministic DOS timestamps & sorted entries => identical inputs produce identical SHA-256.
 *   - Strict archive verification rejects path traversal (`../`, `\`, `/abs`, `C:`), POSIX symlinks,
 *     duplicate entry names, reserved JSON prototype keys, CRC-32 mismatches, SHA-256 tampering,
 *     unlisted rogue files, and zip bombs.
 */

import type { NodeDefinition, RunRecord, WorkflowDocument } from "../types/graph.js";
import { validateWorkflow } from "./dag.js";
import { canonicalStringify, sha256Hex } from "./hash.js";
import {
  type ProvenanceBundleV1,
  type ProvenanceVerificationResult,
  buildProvenanceBundle,
  verifyProvenanceBundle,
} from "./provenance.js";
import { type SweepConfig, expandParameterGrid } from "./sweep.js";
import { NODE_REGISTRY } from "../nodes/registry.js";

export const PACK_FORMAT = "nodereel-workflow-pack";
export const PACK_SCHEMA_VERSION = "1.0";
export const PACK_GENERATOR = "nodereel@0.7.0";

export const MAX_PACK_ENTRIES = 256;
export const MAX_SINGLE_ASSET_BYTES = 4 * 1024 * 1024; // 4 MiB per sample asset
export const MAX_TOTAL_PACK_BYTES = 32 * 1024 * 1024; // 32 MiB total uncompressed

export interface WorkflowPackAssetInput {
  /** Relative path under `assets/` (e.g. `sample.csv` or `assets/sample.csv`). */
  path: string;
  content: string | Uint8Array;
  mimeType?: string;
}

export interface WorkflowPackManifestEntry {
  path: string;
  sha256: string;
  byteSize: number;
  mimeType: string;
}

export interface WorkflowPackManifest {
  format: typeof PACK_FORMAT;
  schemaVersion: typeof PACK_SCHEMA_VERSION;
  generator: string;
  workflowId: string;
  workflowName: string;
  workflowSha256: string;
  sweepSha256?: string;
  provenanceSha256?: string;
  bundleSha256: string;
  entries: WorkflowPackManifestEntry[];
}

export interface ExportWorkflowPackOptions {
  workflow: WorkflowDocument;
  sweep?: SweepConfig;
  assets?: WorkflowPackAssetInput[];
  /** Auto-bundle small inline workflow samples (CSV, SRT, README) when no explicit assets exist. */
  includeDefaultSamples?: boolean;
  /** Embed a deterministic `nodereel.provenance.v1` JSON (`provenance.json`) into the pack. */
  includeProvenance?: boolean;
  /** Optional pre-built provenance bundle to embed (implies `includeProvenance: true`). */
  provenance?: ProvenanceBundleV1;
  /** Optional run record used when generating embedded `provenance.json`. */
  run?: RunRecord;
  registry?: Map<string, NodeDefinition>;
}

export interface ExportWorkflowPackResult {
  filename: string;
  zipBytes: Uint8Array;
  packSha256: string;
  byteSize: number;
  entryCount: number;
  manifest: WorkflowPackManifest;
  sha256Sums: string;
  provenance?: ProvenanceBundleV1;
}

export interface WorkflowPackVerifyResult {
  valid: boolean;
  packSha256: string;
  manifest?: WorkflowPackManifest;
  workflow?: WorkflowDocument;
  sweep?: SweepConfig;
  provenance?: ProvenanceBundleV1;
  provenanceVerification?: ProvenanceVerificationResult;
  assets: Array<{
    path: string;
    byteSize: number;
    sha256: string;
    mimeType: string;
    bytes: Uint8Array;
  }>;
  errors: string[];
  warnings: string[];
}

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder("utf-8", { fatal: true });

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

export function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    c = CRC32_TABLE[(c ^ bytes[i]!) & 0xff]! ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function toBytes(content: string | Uint8Array): Uint8Array {
  return typeof content === "string" ? textEncoder.encode(content) : content;
}

function inferMimeType(path: string): string {
  const lower = path.toLowerCase();
  if (lower.endsWith(".json")) return "application/json";
  if (lower.endsWith(".csv")) return "text/csv";
  if (lower.endsWith(".srt")) return "application/x-subrip";
  if (lower.endsWith(".txt") || lower.endsWith(".md")) return "text/plain";
  if (lower.endsWith(".svg")) return "image/svg+xml";
  if (lower.endsWith(".png")) return "image/png";
  if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
  if (lower.endsWith(".mp4")) return "video/mp4";
  if (lower.endsWith(".wav")) return "audio/wav";
  if (lower.endsWith(".mp3")) return "audio/mpeg";
  return "application/octet-stream";
}

/**
 * Validates and normalizes a ZIP entry path, blocking path traversal, backslashes,
 * absolute paths, Windows drive letters, NUL/control chars, and dot segments.
 */
export function validateZipEntryPath(rawPath: string): string {
  if (typeof rawPath !== "string" || rawPath.length === 0) {
    throw new Error("Invalid ZIP entry path: empty path.");
  }
  if (/[\x00-\x1f\x7f]/.test(rawPath)) {
    throw new Error(`Invalid ZIP entry path "${rawPath}": contains control characters.`);
  }
  if (rawPath.includes("\\")) {
    throw new Error(`Path traversal rejected for "${rawPath}": backslashes are not allowed.`);
  }
  if (rawPath.startsWith("/") || /^[a-zA-Z]:/.test(rawPath)) {
    throw new Error(`Path traversal rejected for "${rawPath}": absolute paths are not allowed.`);
  }
  if (rawPath.endsWith("/")) {
    throw new Error(`Invalid ZIP entry path "${rawPath}": directory entries are not permitted.`);
  }
  const segments = rawPath.split("/");
  for (const seg of segments) {
    if (!seg || seg === "." || seg === "..") {
      throw new Error(`Path traversal rejected for "${rawPath}": unsafe path segment "${seg}".`);
    }
  }
  return segments.join("/");
}

function normalizeAssetPath(rawPath: string): string {
  const clean = validateZipEntryPath(rawPath.replace(/^\/+/, ""));
  if (
    clean === "manifest.json" ||
    clean === "workflow.nodereel.json" ||
    clean === "sweep.json" ||
    clean === "provenance.json" ||
    clean === "SHA256SUMS.txt"
  ) {
    throw new Error(`Asset path "${rawPath}" conflicts with reserved pack file.`);
  }
  return clean.startsWith("assets/") ? clean : `assets/${clean}`;
}

function safeJsonParse(raw: string, label: string): unknown {
  try {
    return JSON.parse(raw, (key, value) => {
      if (key === "__proto__" || key === "prototype" || key === "constructor") {
        throw new Error(`Reserved property "${key}" in ${label}.`);
      }
      return value;
    });
  } catch (err) {
    throw new Error(`Invalid JSON in ${label}: ${err instanceof Error ? err.message : String(err)}`);
  }
}

/**
 * Pure-TS deterministic PKZIP writer (STORE method 0, CRC-32, UTF-8 flag 0x0800,
 * deterministic 1980-01-01 timestamp, lexicographically sorted entries).
 */
export function buildDeterministicZip(
  entries: Array<{ path: string; bytes: Uint8Array }>
): Uint8Array {
  if (entries.length > MAX_PACK_ENTRIES) {
    throw new Error(`Too many pack entries (${entries.length} > ${MAX_PACK_ENTRIES}).`);
  }

  const seen = new Set<string>();
  const normalized = entries.map((entry) => {
    const cleanPath = validateZipEntryPath(entry.path);
    if (seen.has(cleanPath)) {
      throw new Error(`Duplicate ZIP entry path "${cleanPath}".`);
    }
    seen.add(cleanPath);
    return { path: cleanPath, bytes: entry.bytes };
  });

  normalized.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));

  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;

  for (const entry of normalized) {
    const nameBytes = textEncoder.encode(entry.path);
    const data = entry.bytes;
    const checksum = crc32(data);

    const local = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true); // Local file header signature
    lv.setUint16(4, 20, true); // Version needed (2.0)
    lv.setUint16(6, 0x0800, true); // UTF-8 filename flag
    lv.setUint16(8, 0, true); // Compression method: 0 (STORE)
    lv.setUint16(10, 0, true); // Mod time 00:00:00
    lv.setUint16(12, 33, true); // Mod date 1980-01-01
    lv.setUint32(14, checksum, true);
    lv.setUint32(18, data.length, true);
    lv.setUint32(22, data.length, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true);
    local.set(nameBytes, 30);

    const central = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(central.buffer);
    cv.setUint32(0, 0x02014b50, true); // Central directory header signature
    cv.setUint16(4, (3 << 8) | 20, true); // Version made by: Unix (3), spec 2.0
    cv.setUint16(6, 20, true); // Version needed
    cv.setUint16(8, 0x0800, true); // UTF-8 flag
    cv.setUint16(10, 0, true); // Method: STORE
    cv.setUint16(12, 0, true);
    cv.setUint16(14, 33, true);
    cv.setUint32(16, checksum, true);
    cv.setUint32(20, data.length, true);
    cv.setUint32(24, data.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true); // Extra length
    cv.setUint16(32, 0, true); // Comment length
    cv.setUint16(34, 0, true); // Disk number
    cv.setUint16(36, 0, true); // Internal attrs
    cv.setUint32(38, (0o100644 << 16) >>> 0, true); // Regular file rw-r--r--
    cv.setUint32(42, offset, true); // Relative local header offset
    central.set(nameBytes, 46);

    localParts.push(local, data);
    centralParts.push(central);
    offset += local.length + data.length;
  }

  const centralSize = centralParts.reduce((s, p) => s + p.length, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, normalized.length, true);
  ev.setUint16(10, normalized.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);
  ev.setUint16(20, 0, true);

  const totalLen = offset + centralSize + eocd.length;
  const out = new Uint8Array(totalLen);
  let pos = 0;
  for (const part of localParts) {
    out.set(part, pos);
    pos += part.length;
  }
  for (const part of centralParts) {
    out.set(part, pos);
    pos += part.length;
  }
  out.set(eocd, pos);
  return out;
}

/**
 * Strictly parses a PKZIP STORE archive with path-traversal protection, symlink rejection,
 * duplicate detection, local/central header consistency checks, and CRC-32 validation.
 */
export function parseZipArchive(zipBytes: Uint8Array): Map<string, Uint8Array> {
  if (!(zipBytes instanceof Uint8Array) || zipBytes.length < 22) {
    throw new Error("Invalid ZIP archive: file is too small.");
  }

  const view = new DataView(zipBytes.buffer, zipBytes.byteOffset, zipBytes.byteLength);

  // Locate EOCD scanning backwards within max ZIP comment window (65535 + 22)
  const minEocdPos = Math.max(0, zipBytes.length - 65557);
  let eocdPos = -1;
  for (let i = zipBytes.length - 22; i >= minEocdPos; i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      const commentLen = view.getUint16(i + 20, true);
      if (i + 22 + commentLen === zipBytes.length) {
        eocdPos = i;
        break;
      }
    }
  }
  if (eocdPos < 0) {
    throw new Error("Invalid ZIP archive: End of Central Directory not found.");
  }

  const totalEntries = view.getUint16(eocdPos + 10, true);
  const centralSize = view.getUint32(eocdPos + 12, true);
  const centralOffset = view.getUint32(eocdPos + 16, true);

  if (totalEntries > MAX_PACK_ENTRIES) {
    throw new Error(`ZIP archive exceeds maximum entry count (${totalEntries} > ${MAX_PACK_ENTRIES}).`);
  }
  if (centralOffset + centralSize > eocdPos) {
    throw new Error("Invalid ZIP archive: central directory exceeds archive bounds.");
  }

  const files = new Map<string, Uint8Array>();
  let cursor = centralOffset;
  let totalBytesRead = 0;

  for (let i = 0; i < totalEntries; i++) {
    if (cursor + 46 > centralOffset + centralSize) {
      throw new Error("Invalid ZIP archive: truncated central directory entry.");
    }
    if (view.getUint32(cursor, true) !== 0x02014b50) {
      throw new Error("Invalid ZIP archive: corrupt central directory signature.");
    }

    const flags = view.getUint16(cursor + 8, true);
    const method = view.getUint16(cursor + 10, true);
    const expectedCrc = view.getUint32(cursor + 16, true);
    const compSize = view.getUint32(cursor + 20, true);
    const uncompSize = view.getUint32(cursor + 24, true);
    const nameLen = view.getUint16(cursor + 28, true);
    const extraLen = view.getUint16(cursor + 30, true);
    const commentLen = view.getUint16(cursor + 32, true);
    const externalAttrs = view.getUint32(cursor + 38, true);
    const localOffset = view.getUint32(cursor + 42, true);

    if (flags & 0x0001) {
      throw new Error("Encrypted ZIP entries are not supported in .nodereel.zip packs.");
    }
    if (method !== 0) {
      throw new Error(`Unsupported ZIP compression method ${method} (expected STORE = 0).`);
    }
    if (compSize !== uncompSize) {
      throw new Error("Invalid ZIP archive: STORE entry compressed and uncompressed sizes differ.");
    }

    const unixMode = (externalAttrs >>> 16) & 0o170000;
    if (unixMode === 0o120000) {
      throw new Error("Security violation: symbolic links are not permitted in .nodereel.zip packs.");
    }

    if (cursor + 46 + nameLen + extraLen + commentLen > centralOffset + centralSize) {
      throw new Error("Invalid ZIP archive: central directory entry overflows bounds.");
    }
    const rawName = textDecoder.decode(zipBytes.subarray(cursor + 46, cursor + 46 + nameLen));
    const safePath = validateZipEntryPath(rawName);
    if (files.has(safePath)) {
      throw new Error(`Security violation: duplicate ZIP entry "${safePath}".`);
    }

    // Validate matching local file header
    if (localOffset + 30 > centralOffset) {
      throw new Error(`Invalid ZIP archive: local header out of bounds for "${safePath}".`);
    }
    if (view.getUint32(localOffset, true) !== 0x04034b50) {
      throw new Error(`Invalid ZIP archive: corrupt local file header for "${safePath}".`);
    }

    const localNameLen = view.getUint16(localOffset + 26, true);
    const localExtraLen = view.getUint16(localOffset + 28, true);
    const localName = textDecoder.decode(
      zipBytes.subarray(localOffset + 30, localOffset + 30 + localNameLen)
    );
    if (localName !== rawName) {
      throw new Error(`Security violation: local/central filename mismatch ("${localName}" vs "${rawName}").`);
    }

    const dataStart = localOffset + 30 + localNameLen + localExtraLen;
    const dataEnd = dataStart + compSize;
    if (dataEnd > centralOffset) {
      throw new Error(`Invalid ZIP archive: file payload out of bounds for "${safePath}".`);
    }

    totalBytesRead += uncompSize;
    if (totalBytesRead > MAX_TOTAL_PACK_BYTES) {
      throw new Error(`ZIP archive exceeds maximum total payload size (${MAX_TOTAL_PACK_BYTES} bytes).`);
    }

    const payload = zipBytes.slice(dataStart, dataEnd);
    const actualCrc = crc32(payload);
    if (actualCrc !== expectedCrc) {
      throw new Error(`CRC-32 mismatch for "${safePath}" (archive may be corrupted or tampered).`);
    }

    files.set(safePath, payload);
    cursor += 46 + nameLen + extraLen + commentLen;
  }

  return files;
}

/**
 * Extracts small inline sample assets embedded in a workflow (CSV tables, SRT captions,
 * and a concise README manifest note) so exported `.nodereel.zip` packs are self-contained.
 */
export function collectDefaultSampleAssets(workflow: WorkflowDocument): WorkflowPackAssetInput[] {
  const assets: WorkflowPackAssetInput[] = [];
  if (workflow.batchSampleCsv && workflow.batchSampleCsv.trim().length > 0) {
    assets.push({
      path: "assets/batch-sample.csv",
      content: workflow.batchSampleCsv.trim() + "\n",
      mimeType: "text/csv",
    });
  }

  for (const node of workflow.nodes) {
    if (node.type === "input.text" && typeof node.params.text === "string" && node.params.text.includes("-->")) {
      assets.push({
        path: `assets/${node.id.replace(/[^a-z0-9_-]/gi, "_")}.srt`,
        content: node.params.text,
        mimeType: "application/x-subrip",
      });
    }
  }

  assets.push({
    path: "assets/pack-readme.txt",
    content: [
      `NodeReel Portable Workflow Pack (${PACK_GENERATOR})`,
      `Workflow: ${workflow.name} (${workflow.id})`,
      `Nodes: ${workflow.nodes.length} · Edges: ${workflow.edges.length}`,
      `Verify with: nodereel pack verify ${workflow.id}.nodereel.zip`,
      "",
    ].join("\n"),
    mimeType: "text/plain",
  });

  return assets;
}

/**
 * Packages a workflow DAG, optional Sweep configuration, small sample assets, and SHA-256
 * verification manifests into a deterministic, self-contained `.nodereel.zip` archive.
 */
export function exportWorkflowPack(
  options: ExportWorkflowPackOptions
): ExportWorkflowPackResult {
  const registry = options.registry ?? NODE_REGISTRY;
  const validation = validateWorkflow(options.workflow, registry);
  if (!validation.valid) {
    const detail = validation.issues
      .filter((i) => i.severity === "error")
      .map((i) => i.message)
      .join("; ");
    throw new Error(`Cannot export invalid workflow: ${detail}`);
  }

  if (options.sweep) {
    expandParameterGrid(options.sweep.axes, options.sweep.maxCombinations ?? 128);
  }

  const contentEntries: Array<{ path: string; bytes: Uint8Array; mimeType: string }> = [];

  const workflowJson = `${JSON.stringify(options.workflow, null, 2)}\n`;
  const workflowBytes = textEncoder.encode(workflowJson);
  const workflowSha256 = sha256Hex(workflowBytes);
  contentEntries.push({
    path: "workflow.nodereel.json",
    bytes: workflowBytes,
    mimeType: "application/json",
  });

  let sweepSha256: string | undefined;
  if (options.sweep) {
    const sweepJson = `${JSON.stringify(options.sweep, null, 2)}\n`;
    const sweepBytes = textEncoder.encode(sweepJson);
    sweepSha256 = sha256Hex(sweepBytes);
    contentEntries.push({
      path: "sweep.json",
      bytes: sweepBytes,
      mimeType: "application/json",
    });
  }

  let provenance: ProvenanceBundleV1 | undefined;
  let provenanceSha256: string | undefined;
  if (options.provenance || options.includeProvenance) {
    provenance =
      options.provenance ??
      buildProvenanceBundle({
        workflow: options.workflow,
        run: options.run,
        registry,
      });
    const provCheck = verifyProvenanceBundle(provenance, {
      workflow: options.workflow,
      run: options.run,
      registry,
    });
    if (!provCheck.valid) {
      throw new Error(`Cannot embed invalid provenance bundle: ${provCheck.errors.join("; ")}`);
    }
    const provenanceJson = `${JSON.stringify(provenance, null, 2)}\n`;
    const provenanceBytes = textEncoder.encode(provenanceJson);
    provenanceSha256 = sha256Hex(provenanceBytes);
    contentEntries.push({
      path: "provenance.json",
      bytes: provenanceBytes,
      mimeType: "application/json",
    });
  }

  const inputAssets =
    options.assets && options.assets.length > 0
      ? options.assets
      : options.includeDefaultSamples !== false
        ? collectDefaultSampleAssets(options.workflow)
        : [];

  let totalAssetBytes = 0;
  for (const asset of inputAssets) {
    const assetPath = normalizeAssetPath(asset.path);
    const bytes = toBytes(asset.content);
    if (bytes.length > MAX_SINGLE_ASSET_BYTES) {
      throw new Error(
        `Sample asset "${assetPath}" (${bytes.length} bytes) exceeds ${MAX_SINGLE_ASSET_BYTES} byte limit.`
      );
    }
    totalAssetBytes += bytes.length;
    if (totalAssetBytes > MAX_TOTAL_PACK_BYTES) {
      throw new Error(`Total sample assets exceed ${MAX_TOTAL_PACK_BYTES} byte pack limit.`);
    }
    contentEntries.push({
      path: assetPath,
      bytes,
      mimeType: asset.mimeType ?? inferMimeType(assetPath),
    });
  }

  contentEntries.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));

  const manifestEntries: WorkflowPackManifestEntry[] = contentEntries.map((item) => ({
    path: item.path,
    sha256: sha256Hex(item.bytes),
    byteSize: item.bytes.length,
    mimeType: item.mimeType,
  }));

  const bundleSha256 = sha256Hex(canonicalStringify(manifestEntries));

  const manifest: WorkflowPackManifest = {
    format: PACK_FORMAT,
    schemaVersion: PACK_SCHEMA_VERSION,
    generator: PACK_GENERATOR,
    workflowId: options.workflow.id,
    workflowName: options.workflow.name,
    workflowSha256,
    ...(sweepSha256 ? { sweepSha256 } : {}),
    ...(provenanceSha256 ? { provenanceSha256 } : {}),
    bundleSha256,
    entries: manifestEntries,
  };

  const manifestBytes = textEncoder.encode(`${JSON.stringify(manifest, null, 2)}\n`);
  const manifestSha256 = sha256Hex(manifestBytes);

  const checksumRows = [
    ...manifestEntries.map((e) => ({ path: e.path, sha256: e.sha256 })),
    { path: "manifest.json", sha256: manifestSha256 },
  ].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));

  const sha256Sums = `${checksumRows.map((row) => `${row.sha256}  ${row.path}`).join("\n")}\n`;
  const sha256SumsBytes = textEncoder.encode(sha256Sums);

  const allEntries = [
    ...contentEntries.map((e) => ({ path: e.path, bytes: e.bytes })),
    { path: "manifest.json", bytes: manifestBytes },
    { path: "SHA256SUMS.txt", bytes: sha256SumsBytes },
  ];

  const zipBytes = buildDeterministicZip(allEntries);
  const safeId = (options.workflow.id || "workflow").replace(/[^a-z0-9._-]/gi, "_");

  return {
    filename: `${safeId}.nodereel.zip`,
    zipBytes,
    packSha256: sha256Hex(zipBytes),
    byteSize: zipBytes.length,
    entryCount: allEntries.length,
    manifest,
    sha256Sums,
    ...(provenance ? { provenance } : {}),
  };
}

/**
 * Verifies a `.nodereel.zip` workflow pack's structural safety, SHA-256 digests,
 * manifest consistency, DAG validity, and optional Sweep configuration.
 */
export function verifyWorkflowPack(
  zipBytes: Uint8Array,
  registry: Map<string, NodeDefinition> = NODE_REGISTRY
): WorkflowPackVerifyResult {
  const packSha256 = sha256Hex(zipBytes);
  const errors: string[] = [];
  const warnings: string[] = [];
  const assets: WorkflowPackVerifyResult["assets"] = [];

  let files: Map<string, Uint8Array>;
  try {
    files = parseZipArchive(zipBytes);
  } catch (err) {
    return {
      valid: false,
      packSha256,
      assets,
      errors: [err instanceof Error ? err.message : String(err)],
      warnings,
    };
  }

  const manifestBytes = files.get("manifest.json");
  const workflowBytes = files.get("workflow.nodereel.json");
  const sumsBytes = files.get("SHA256SUMS.txt");

  if (!manifestBytes) errors.push("Missing required manifest.json.");
  if (!workflowBytes) errors.push("Missing required workflow.nodereel.json.");
  if (!sumsBytes) errors.push("Missing required SHA256SUMS.txt.");
  if (errors.length > 0) {
    return { valid: false, packSha256, assets, errors, warnings };
  }

  let manifest: WorkflowPackManifest;
  try {
    manifest = safeJsonParse(textDecoder.decode(manifestBytes!), "manifest.json") as WorkflowPackManifest;
  } catch (err) {
    return {
      valid: false,
      packSha256,
      assets,
      errors: [err instanceof Error ? err.message : String(err)],
      warnings,
    };
  }

  if (manifest.format !== PACK_FORMAT) {
    errors.push(`Unsupported pack format "${String(manifest.format)}" (expected "${PACK_FORMAT}").`);
  }
  if (manifest.schemaVersion !== PACK_SCHEMA_VERSION) {
    errors.push(`Unsupported pack schemaVersion "${String(manifest.schemaVersion)}".`);
  }
  if (!Array.isArray(manifest.entries) || manifest.entries.length === 0) {
    errors.push("manifest.json must list non-empty entries.");
  }

  // Parse and cross-check SHA256SUMS.txt
  const sumsMap = new Map<string, string>();
  const sumsText = textDecoder.decode(sumsBytes!);
  for (const rawLine of sumsText.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const match = /^([a-f0-9]{64})\s{2}(.+)$/i.exec(line);
    if (!match) {
      errors.push(`Malformed SHA256SUMS.txt line: "${line}".`);
      continue;
    }
    const digest = match[1]!.toLowerCase();
    const path = match[2]!;
    if (sumsMap.has(path)) {
      errors.push(`Duplicate checksum entry in SHA256SUMS.txt for "${path}".`);
    }
    sumsMap.set(path, digest);
  }

  const actualManifestSha = sha256Hex(manifestBytes!);
  if (sumsMap.get("manifest.json") !== actualManifestSha) {
    errors.push("SHA-256 mismatch for manifest.json in SHA256SUMS.txt (tampering detected).");
  }

  const declaredPaths = new Set<string>(["manifest.json", "SHA256SUMS.txt"]);
  if (Array.isArray(manifest.entries)) {
    for (const entry of manifest.entries) {
      try {
        const cleanPath = validateZipEntryPath(entry.path);
        declaredPaths.add(cleanPath);
        const payload = files.get(cleanPath);
        if (!payload) {
          errors.push(`Manifest entry "${cleanPath}" is missing from archive.`);
          continue;
        }
        if (payload.length !== entry.byteSize) {
          errors.push(
            `Size mismatch for "${cleanPath}" (manifest=${entry.byteSize}, actual=${payload.length}).`
          );
        }
        const actualSha = sha256Hex(payload);
        if (actualSha !== entry.sha256) {
          errors.push(`SHA-256 mismatch for "${cleanPath}" against manifest.json (tampering detected).`);
        }
        if (sumsMap.get(cleanPath) !== actualSha) {
          errors.push(`SHA-256 mismatch for "${cleanPath}" against SHA256SUMS.txt (tampering detected).`);
        }
        if (cleanPath.startsWith("assets/")) {
          assets.push({
            path: cleanPath,
            byteSize: payload.length,
            sha256: actualSha,
            mimeType: entry.mimeType || inferMimeType(cleanPath),
            bytes: payload,
          });
        }
      } catch (err) {
        errors.push(err instanceof Error ? err.message : String(err));
      }
    }

    const expectedBundleSha = sha256Hex(canonicalStringify(manifest.entries));
    if (manifest.bundleSha256 !== expectedBundleSha) {
      errors.push("manifest.bundleSha256 mismatch (manifest entries were altered).");
    }
  }

  // Reject any undeclared/rogue files inside the archive
  for (const path of files.keys()) {
    if (!declaredPaths.has(path)) {
      errors.push(`Undeclared file "${path}" found in archive.`);
    }
  }

  const actualWorkflowSha = sha256Hex(workflowBytes!);
  if (manifest.workflowSha256 !== actualWorkflowSha) {
    errors.push("manifest.workflowSha256 does not match workflow.nodereel.json.");
  }

  let workflow: WorkflowDocument | undefined;
  try {
    workflow = safeJsonParse(
      textDecoder.decode(workflowBytes!),
      "workflow.nodereel.json"
    ) as WorkflowDocument;
    const validation = validateWorkflow(workflow, registry);
    if (!validation.valid) {
      for (const issue of validation.issues) {
        if (issue.severity === "error") errors.push(`Workflow error [${issue.code}]: ${issue.message}`);
        else warnings.push(`Workflow warning [${issue.code}]: ${issue.message}`);
      }
    } else {
      for (const issue of validation.issues) {
        if (issue.severity === "warning") warnings.push(`[${issue.code}] ${issue.message}`);
      }
    }
  } catch (err) {
    errors.push(err instanceof Error ? err.message : String(err));
  }

  let sweep: SweepConfig | undefined;
  const sweepBytes = files.get("sweep.json");
  if (sweepBytes) {
    if (manifest.sweepSha256 && manifest.sweepSha256 !== sha256Hex(sweepBytes)) {
      errors.push("manifest.sweepSha256 does not match sweep.json.");
    }
    try {
      sweep = safeJsonParse(textDecoder.decode(sweepBytes), "sweep.json") as SweepConfig;
      expandParameterGrid(sweep.axes, sweep.maxCombinations ?? 128);
    } catch (err) {
      errors.push(`Invalid sweep.json: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  let provenance: ProvenanceBundleV1 | undefined;
  let provenanceVerification: ProvenanceVerificationResult | undefined;
  const provenanceBytes = files.get("provenance.json");
  if (provenanceBytes) {
    if (manifest.provenanceSha256 && manifest.provenanceSha256 !== sha256Hex(provenanceBytes)) {
      errors.push("manifest.provenanceSha256 does not match provenance.json.");
    }
    try {
      provenance = safeJsonParse(
        textDecoder.decode(provenanceBytes),
        "provenance.json"
      ) as ProvenanceBundleV1;
      provenanceVerification = verifyProvenanceBundle(provenance, {
        workflow,
        registry,
      });
      if (!provenanceVerification.valid) {
        for (const err of provenanceVerification.errors) {
          errors.push(`Provenance error: ${err}`);
        }
      }
      for (const warn of provenanceVerification.warnings) {
        warnings.push(`Provenance warning: ${warn}`);
      }
    } catch (err) {
      errors.push(`Invalid provenance.json: ${err instanceof Error ? err.message : String(err)}`);
    }
  } else if (manifest.provenanceSha256) {
    errors.push("manifest.provenanceSha256 declared but provenance.json is missing from archive.");
  }

  return {
    valid: errors.length === 0,
    packSha256,
    manifest,
    workflow,
    sweep,
    ...(provenance ? { provenance } : {}),
    ...(provenanceVerification ? { provenanceVerification } : {}),
    assets,
    errors,
    warnings,
  };
}

/** Browser & Node compatible Base64 encoding for binary ZIP payloads. */
export function bytesToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== "undefined") {
    return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString("base64");
  }
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

/** Browser & Node compatible Base64 decoding for binary ZIP payloads. */
export function base64ToBytes(b64: string): Uint8Array {
  if (typeof Buffer !== "undefined") {
    const buf = Buffer.from(b64, "base64");
    return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
  }
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}
