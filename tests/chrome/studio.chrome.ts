import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createHash } from "node:crypto";
import { chromium, type Page } from "playwright-core";
import { expect, it } from "vitest";
import { createStudioServer, LOCAL_DELIVERY_TEMPLATE, type RunRecord } from "../../src/index.js";

const port = Number(process.env.NODEREEL_TEST_PORT ?? 4323);
const evidence = process.env.NODEREEL_CHROME_EVIDENCE;
const screenshot = async (page: Page, name: string) => {
  if (evidence) await page.screenshot({ path: join(evidence, name + ".png") });
};

async function run(page: Page) {
  const response = page.waitForResponse(r => r.request().method() === "POST" && r.url().endsWith("/api/runs"));
  await page.getByTestId("run-workflow-btn").click();
  const { runId } = await (await response).json() as { runId: string };
  await page.waitForFunction(() => {
    const btn = document.querySelector<HTMLButtonElement>('[data-testid="run-workflow-btn"]');
    return btn && !btn.disabled && !!document.querySelector('[data-testid="latest-run-summary"]');
  }, undefined, { timeout: 90000 });
  const info = await page.request.get(new URL("/api/runs/" + runId, page.url()).href);
  const { run } = await info.json() as { run: RunRecord };
  expect(run.status, run.error).toBe("completed");
  expect(run.dryRun).toBe(false);
  expect(run.verified).toBe(true);
  return run;
}

