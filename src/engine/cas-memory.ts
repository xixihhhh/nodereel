/**
 * Browser-safe Content-Addressed Storage (CAS) interface & in-memory implementation.
 * Tracks cache hits/misses, byte footprint, per-node breakdown, and cumulative USD saved.
 */

import type { ArtifactValue, CacheStats, CasArtifactEntry, FileHasher } from "../types/graph.js";

export interface PruneOptions {
  maxAgeDays?: number;
  maxBytes?: number;
  clearAll?: boolean;
}

export interface PruneResult {
  removedCount: number;
  freedBytes: number;
  remainingArtifacts: number;
  remainingBytes: number;
}

export type CacheValidator = (entry: CasArtifactEntry) => boolean | Promise<boolean>;

export interface CasStore {
  fingerprintFile?: FileHasher;
  get(hash: string): Promise<CasArtifactEntry | null>;
  set(entry: Omit<CasArtifactEntry, "hitCount" | "createdAt" | "lastAccessedAt">): Promise<CasArtifactEntry>;
  has(hash: string): Promise<boolean>;
  recordHit(hash: string, validate?: CacheValidator): Promise<CasArtifactEntry | null>;
  recordMiss(): Promise<void>;
  delete(hash: string): Promise<boolean>;
  list(): Promise<CasArtifactEntry[]>;
  stats(): Promise<CacheStats>;
  prune(options?: PruneOptions): Promise<PruneResult>;
  clear(): Promise<void>;
}

export interface MemoryCasSnapshot {
  entries: CasArtifactEntry[];
  totalHits: number;
  totalMisses: number;
  cumulativeCostSavedUsd: number;
}

export function estimateOutputsByteSize(outputs: Record<string, ArtifactValue>): number {
  let total = 0;
  for (const val of Object.values(outputs)) {
    total += val.verified && val.filePath
      ? val.byteSize
      : new TextEncoder().encode(JSON.stringify(val)).length;
  }
  return total;
}

export class MemoryCasStore implements CasStore {
  private entries = new Map<string, CasArtifactEntry>();
  private totalHits = 0;
  private totalMisses = 0;
  private cumulativeCostSavedUsd = 0;

  async get(hash: string): Promise<CasArtifactEntry | null> {
    const entry = this.entries.get(hash);
    return entry ? structuredClone(entry) : null;
  }

  async has(hash: string): Promise<boolean> {
    return this.entries.has(hash);
  }

  async set(
    input: Omit<CasArtifactEntry, "hitCount" | "createdAt" | "lastAccessedAt">
  ): Promise<CasArtifactEntry> {
    const now = new Date().toISOString();
    const existing = this.entries.get(input.hash);
    const entry: CasArtifactEntry = {
      ...input,
      costUsd: input.verified && input.executionMode === "real" ? input.costUsd : 0,
      outputs: structuredClone(input.outputs),
      hitCount: existing?.hitCount ?? 0,
      createdAt: existing?.createdAt ?? now,
      lastAccessedAt: now,
    };
    this.entries.set(entry.hash, entry);
    return structuredClone(entry);
  }

  async recordHit(hash: string, validate?: CacheValidator): Promise<CasArtifactEntry | null> {
    const entry = this.entries.get(hash);
    if (!entry || (validate && !(await validate(entry)))) return null;
    entry.hitCount += 1;
    entry.lastAccessedAt = new Date().toISOString();
    this.totalHits += 1;
    this.cumulativeCostSavedUsd = Number((this.cumulativeCostSavedUsd + entry.costUsd).toFixed(6));
    return structuredClone(entry);
  }

  async recordMiss(): Promise<void> {
    this.totalMisses += 1;
  }

  async delete(hash: string): Promise<boolean> {
    return this.entries.delete(hash);
  }

  async list(): Promise<CasArtifactEntry[]> {
    return [...this.entries.values()]
      .sort((a, b) => (a.lastAccessedAt < b.lastAccessedAt ? 1 : -1))
      .map((e) => structuredClone(e));
  }

