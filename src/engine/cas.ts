/**
 * Disk-backed Content-Addressed Storage (CAS) under `.nodereel/cas/<sha256>`
 * synchronized with `SqliteWorkspaceStore`'s `cas_artifacts` table.
 */

import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type { CacheStats, CasArtifactEntry } from "../types/graph.js";
import type { CasStore, PruneOptions, PruneResult } from "./cas-memory.js";
import type { SqliteWorkspaceStore } from "../storage/sqlite-store.js";

export class DiskCasStore implements CasStore {
  public readonly casDir: string;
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

  async get(hash: string): Promise<CasArtifactEntry | null> {
    const dbEntry = this.sqlite.getCasArtifact(hash);
    const casPath = this.entryFilePath(hash);
    if (existsSync(casPath)) {
      try {
        const parsed = JSON.parse(readFileSync(casPath, "utf8")) as CasArtifactEntry;
        return dbEntry
          ? { ...parsed, hitCount: dbEntry.hitCount, lastAccessedAt: dbEntry.lastAccessedAt }
          : parsed;
      } catch {
        // Fallback to SQLite row if file was partially written
      }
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
      filePath: input.filePath ?? casJsonPath,
      hitCount: existing?.hitCount ?? 0,
      createdAt: existing?.createdAt ?? now,
      lastAccessedAt: now,
    };
    const serialized = JSON.stringify(entry, null, 2);
    writeFileSync(casJsonPath, serialized, "utf8");
    const actualBytes = Math.max(entry.byteSize, Buffer.byteLength(serialized, "utf8"));
    const stored: CasArtifactEntry = { ...entry, byteSize: actualBytes };
    this.sqlite.upsertCasArtifact(stored);
    return stored;
  }

  async recordHit(hash: string): Promise<CasArtifactEntry | null> {
    const entry = await this.get(hash);
    if (!entry) return null;
    const updated = this.sqlite.incrementCasHit(hash);
    return updated ?? { ...entry, hitCount: entry.hitCount + 1, lastAccessedAt: new Date().toISOString() };
  }

  async recordMiss(): Promise<void> {
    this.missCounter += 1;
  }

  async delete(hash: string): Promise<boolean> {
    const casPath = this.entryFilePath(hash);
    if (existsSync(casPath)) {
      rmSync(casPath, { force: true });
    }
    return this.sqlite.deleteCasArtifact(hash);
  }

  async list(): Promise<CasArtifactEntry[]> {
    return this.sqlite.listCasArtifacts();
  }

  async stats(): Promise<CacheStats> {
    return this.sqlite.getCacheAnalytics(0);
  }

  async prune(options: PruneOptions = {}): Promise<PruneResult> {
    const all = this.sqlite.listCasArtifacts();
    let removedCount = 0;
    let freedBytes = 0;

    if (options.clearAll) {
      for (const item of all) {
        const casPath = this.entryFilePath(item.hash);
        if (existsSync(casPath)) rmSync(casPath, { force: true });
        removedCount += 1;
        freedBytes += item.byteSize;
      }
      this.sqlite.clearCasArtifacts();
      return { removedCount, freedBytes, remainingArtifacts: 0, remainingBytes: 0 };
    }

    const remaining: CasArtifactEntry[] = [];
    if (typeof options.maxAgeDays === "number" && options.maxAgeDays >= 0) {
      const cutoff = Date.now() - options.maxAgeDays * 86_400_000;
      for (const item of all) {
        if (Date.parse(item.lastAccessedAt) < cutoff) {
          await this.delete(item.hash);
          removedCount += 1;
          freedBytes += item.byteSize;
        } else {
          remaining.push(item);
        }
      }
    } else {
      remaining.push(...all);
    }

    if (typeof options.maxBytes === "number" && options.maxBytes >= 0) {
      let total = remaining.reduce((sum, a) => sum + a.byteSize, 0);
      const lru = [...remaining].sort((a, b) => (a.lastAccessedAt < b.lastAccessedAt ? -1 : 1));
      for (const item of lru) {
        if (total <= options.maxBytes) break;
        await this.delete(item.hash);
        total -= item.byteSize;
        removedCount += 1;
        freedBytes += item.byteSize;
      }
    }

    const left = this.sqlite.listCasArtifacts();
    return {
      removedCount,
      freedBytes,
      remainingArtifacts: left.length,
      remainingBytes: left.reduce((sum, a) => sum + a.byteSize, 0),
    };
  }

  async clear(): Promise<void> {
    await this.prune({ clearAll: true });
    this.missCounter = 0;
  }

  getLocalMissCount(): number {
    return this.missCounter;
  }
}