it("runs four real local deliveries, downloads the ZIPs and compares any two historical runs in installed Chrome", async () => {
  const dir = mkdtempSync(join(tmpdir(), "nr-studio-chrome-"));
  const studio = await createStudioServer({ host: "127.0.0.1", port, workspaceDir: dir, staticDir: resolve("docs") });
  const errors: string[] = [];
  let browser;
  try {
    const old = await studio.workspace.runWorkflow(LOCAL_DELIVERY_TEMPLATE, { dryRun: true });
    // Make the first run older than the 30 hydrated entries in the sidebar.
    for (let i = 0; i < 30; i++) await studio.workspace.runWorkflow(LOCAL_DELIVERY_TEMPLATE, { dryRun: true });
    browser = await chromium.launch({
      channel: "chrome", headless: true,
      args: ["--use-mock-keychain", "--disable-background-networking", "--disable-sync", "--no-first-run",
        ...(process.platform === "darwin" ? ["--disable-gpu"] : [])],
    });
    const page = await browser.newPage({ viewport: { width: 1512, height: 960 }, locale: "en-US" });
    page.on("pageerror", e => errors.push(e.message));
    page.on("console", message => { if (message.type() === "error") errors.push(message.text()); });
    page.setDefaultTimeout(12000);
    await page.goto(studio.url);
    await page.getByTestId("choose-video").waitFor({ state: "attached" });
    const template = page.getByTestId("template-select");
    const select = async (id: string) => {
      await template.selectOption(id);
      await page.getByTestId("tab-inspect").waitFor();
      expect(await page.getByTestId("demo-steps").count()).toBe(0);
    };
    const deliveries = [
      ["local-delivery", "delivery.zip", 5],
      ["podcast-chapter-cut", "podcast-chapter.zip", 12],
      ["social-multi-aspect-pack", "social-pack.zip", 11],
      ["comfyui-workflow-bridge", "comfyui-workflow.zip", 3],
    ] as const;
    const runs: RunRecord[] = [];
    for (const [id, name, count] of deliveries) {
      await select(id);
      if (id === "comfyui-workflow-bridge") {
        await page.locator('[data-node-id="bridge"] .nr-node-header').click();
        await page.getByTestId("comfy-import").setInputFiles({
          name: "api.json", mimeType: "application/json",
          buffer: Buffer.from(JSON.stringify(studio.workspace.getTemplate(id)!.nodes[2]!.params.workflow)),
        });
      }
      const job = await run(page);
      expect(job.workflowId).toBe(id);
      expect(job.nodeRuns).toHaveLength(count);
      expect(job.nodeRuns.every(n => n.verified && !n.costUsd)).toBe(true);
      runs.push(job);
      const download = page.waitForEvent("download");
      await page.getByRole("link", { name, exact: true }).click();
      const dest = join(dir, name);
      await (await download).saveAs(dest);
      const bytes = readFileSync(dest);
      const digest = createHash("sha256").update(bytes).digest("hex");
      const archive = job.nodeRuns.flatMap(n => Object.values(n.outputs ?? {})).find(a => a.mimeType === "application/zip");
      expect(bytes.toString("ascii", 0, 2)).toBe("PK");
      expect(digest).toBe(archive?.fileSha256);
      if (id === "comfyui-workflow-bridge") await page.getByTestId("comfy-preflight").waitFor();
      console.log({ id, name, hits: job.cacheHits, misses: job.cacheMisses, size: bytes.length, digest });
      await screenshot(page, id);
    }

    await select("local-delivery");
    await page.locator('[data-node-id="trim"] .nr-node-header').click();
    const value = page.getByLabel("End (s)", { exact: true });
    await value.fill("0.6");
    await value.blur();
    const changed = await run(page);
    expect(changed.cacheHits).toBe(2);
    await page.reload();
    await page.getByTestId("tab-runs").click();
    await page.getByTestId("compare-runs").click();
    const dialog = page.getByTestId("run-diff");
    await dialog.waitFor();
    const left = page.getByTestId("diff-select-0"), right = page.getByTestId("diff-select-1");
    await left.selectOption(runs[0]!.id);
    await right.selectOption(changed.id);
    await dialog.getByText("trim.endSec", { exact: true }).waitFor();
    expect(await dialog.getByTestId("diff-param").innerText()).toContain("0.6");
    expect(await dialog.getByTestId("diff-node-src").innerText()).toContain("CAS hit");
    expect(await dialog.getByTestId("diff-node-trim").innerText()).toContain("Computed");
    expect(await dialog.getByTestId("diff-node-save").innerText()).toContain("master.mp4");
    expect(await dialog.getByTestId("diff-node-zip").innerText()).toContain("Output changed");
    expect(await dialog.locator(".nr-diff-total").innerText()).toContain(`${changed.durationMs - runs[0]!.durationMs} ms`);
    await screenshot(page, "run-diff");
    await dialog.getByRole("button", { name: "Swap" }).click();
    expect(await left.inputValue()).toBe(changed.id);
    await left.selectOption(old.id);
    await dialog.getByText("Unverified", { exact: false }).first().waitFor();
    await left.selectOption(runs[1]!.id);
    await right.selectOption(runs[2]!.id);
    await dialog.getByTestId("diff-node-squareMark").waitFor();
    await dialog.getByTestId("diff-node-level").waitFor();
    await page.setViewportSize({ width: 390, height: 844 });
    await dialog.waitFor({ state: "visible" });
    expect((await dialog.boundingBox())!.width).toBeGreaterThan(320);
    expect(await dialog.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    await screenshot(page, "run-diff-mobile");
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "hidden" });
    await page.getByTestId("mobile-nav").getByRole("button").last().click();
    await page.getByTestId("compare-runs").click();
    await dialog.waitFor({ state: "visible" });
    await dialog.getByRole("button", { name: "Close" }).click();
    await page.setViewportSize({ width: 1366, height: 820 });
    await page.getByTestId("locale-toggle").click();
    await page.getByTestId("compare-runs").click();
    await dialog.getByText("对比两次运行", { exact: true }).waitFor();
    await dialog.getByRole("button", { name: "关闭" }).click();
    await page.evaluate(async () => { await navigator.serviceWorker.ready; });
    await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller));
    await page.context().setOffline(true);
    await page.goto(new URL("/preflight-demo.html?lang=en", page.url()).href);
    for (const [id, name] of deliveries) {
      await page.locator(`[data-template="${id}"]`).click();
      expect(await page.locator("#zip").innerText()).toBe(name);
    }
    await page.locator("#remove-model").click();
    await page.locator("#remove-node").click();
    expect(JSON.parse(await page.locator("#report").textContent() ?? "")).toMatchObject({
      missingModels: ["Studio2x.pth"], missingNodes: ["DemoFrameUpscale"], ready: false,
    });
    expect(await page.locator("#queued").innerText()).toBe("0 jobs queued");
    expect(await page.locator("#dag g.hit").count()).toBe(12);
    await page.locator("#change").click();
    expect(await page.locator("#dag g.hit").count()).toBe(2);
    expect(await page.locator("#dag g.miss").count()).toBe(10);
    await page.locator("#language").click();
    expect(await page.locator("#decision").innerText()).toBe("已拦截提交");
    await page.goto(studio.url);
    await page.getByTestId("template-select").waitFor();
    expect(errors).toEqual([]);
  } finally {
    if (evidence && browser?.contexts()[0]?.pages()[0]) await screenshot(browser.contexts()[0]!.pages()[0]!, "last-state").catch(() => {});
    await browser?.close();
    await studio.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
