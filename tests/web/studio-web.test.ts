import { existsSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  AI_SHORT_DRAMA_TEMPLATE,
  BrowserStudioEngine,
  ECOMMERCE_BATCH_ADS_TEMPLATE,
  NODE_REGISTRY,
  listNodeMetadata,
} from "../../src/browser-engine.js";
import { MESSAGES, t } from "../../web/src/i18n.js";
import { detectInAppWebView } from "../../web/src/runtime.js";
import {
  NODE_WIDTH,
  clampZoom,
  computeBezierPath,
  computeFitViewport,
  createHistoryStack,
  formatByteSize,
  getPortAnchor,
  pushHistory,
  redoHistory,
  screenToWorld,
  undoHistory,
  worldToScreen,
} from "../../web/src/utils/geometry.js";

const REPO_ROOT = resolve(import.meta.dirname, "../..");
const DOCS_DIR = join(REPO_ROOT, "docs");

describe("NodeReel Studio Canvas Geometry & Undo/Redo Stack", () => {
  it("clamps zoom within 0.25x..2.0x and round-trips screen/world coordinates", () => {
    expect(clampZoom(0.05)).toBe(0.25);
    expect(clampZoom(4.5)).toBe(2.0);
    expect(clampZoom(0.85)).toBe(0.85);

    const vp = { x: 120, y: -40, zoom: 0.75 };
    const world = screenToWorld(420, 260, vp);
    const back = worldToScreen(world.x, world.y, vp);
    expect(back.x).toBeCloseTo(420, 4);
    expect(back.y).toBeCloseTo(260, 4);
  });

  it("computes deterministic port anchors and valid cubic Bezier wire SVG paths", () => {
    const node = AI_SHORT_DRAMA_TEMPLATE.nodes[0]!;
    const def = NODE_REGISTRY.get(node.type);
    const outPt = getPortAnchor(node, def, "out", "text");
    expect(outPt.x).toBe(node.position.x + NODE_WIDTH);
    expect(outPt.y).toBeGreaterThan(node.position.y);

    const path = computeBezierPath(100, 200, 420, 310);
    expect(path.startsWith("M 100.0 200.0 C ")).toBe(true);
    expect(path.endsWith("420.0 310.0")).toBe(true);
  });

  it("fits workflow graphs inside desktop & mobile viewports cleanly", () => {
    const vpFit = computeFitViewport(AI_SHORT_DRAMA_TEMPLATE.nodes, 960, 700);
    expect(vpFit.zoom).toBeGreaterThanOrEqual(0.25);
    expect(vpFit.zoom).toBeLessThanOrEqual(1.0);

    const vpReadable = computeFitViewport(AI_SHORT_DRAMA_TEMPLATE.nodes, 960, 700, 38, 0.62);
    expect(vpReadable.zoom).toBeGreaterThanOrEqual(0.62);
    expect(formatByteSize(0)).toBe("0 B");
    expect(formatByteSize(1536)).toBe("1.5 KB");
    expect(formatByteSize(3 * 1024 * 1024)).toBe("3.0 MB");
  });

  it("supports bounded immutable undo/redo workflow history", () => {
    let stack = createHistoryStack({ name: "v1", count: 1 }, 5);
    stack = pushHistory(stack, { name: "v2", count: 2 });
    stack = pushHistory(stack, { name: "v3", count: 3 });
    expect(stack.present.name).toBe("v3");
    expect(stack.past.length).toBe(2);

    stack = undoHistory(stack);
    expect(stack.present.name).toBe("v2");
    expect(stack.future.length).toBe(1);

    stack = redoHistory(stack);
    expect(stack.present.name).toBe("v3");
    expect(stack.future.length).toBe(0);
  });
});

