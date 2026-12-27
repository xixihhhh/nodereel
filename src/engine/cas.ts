/**
 * Disk-backed Content-Addressed Storage (CAS) under `.nodereel/cas/<sha256>`
 * synchronized with `SqliteWorkspaceStore`'s `cas_artifacts` table.
 */

import { existsSync, lstatSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import type { CacheStats, CasArtifactEntry } from "../types/graph.js";
import { fingerprintFile } from "./file-hash.js";
import { verifyStoredFiles } from "./hash.js";
import type { CacheValidator, CasStore, PruneOptions, PruneResult } from "./cas-memory.js";
import type { SqliteWorkspaceStore } from "../storage/sqlite-store.js";

export class DiskCasStore implements CasStore {
  public readonly casDir: string;
  readonly fingerprintFile = fingerprintFile;
  private missCounter = 0;

  constructor(
    workspaceDir: string,
    private readonly sqlite: SqliteWorkspaceStore
  ) {
    this.casDir = join(resolve(workspaceDir), "cas");
  }

  private entryFilePath(hash: string): string {
    const safeHash = hash.replace(/[^a-f0-9]/gi, "");
    return join(this.casDir, `${safeHash}.json`);
  }

  /** Only unlink files we created under cas/media. Never follow receipt paths to user media or deliveries. */
  private managedMedia(entry: CasArtifactEntry): string[] {
    const dir = join(this.casDir, "media");
    if (!/^[a-f0-9]{64}$/.test(entry.hash) || !/^(?:video|audio|image)\./.test(entry.nodeType) ||
        !existsSync(dir) || !lstatSync(dir).isDirectory()) return [];
    const name = entry.nodeType.replace(".", "_");
    const current = `${entry.hash}_${name}.`;
    const old = `${entry.hash.slice(0, 20)}_`;
    const paths = new Set<string>();
    for (const value of Object.values(entry.outputs)) {
      if (!value.filePath || dirname(resolve(value.filePath)) !== dir) continue;
      const file = basename(value.filePath);
      if ((file.startsWith(current) && /^(mp4|m4a|wav|mp3|png)$/.test(file.slice(current.length))) ||
          (file.startsWith(old) && /^(trim|reframe|speed|concat|audio|lufs|nosil|duck)\.(mp4|m4a|wav|mp3)$/.test(file.slice(old.length)))) {
        paths.add(join(dir, file));
        if (file.endsWith("_concat.mp4") && file.startsWith(old)) paths.add(join(dir, old + "concat.txt"));
      }
    }
    return [...paths];
  }

  private size(path: string): number {
    const st = lstatSync(path, { throwIfNoEntry: false });
    return st?.isFile() ? st.size : 0;
  }

  private removeEntries(all: CasArtifactEntry[], removed: Set<string>): PruneResult {
    const retained = all.filter((entry) => !removed.has(entry.hash));
    const protectedFiles = new Set<string>();
    for (const entry of all) {
      if (removed.has(entry.hash) && entry.nodeType !== "input.media") continue;
      for (const value of Object.values(entry.outputs)) {
        if (value.filePath) protectedFiles.add(resolve(value.filePath));
      }
    }
    let freedBytes = 0;
    for (const entry of all) {
      if (!removed.has(entry.hash)) continue;
      for (const path of [this.entryFilePath(entry.hash), ...this.managedMedia(entry)]) {
        if (protectedFiles.has(path)) continue;
        const size = this.size(path);
        if (size > 0) {
          rmSync(path);
          freedBytes += size;
        }
      }
    }
    if (removed.size === all.length) this.sqlite.clearCasArtifacts();
    else for (const hash of removed) this.sqlite.deleteCasArtifact(hash);
    return {
      removedCount: removed.size, freedBytes,
      remainingArtifacts: retained.length,
      remainingBytes: retained.reduce((sum, entry) => sum + entry.byteSize, 0),
    };
  }

  async get(hash: string): Promise<CasArtifactEntry | null> {
    const dbEntry = this.sqlite.getCasArtifact(hash);
    if (!dbEntry) return null;
    // SQLite is authoritative. A stale or partially written mirror cannot replace its receipt.
    if (dbEntry.executionMode === "real" &&
        (!dbEntry.verified || !await verifyStoredFiles(Object.values(dbEntry.outputs), fingerprintFile))) {
      return null;
    }
    return dbEntry;
  }

  async has(hash: string): Promise<boolean> {
    return (await this.get(hash)) !== null;
  }

  async set(
    input: Omit<CasArtifactEntry, "hitCount" | "createdAt" | "lastAccessedAt">
  ): Promise<CasArtifactEntry> {
    mkdirSync(this.casDir, { recursive: true });
    const now = new Date().toISOString();
    const existing = this.sqlite.getCasArtifact(input.hash);
    const casJsonPath = this.entryFilePath(input.hash);
    const entry: CasArtifactEntry = {
      ...input,
      costUsd: input.verified && input.executionMode === "real" ? input.costUsd : 0,
      filePath: input.filePath ?? casJsonPath,
      hitCount: existing?.hitCount ?? 0,
      createdAt: existing?.createdAt ?? now,
      lastAccessedAt: now,
    };
    const serialized = JSON.stringify(entry, null, 2);
    writeFileSync(casJsonPath, serialized, "utf8");
    const actualBytes = this.managedMedia(entry).reduce((total, path) => total + this.size(path),
      Buffer.byteLength(serialized, "utf8"));
    const stored: CasArtifactEntry = { ...entry, byteSize: actualBytes };
    this.sqlite.upsertCasArtifact(stored);
    return stored;
  }

  async recordHit(hash: string, validate?: CacheValidator): Promise<CasArtifactEntry | null> {
    const entry = await this.get(hash);
    if (!entry || (validate && !(await validate(entry)))) return null;
    const updated = this.sqlite.incrementCasHit(hash);
    return updated ?? { ...entry, hitCount: entry.hitCount + 1, lastAccessedAt: new Date().toISOString() };
  }

  async recordMiss(): Promise<void> {
    this.missCounter += 1;
  }

  async delete(hash: string): Promise<boolean> {
    const all = this.sqlite.listCasArtifacts();
    if (!all.some((entry) => entry.hash === hash)) return false;
    this.removeEntries(all, new Set([hash]));
    return true;
  }

  async list(): Promise<CasArtifactEntry[]> {
    return this.sqlite.listCasArtifacts();
  }

  async stats(): Promise<CacheStats> {
    return this.sqlite.getCacheAnalytics(0);
  }

  async prune(options: PruneOptions = {}): Promise<PruneResult> {
    const all = this.sqlite.listCasArtifacts();
    const removed = new Set<string>();
    const cutoff = typeof options.maxAgeDays === "number" && options.maxAgeDays >= 0
      ? Date.now() - options.maxAgeDays * 86_400_000 : -Infinity;
    let remainingBytes = 0;
    for (const entry of all) {
      if (options.clearAll || Date.parse(entry.lastAccessedAt) < cutoff) removed.add(entry.hash);
      else remainingBytes += entry.byteSize;
    }
    if (typeof options.maxBytes === "number" && options.maxBytes >= 0) {
      for (const entry of [...all].sort((a, b) => a.lastAccessedAt.localeCompare(b.lastAccessedAt))) {
        if (remainingBytes <= options.maxBytes) break;
        if (removed.has(entry.hash)) continue;
        removed.add(entry.hash);
        remainingBytes -= entry.byteSize;
      }
    }
    return this.removeEntries(all, removed);
  }

  async clear(): Promise<void> {
    await this.prune({ clearAll: true });
    this.missCounter = 0;
  }

  getLocalMissCount(): number {
    return this.missCounter;
  }
}
