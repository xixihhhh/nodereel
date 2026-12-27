/**
 * Pure isomorphic node helpers: deterministic SVG visual previews, audio waveforms,
 * RFC-4180 CSV parser, Mustache-style template renderer, and artifact constructors.
 * 100% browser-safe (zero Node built-ins).
 */

import { sha256Hex } from "../engine/hash.js";
import type { ArtifactPreview, ArtifactValue, PortDataType } from "../types/graph.js";

export function strParam(params: Record<string, unknown>, key: string, fallback: string): string {
  const v = params[key];
  if (typeof v === "string") return v;
  if (typeof v === "number" || typeof v === "boolean") return String(v);
  return fallback;
}

export function numParam(params: Record<string, unknown>, key: string, fallback: number): number {
  const v = params[key];
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string" && v.trim() !== "") {
    const n = Number(v);
    if (Number.isFinite(n)) return n;
  }
  return fallback;
}

export function boolParam(params: Record<string, unknown>, key: string, fallback: boolean): boolean {
  const v = params[key];
  if (typeof v === "boolean") return v;
  if (typeof v === "string") {
    if (v.toLowerCase() === "true") return true;
    if (v.toLowerCase() === "false") return false;
  }
  return fallback;
}

export function escapeXml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

/** Deterministic PRNG seeded from a string hash for stable visual previews/waveforms. */
export function seededUnitValues(seed: string, count: number): number[] {
  const hex = sha256Hex(seed);
  const out: number[] = [];
  for (let i = 0; i < count; i++) {
    const pos = (i * 2) % hex.length;
    const byte = parseInt(hex.slice(pos, pos + 2), 16);
    // Smooth speech/music envelope shaping
    const edgeFade = Math.sin(((i + 0.5) / count) * Math.PI);
    const val = 0.14 + (byte / 255) * 0.86 * (0.45 + 0.55 * edgeFade);
    out.push(Number(Math.min(1, Math.max(0.08, val)).toFixed(3)));
  }
  return out;
}

/**
 * Generates crisp, matte-obsidian precision-instrument SVG preview thumbnails
 * for image/video/grid/storyboard nodes when running in browser or dry-run mode.
 */
export function buildMediaPreviewSvg(opts: {
  title: string;
  subtitle: string;
  accent: string;
  badge?: string;
  seed: string;
  aspect?: "16:9" | "9:16" | "1:1" | "4:3";
  gridCells?: number;
}): string {
  const hash = sha256Hex(opts.seed);
  const h1 = parseInt(hash.slice(0, 2), 16);
  const h2 = parseInt(hash.slice(2, 4), 16);
  const w = opts.aspect === "9:16" ? 180 : opts.aspect === "1:1" ? 240 : 320;
  const h = opts.aspect === "9:16" ? 320 : opts.aspect === "1:1" ? 240 : 180;
  const title = escapeXml(opts.title.slice(0, 28));
  const subtitle = escapeXml(opts.subtitle.slice(0, 38));
  const badge = opts.badge ? escapeXml(opts.badge.slice(0, 18)) : "";

  const cx1 = Math.round((h1 / 255) * w);
  const cy1 = Math.round((h2 / 255) * h);

  let gridMarkup = "";
  if (opts.gridCells && opts.gridCells >= 4) {
    const cols = opts.gridCells >= 9 ? 3 : 2;
    const rows = Math.ceil(opts.gridCells / cols);
    const cellW = (w - 24) / cols;
    const cellH = (h - 54) / rows;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const idx = r * cols + c;
        if (idx >= opts.gridCells) break;
        const gx = 12 + c * cellW;
        const gy = 34 + r * cellH;
        const shade = 18 + ((parseInt(hash.slice((idx * 2) % 60, (idx * 2) % 60 + 2), 16) % 24));
        gridMarkup += `<rect x="${gx.toFixed(1)}" y="${gy.toFixed(1)}" width="${(cellW - 4).toFixed(1)}" height="${(cellH - 4).toFixed(1)}" rx="3" fill="rgb(${shade},${shade + 4},${shade + 10})" stroke="#2A313D" stroke-width="1"/>`;
        gridMarkup += `<text x="${(gx + 6).toFixed(1)}" y="${(gy + 15).toFixed(1)}" fill="${opts.accent}" font-family="ui-monospace,monospace" font-size="9">0${idx + 1}</text>`;
      }
    }
  } else {
    gridMarkup = `
      <circle cx="${cx1}" cy="${cy1}" r="${Math.round(Math.min(w, h) * 0.42)}" fill="${opts.accent}" fill-opacity="0.16"/>
      <line x1="12" y1="${Math.round(h * 0.33)}" x2="${w - 12}" y2="${Math.round(h * 0.33)}" stroke="#262D38" stroke-width="0.75" stroke-dasharray="3 3"/>
      <line x1="12" y1="${Math.round(h * 0.66)}" x2="${w - 12}" y2="${Math.round(h * 0.66)}" stroke="#262D38" stroke-width="0.75" stroke-dasharray="3 3"/>
      <line x1="${Math.round(w * 0.33)}" y1="28" x2="${Math.round(w * 0.33)}" y2="${h - 32}" stroke="#262D38" stroke-width="0.75" stroke-dasharray="3 3"/>
      <line x1="${Math.round(w * 0.66)}" y1="28" x2="${Math.round(w * 0.66)}" y2="${h - 32}" stroke="#262D38" stroke-width="0.75" stroke-dasharray="3 3"/>
      <rect x="14" y="${h - 46}" width="${w - 28}" height="32" rx="4" fill="#0B0D10" fill-opacity="0.86" stroke="#252B36" stroke-width="1"/>
      <text x="22" y="${h - 31}" fill="#F1F5F9" font-family="ui-sans-serif,system-ui,sans-serif" font-size="11" font-weight="600">${title}</text>
      <text x="22" y="${h - 19}" fill="#94A3B8" font-family="ui-monospace,monospace" font-size="9">${subtitle}</text>
    `;
  }

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
  <rect width="${w}" height="${h}" fill="#0F1218"/>
  <rect x="1" y="1" width="${w - 2}" height="${h - 2}" rx="6" fill="none" stroke="#222833" stroke-width="1"/>
  <rect x="12" y="10" width="8" height="8" rx="2" fill="${opts.accent}"/>
  <text x="26" y="18" fill="#CBD5E1" font-family="ui-monospace,monospace" font-size="9.5" letter-spacing="0.4">${title}</text>
  ${badge ? `<rect x="${w - 86}" y="8" width="74" height="15" rx="3" fill="${opts.accent}" fill-opacity="0.18" stroke="${opts.accent}" stroke-width="0.75"/><text x="${w - 49}" y="18.5" text-anchor="middle" fill="${opts.accent}" font-family="ui-monospace,monospace" font-size="8.5" font-weight="600">${badge}</text>` : ""}
  ${gridMarkup}
</svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

export function makeArtifact(opts: {
  type: PortDataType;
  mimeType: string;
  data: unknown;
  text?: string;
  filePath?: string;
  byteSize?: number;
  preview: ArtifactPreview;
  metadata?: Record<string, unknown>;
}): ArtifactValue {
  const serialized =
    opts.text !== undefined
      ? opts.text
      : typeof opts.data === "string"
        ? opts.data
        : JSON.stringify(opts.data ?? null);
  const byteSize = opts.byteSize ?? new TextEncoder().encode(serialized).length;
  const hash = sha256Hex(`${opts.type}:${opts.mimeType}:${serialized}`).slice(0, 32);
  return {
    type: opts.type,
    mimeType: opts.mimeType,
    data: opts.data,
    text: opts.text,
    filePath: opts.filePath,
    byteSize,
    hash,
    preview: opts.preview,
    metadata: opts.metadata,
  };
}

/** RFC-4180 compliant CSV parser handling quoted fields, commas inside quotes, and CRLF. */
export function parseCsvRows(csvText: string): Array<Record<string, string>> {
  const text = csvText.replace(/^\uFEFF/, "").trim();
  if (!text) return [];

  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      row.push(field.trim());
      field = "";
    } else if (ch === "\n") {
      row.push(field.trim());
      if (row.some((cell) => cell.length > 0)) rows.push(row);
      row = [];
      field = "";
    } else if (ch !== "\r") {
      field += ch;
    }
  }
  row.push(field.trim());
  if (row.some((cell) => cell.length > 0)) rows.push(row);

  if (rows.length < 2) return [];
  const headers = rows[0]!.map((h, idx) => h || `col_${idx + 1}`);
  const records: Array<Record<string, string>> = [];
  for (let r = 1; r < rows.length; r++) {
    const cols = rows[r]!;
    const obj: Record<string, string> = {};
    for (let c = 0; c < headers.length; c++) {
      obj[headers[c]!] = cols[c] ?? "";
    }
    records.push(obj);
  }
  return records;
}

/** Resolves `{{path.to.value}}` placeholders against a context object. */
export function interpolateTemplate(
  template: string,
  variables: Record<string, unknown>
): string {
  return template.replace(/\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}/g, (_match, path: string) => {
    const parts = path.split(".");
    let curr: unknown = variables;
    for (const part of parts) {
      if (curr && typeof curr === "object" && part in (curr as Record<string, unknown>)) {
        curr = (curr as Record<string, unknown>)[part];
      } else {
        return "";
      }
    }
    if (curr === null || curr === undefined) return "";
    return typeof curr === "object" ? JSON.stringify(curr) : String(curr);
  });
}

export function extractArtifactText(artifact?: ArtifactValue): string {
  if (!artifact) return "";
  if (typeof artifact.text === "string" && artifact.text.length > 0) return artifact.text;
  if (typeof artifact.data === "string") return artifact.data;
  if (artifact.data && typeof artifact.data === "object") {
    const rec = artifact.data as Record<string, unknown>;
    if (typeof rec.prompt === "string") return rec.prompt;
    if (typeof rec.script === "string") return rec.script;
    if (typeof rec.text === "string") return rec.text;
    return JSON.stringify(artifact.data, null, 2);
  }
  return "";
}

export function extractMediaInfo(artifact?: ArtifactValue): {
  filePath?: string;
  durationSec: number;
  width: number;
  height: number;
  fps: number;
  lufs: number;
  title: string;
} {
  const data =
    artifact?.data && typeof artifact.data === "object"
      ? (artifact.data as Record<string, unknown>)
      : {};
  const width = typeof data.width === "number" ? data.width : 1920;
  const height = typeof data.height === "number" ? data.height : 1080;
  const durationSec =
    typeof data.durationSec === "number"
      ? data.durationSec
      : artifact?.preview?.durationSec ?? 12;
  const fps = typeof data.fps === "number" ? data.fps : artifact?.preview?.fps ?? 30;
  const lufs = typeof data.lufs === "number" ? data.lufs : artifact?.preview?.lufs ?? -16;
  const title =
    typeof data.title === "string"
      ? data.title
      : artifact?.preview?.summary ?? "media_clip";
  return {
    filePath: artifact?.filePath ?? (typeof data.filePath === "string" ? data.filePath : undefined),
    durationSec,
    width,
    height,
    fps,
    lufs,
    title,
  };
}