describe("NodeReel Offline BrowserStudioEngine Parity & CAS Cache", () => {
  it("proves 1st run MISS -> 2nd run 100% CAS CACHE HIT + no simulated savings + partial fromNodeId re-run", async () => {
    const engine = new BrowserStudioEngine();
    const run1 = await engine.runWorkflow(AI_SHORT_DRAMA_TEMPLATE, { dryRun: true });
    expect(run1.status).toBe("completed");
    expect(run1.cacheHits).toBe(0);
    expect(run1.cacheMisses).toBe(AI_SHORT_DRAMA_TEMPLATE.nodes.length);

    const run2 = await engine.runWorkflow(AI_SHORT_DRAMA_TEMPLATE, { dryRun: true });
    expect(run2.status).toBe("completed");
    expect(run2.cacheHits).toBe(AI_SHORT_DRAMA_TEMPLATE.nodes.length);
    expect(run2.cacheMisses).toBe(0);
    expect(run2.costSavedUsd).toBe(0);
    expect(run2.verified).toBe(false);

    // Partial re-run from `burn_captions` keeps upstream nodes cached
    const run3 = await engine.runWorkflow(AI_SHORT_DRAMA_TEMPLATE, {
      dryRun: true,
      fromNodeId: "burn_captions",
    });
    expect(run3.status).toBe("completed");
    expect(run3.cacheHits).toBeGreaterThanOrEqual(8);
    expect(run3.cacheMisses).toBeGreaterThanOrEqual(2);

    const stats = await engine.getCacheStats();
    expect(stats.totalArtifacts).toBeGreaterThanOrEqual(12);
    expect(stats.hitRate).toBeGreaterThan(0.5);
    expect(stats.cumulativeCostSavedUsd).toBe(0);
    expect(stats.totalBytes).toBeLessThan(1_000_000); // No virtual movie sizes in memory usage.

    await engine.clearCache();
    const cleared = await engine.getCacheStats();
    expect(cleared.totalArtifacts).toBe(0);
  });

  it("executes CSV × Variants Batch Matrix with CAS deduplication on repeated runs", async () => {
    const engine = new BrowserStudioEngine();
    const batch1 = await engine.runBatch(ECOMMERCE_BATCH_ADS_TEMPLATE, {
      csv: ECOMMERCE_BATCH_ADS_TEMPLATE.batchSampleCsv,
      variants: ECOMMERCE_BATCH_ADS_TEMPLATE.batchSampleVariants,
      dryRun: true,
    });
    expect(batch1.status).toBe("completed");
    expect(batch1.totalJobs).toBe(6);
    expect(batch1.completedJobs).toBe(6);
    expect(batch1.failedJobs).toBe(0);

    const batch2 = await engine.runBatch(ECOMMERCE_BATCH_ADS_TEMPLATE, {
      csv: ECOMMERCE_BATCH_ADS_TEMPLATE.batchSampleCsv,
      variants: ECOMMERCE_BATCH_ADS_TEMPLATE.batchSampleVariants,
      dryRun: true,
    });
    expect(batch2.status).toBe("completed");
    expect(batch2.cacheHits).toBeGreaterThanOrEqual(42);
    expect(batch2.costSavedUsd).toBe(0);
  });

  it("exposes all 46 typed nodes in the browser bundle", () => {
    expect(listNodeMetadata().length).toBeGreaterThanOrEqual(46);
  });
});

describe("Bilingual i18n, WebView Guard & Built PWA Integrity", () => {
  it("keeps 100% EN/ZH dictionary key parity", () => {
    const enKeys = Object.keys(MESSAGES.en).sort();
    const zhKeys = Object.keys(MESSAGES.zh).sort();
    expect(zhKeys).toEqual(enKeys);
    expect(t("en", "runWorkflow")).toBe("Run Workflow");
    expect(t("zh", "runWorkflow")).toBe("运行工作流");
  });

  it("detects WeChat, XiaoHongShu, and ?webview=1 preview query flag", () => {
    expect(detectInAppWebView("Mozilla/5.0 MicroMessenger/8.0.48", "")).toBe(true);
    expect(detectInAppWebView("Mozilla/5.0 XiaoHongShu/8.20", "")).toBe(true);
    expect(detectInAppWebView("Mozilla/5.0 Chrome/131.0", "?webview=1")).toBe(true);
    expect(detectInAppWebView("Mozilla/5.0 Chrome/131.0", "")).toBe(false);
  });

  it("builds valid offline PWA docs/ with manifest file_handlers, sw.js precache & SEO files", () => {
    for (const rel of [
      "index.html",
      "manifest.webmanifest",
      "sw.js",
      "favicon.svg",
      "404.html",
      "robots.txt",
      "sitemap.xml",
      "llms.txt",
      ".nojekyll",
      "app/index.js",
      "app/index.css",
      "api/health",
    ]) {
      const full = join(DOCS_DIR, rel);
      expect(existsSync(full), `Missing docs/${rel}`).toBe(true);
    }

    const manifest = JSON.parse(readFileSync(join(DOCS_DIR, "manifest.webmanifest"), "utf8")) as {
      name: string;
      file_handlers: Array<{ accept: Record<string, string[]> }>;
      icons: Array<{ src: string }>;
    };
    expect(manifest.name).toContain("NodeReel");
    expect(manifest.file_handlers.length).toBeGreaterThan(0);
    expect(JSON.stringify(manifest.file_handlers)).toContain(".nodereel.json");
    expect(JSON.stringify(manifest.file_handlers)).toContain(".nodereel.zip");

    const swText = readFileSync(join(DOCS_DIR, "sw.js"), "utf8");
    expect(swText).toContain("nodereel-pwa-v0.6.0-sw5-");
    expect(swText).toContain("cache: 'reload'");
    expect(swText).toContain("./app/index.js");
    expect(swText).toContain("./app/index.css");
    expect(swText).toContain("status: 503");
    expect(swText).toContain("if (url.pathname.includes('/api/')) return;");

    // Verify every precached asset referenced in CORE_ASSETS actually exists on disk
    const match = swText.match(/const CORE_ASSETS = (\[[\s\S]*?\]);/);
    expect(match).not.toBeNull();
    const precached = JSON.parse(match![1]!) as string[];
    for (const entry of precached) {
      if (entry === "./") continue;
      const diskPath = join(DOCS_DIR, entry.replace(/^\.\//, ""));
      expect(existsSync(diskPath), `Precached asset missing on disk: ${entry}`).toBe(true);
      expect(statSync(diskPath).size).toBeGreaterThan(0);
    }
  });
});