  async stats(): Promise<CacheStats> {
    let totalBytes = 0;
    const byNodeType: CacheStats["byNodeType"] = {};

    for (const entry of this.entries.values()) {
      totalBytes += entry.byteSize;
      const bucket = byNodeType[entry.nodeType] ?? {
        artifacts: 0,
        hits: 0,
        bytes: 0,
        costSavedUsd: 0,
      };
      bucket.artifacts += 1;
      bucket.hits += entry.hitCount;
      bucket.bytes += entry.byteSize;
      bucket.costSavedUsd = Number((bucket.costSavedUsd + entry.hitCount * entry.costUsd).toFixed(6));
      byNodeType[entry.nodeType] = bucket;
    }

    const totalLookups = this.totalHits + this.totalMisses;
    return {
      totalArtifacts: this.entries.size,
      totalBytes,
      totalHits: this.totalHits,
      totalMisses: this.totalMisses,
      hitRate: totalLookups > 0 ? Number((this.totalHits / totalLookups).toFixed(4)) : 0,
      cumulativeCostSavedUsd: Number(this.cumulativeCostSavedUsd.toFixed(6)),
      byNodeType,
    };
  }

  async prune(options: PruneOptions = {}): Promise<PruneResult> {
    let removedCount = 0;
    let freedBytes = 0;

    if (options.clearAll) {
      for (const entry of this.entries.values()) {
        removedCount += 1;
        freedBytes += entry.byteSize;
      }
      this.entries.clear();
      return { removedCount, freedBytes, remainingArtifacts: 0, remainingBytes: 0 };
    }

    if (typeof options.maxAgeDays === "number" && options.maxAgeDays >= 0) {
      const cutoffMs = Date.now() - options.maxAgeDays * 86_400_000;
      for (const [hash, entry] of [...this.entries.entries()]) {
        if (Date.parse(entry.lastAccessedAt) < cutoffMs) {
          this.entries.delete(hash);
          removedCount += 1;
          freedBytes += entry.byteSize;
        }
      }
    }

    if (typeof options.maxBytes === "number" && options.maxBytes >= 0) {
      let currentBytes = [...this.entries.values()].reduce((acc, e) => acc + e.byteSize, 0);
      if (currentBytes > options.maxBytes) {
        const lru = [...this.entries.values()].sort((a, b) =>
          a.lastAccessedAt < b.lastAccessedAt ? -1 : 1
        );
        for (const entry of lru) {
          if (currentBytes <= options.maxBytes) break;
          this.entries.delete(entry.hash);
          currentBytes -= entry.byteSize;
          removedCount += 1;
          freedBytes += entry.byteSize;
        }
      }
    }

    const remainingBytes = [...this.entries.values()].reduce((acc, e) => acc + e.byteSize, 0);
    return {
      removedCount,
      freedBytes,
      remainingArtifacts: this.entries.size,
      remainingBytes,
    };
  }

  async clear(): Promise<void> {
    this.entries.clear();
    this.totalHits = 0;
    this.totalMisses = 0;
    this.cumulativeCostSavedUsd = 0;
  }

  exportSnapshot(): MemoryCasSnapshot {
    return {
      entries: [...this.entries.values()].map((e) => structuredClone(e)),
      totalHits: this.totalHits,
      totalMisses: this.totalMisses,
      cumulativeCostSavedUsd: this.cumulativeCostSavedUsd,
    };
  }

  importSnapshot(snapshot: MemoryCasSnapshot): void {
    this.entries.clear();
    for (const entry of snapshot.entries ?? []) {
      if (!entry.executionMode) continue;
      this.entries.set(entry.hash, {
        ...structuredClone(entry),
        costUsd: entry.executionMode === "real" && entry.verified ? entry.costUsd : 0,
      });
    }
    this.totalHits = snapshot.totalHits ?? 0;
    this.totalMisses = snapshot.totalMisses ?? 0;
    this.cumulativeCostSavedUsd = snapshot.entries?.every((e) => e.executionMode)
      ? snapshot.cumulativeCostSavedUsd ?? 0
      : 0;
  }
}
