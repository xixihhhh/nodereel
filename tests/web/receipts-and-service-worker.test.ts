import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { describe, expect, it, vi } from "vitest";
import { executeWorkflow, type WorkflowDocument } from "../../src/browser-engine.js";
import { runNotice } from "../../web/src/utils/run-notice.js";
import { MESSAGES } from "../../web/src/i18n.js";

const graph: WorkflowDocument = {
  id: "failure", name: "Failure", description: "", schemaVersion: "1.0", version: "1",
  nodes: [{ id: "inspect", type: "video.probe", params: {}, position: { x: 0, y: 0 } }], edges: [],
};

describe("Studio delivery and privacy reporting", () => {
  it("uses the error state for a failed run or failed node even after a cache hit", async () => {
    const run = await executeWorkflow(graph, { mode: "local", dryRun: false });
    for (const status of ["failed", "completed"] as const) {
      const notice = runNotice({ ...run, status, cacheHits: 1 }, "en");
      expect(notice.kind).toBe("error");
      expect(notice.text).toContain("inspect");
      expect(notice.text).toContain("Missing required input");
      expect(notice.text).not.toMatch(/Run completed|cache hit/i);
    }
    const validation = runNotice({ ...run, nodeRuns: [], error: "bad graph" }, "zh");
    expect(validation).toEqual({ kind: "error", text: "运行失败 · bad graph" });
    expect(runNotice(await executeWorkflow(graph, { dryRun: true }), "en").kind).toBe("info");
  });

  it("separates browser observations from server requests in both locales", () => {
    for (const locale of ["en", "zh"] as const) {
      expect(MESSAGES[locale].privacyTip).toMatch(/BYOK/);
      expect(MESSAGES[locale].privacyTitle).toMatch(/browser|浏览器/i);
      expect(MESSAGES[locale].modeOffline).not.toMatch(/0 B|VERIFIED/);
    }
  });
});

describe("PWA scope", () => {
  it("evicts only obsolete NodeReel caches and ignores sibling navigations, APIs and subresources", async () => {
    type TestEvent = { waitUntil?(p: Promise<unknown>): void; request?: Record<string, string>; respondWith?(p: Promise<Response>): void };
    const listeners: Record<string, (ev: TestEvent) => void> = {};
    const scope = "https://example.test/nodereel/";
    const remove = vi.fn(async () => true);
    const worker = readFileSync("docs/sw.js", "utf8");
    const current = worker.match(/const CACHE_NAME = '([^']+)'/)![1]!;
    expect(current).toMatch(/^nodereel-pwa-v0\.4\.0-sw2-[0-9a-f]{10}$/);
    const open = vi.fn(async () => ({ match: async (key: string) => new Response(key) }));
    const fetch = vi.fn(async () => { throw new Error("offline"); });
    runInNewContext(worker, {
      URL, Response, fetch,
      self: {
        registration: { scope }, location: new URL(scope), clients: { claim: vi.fn() },
        addEventListener: (type: string, handler: (ev: TestEvent) => void) => { listeners[type] = handler; },
      },
      caches: {
        open, delete: remove, keys: async () => ["another-pwa-v1", "nodereel-pwa-v0.1.0", "nodereel-pwa-v0.4.0", current, "nodereel-other"],
      },
    });
    let activated!: Promise<unknown>;
    listeners.activate!({ waitUntil(p) { activated = p; } });
    await activated;
    expect(remove).toHaveBeenCalledTimes(2);
    expect(remove).toHaveBeenCalledWith("nodereel-pwa-v0.1.0");
    expect(remove).toHaveBeenCalledWith("nodereel-pwa-v0.4.0");
    const respondWith = vi.fn();
    for (const url of ["https://example.test/other/", "https://example.test/nodereel-extra/", "https://example.test/other/app.js",
      "https://other.test/nodereel/", scope + "api/health", scope + "api/runs/1/stream"]) {
      listeners.fetch!({ request: { url, method: "GET", mode: url.endsWith("js") ? "cors" : "navigate" }, respondWith });
    }
    expect(respondWith).not.toHaveBeenCalled();
    expect(open).not.toHaveBeenCalled();
    for (const [route, expected] of [["index.html", "./index.html"], ["preflight-demo.html?lang=zh", "./preflight-demo.html"],
      ["?lang=en", "./index.html"]] as const) {
      listeners.fetch!({ request: { url: scope + route, method: "GET", mode: "navigate" }, respondWith, waitUntil: vi.fn() });
      const cached = await respondWith.mock.calls.at(-1)![0] as Response;
      expect(await cached.text()).toBe(expected);
    }
    expect(open).toHaveBeenCalledWith(current);
  });
});
