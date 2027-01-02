import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createHash } from "node:crypto";
import { chromium, type Page } from "playwright-core";
import { expect, it } from "vitest";
import { createStudioServer, LOCAL_DELIVERY_TEMPLATE, verifyProvenanceBundle, verifyWorkflowPack, type RunRecord } from "../../src/index.js";

const port = Number(process.env.NODEREEL_TEST_PORT ?? 4395);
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

    // Wave-8 & Wave-9 E2E: verify 2027-01-02 model catalog presets (seedance-2.6, magi-2.5, happywan, ltx-2.5 fast/pro, muse-video-2, magi-2, ltx-2),
    // free-form custom model ID, retired Sora-2 warning + one-click migration, ComfyUI LTX-2.5 / LTX-2 / Wan 2.6+ presets,
    // Provenance & Compliance drawer (1440/390 EN/ZH, verify, JSON & .nodereel.zip with provenance export, tamper rejection),
    // and parameter sweep across frontline video models.
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.getByTestId("locale-toggle").click(); // back to EN
    await select("comfyui-workflow-bridge");
    await page.locator('[data-node-id="bridge"] .nr-node-header').click();
    const comfyPresetSelect = page.getByTestId("param-select-bridge-preset");
    await comfyPresetSelect.waitFor();
    await comfyPresetSelect.selectOption("ltx-2.5-multi-shot-av");
    await page.getByTestId("comfy-preset-meta").waitFor();
    expect(await page.getByTestId("comfy-preset-meta").innerText()).toContain("2560×1440");
    expect(await page.getByTestId("comfy-preset-meta").innerText()).toContain("24fps");
    expect(await page.getByTestId("comfy-preset-meta").innerText()).toContain("open-weights-community");
    await comfyPresetSelect.selectOption("ltx-2-4k-50fps-av");
    expect(await page.getByTestId("comfy-preset-meta").innerText()).toContain("3840×2160");
    expect(await page.getByTestId("comfy-preset-meta").innerText()).toContain("50fps");
    await comfyPresetSelect.selectOption("wan-2.6-local");
    expect(await page.getByTestId("comfy-preset-meta").innerText()).toContain("1280×720");

    await template.selectOption("ai-short-drama");
    await page.locator('[data-node-id="shot_video"] .nr-node-header').click();
    const videoPresetSelect = page.getByTestId("param-preset-shot_video-model");
    await videoPresetSelect.waitFor();
    const videoOptionValues = await videoPresetSelect.locator("option").evaluateAll((opts) =>
      opts.map((opt) => (opt as HTMLOptionElement).value)
    );
    expect(videoOptionValues).toContain("seedance-2.6");
    expect(videoOptionValues).toContain("sand-ai/magi-2.5/text-to-video");
    expect(videoOptionValues).toContain("alibaba/happywan");
    expect(videoOptionValues).toContain("fal-ai/ltx-2.5/text-to-video/fast");
    expect(videoOptionValues).toContain("fal-ai/ltx-2.5/text-to-video/pro");
    expect(videoOptionValues).toContain("meta/muse-video-2");
    expect(videoOptionValues).toContain("sand-ai/magi-2/text-to-video");
    expect(videoOptionValues).toContain("fal-ai/ltx-2/text-to-video/fast");

    const videoModelInput = page.getByTestId("param-input-shot_video-model");
    expect(await videoModelInput.inputValue()).toBe("seedance-2.6");
    // Select LTX-2.5 Fast and verify open-weights-community license pill + Provenance Drawer AMBER + verify + downloads
    await videoPresetSelect.selectOption("fal-ai/ltx-2.5/text-to-video/fast");
    expect(await page.getByTestId("model-license-tier").innerText()).toBe("open-weights-community");

    await page.getByTestId("provenance-drawer-btn").click();
    const provDrawer = page.getByTestId("provenance-drawer");
    await provDrawer.waitFor();
    expect(await page.getByTestId("provenance-compliance-badge").innerText()).toContain("AMBER");
    expect(await page.getByTestId("provenance-license-tiers").innerText()).toContain("open-weights-community");
    expect(await page.getByTestId("prov-disclosure-douyin").innerText()).toBe("REQUIRED");
    expect(await page.getByTestId("prov-disclosure-tiktok").innerText()).toBe("REQUIRED");
    expect(await page.getByTestId("prov-disclosure-youtube").innerText()).toBe("REQUIRED");
    await page.getByTestId("provenance-verify-btn").click();
    await page.getByTestId("provenance-verify-result").waitFor();
    expect(await page.getByTestId("provenance-verify-status").innerText()).toContain("Integrity Verified");
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);

    // Export provenance.json and verify cryptographically
    const provJsonDl = page.waitForEvent("download");
    await page.getByTestId("provenance-export-json-btn").click();
    const provJsonPath = join(dir, "ai-short-drama.provenance.json");
    await (await provJsonDl).saveAs(provJsonPath);
    const provObj = JSON.parse(readFileSync(provJsonPath, "utf8"));
    expect(provObj.schema).toBe("nodereel.provenance.v1");
    expect(verifyProvenanceBundle(provObj).valid).toBe(true);

    // Verify tamper interception directly via drawer file verification input
    const tamperedProv = structuredClone(provObj);
    tamperedProv.compliance.status = "green";
    await page.getByTestId("provenance-verify-file-input").setInputFiles({
      name: "tampered.provenance.json",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify(tamperedProv)),
    });
    await page.getByTestId("provenance-verify-status").getByText("Tampering", { exact: false }).waitFor();
    await screenshot(page, "wave9-provenance-tamper-1440-en");

    // Export .nodereel.zip with embedded provenance.json and verify cryptographically
    const provPackDl = page.waitForEvent("download");
    await page.getByTestId("provenance-export-pack-btn").click();
    const provPackPath = join(dir, "ai-short-drama-prov.nodereel.zip");
    await (await provPackDl).saveAs(provPackPath);
    const provPackCheck = verifyWorkflowPack(new Uint8Array(readFileSync(provPackPath)));
    expect(provPackCheck.valid, provPackCheck.errors.join("; ")).toBe(true);
    expect(provPackCheck.provenance?.schema).toBe("nodereel.provenance.v1");
    expect(provPackCheck.provenanceVerification?.valid).toBe(true);

    // Bilingual 1440 ZH + 390 ZH/EN zero-overflow check on Provenance Drawer
    await page.getByTestId("provenance-close-btn").click();
    await provDrawer.waitFor({ state: "hidden" });
    await page.getByTestId("locale-toggle").click(); // ZH 1440
    await page.getByTestId("provenance-drawer-btn").click();
    await provDrawer.waitFor();
    expect(await page.getByTestId("provenance-compliance-badge").innerText()).toContain("黄灯");
    await page.getByTestId("provenance-verify-btn").click();
    await page.getByTestId("provenance-verify-status").getByText("验真通过", { exact: false }).waitFor();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
    await screenshot(page, "wave9-provenance-1440-zh");
    await page.setViewportSize({ width: 390, height: 844 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
    await screenshot(page, "wave9-provenance-390-zh");
    await page.getByTestId("provenance-close-btn").click();
    await provDrawer.waitFor({ state: "hidden" });
    await page.getByTestId("locale-toggle").click(); // EN 390
    await page.getByTestId("mobile-nav").getByRole("button").last().click(); // Runs tab on 390 mobile
    await page.getByTestId("open-provenance-runs-btn").click();
    await provDrawer.waitFor();
    expect(await page.getByTestId("provenance-compliance-badge").innerText()).toContain("AMBER");
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
    await screenshot(page, "wave9-provenance-390-en");
    await page.getByTestId("provenance-close-btn").click();
    await provDrawer.waitFor({ state: "hidden" });
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.getByTestId("tab-inspect").click();

    // Free-form custom Model ID input
    await videoModelInput.fill("custom-studio/my-model-v9");
    expect(await videoPresetSelect.inputValue()).toBe("__custom__");
    expect(await page.getByTestId("model-license-tier").innerText()).toBe("unknown");
    // Retired Sora-2 warning + 1440/390 EN/ZH overflow check + one-click migration back to seedance-2.6
    await videoModelInput.fill("sora-2");
    const depWarn = page.getByTestId("model-deprecation-warning");
    await depWarn.waitFor();
    expect(await depWarn.innerText()).toContain("2026-09-24");
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByTestId("mobile-nav").getByRole("button").nth(2).click(); // Inspector tab on mobile
    await depWarn.waitFor({ state: "visible" });
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
    await page.getByTestId("locale-toggle").click(); // ZH at 390
    expect(await depWarn.innerText()).toContain("2026-09-24");
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
    await screenshot(page, "wave8-sora-guard-390-zh");
    await page.getByTestId("locale-toggle").click(); // EN at 390
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.getByTestId("migrate-model-seedance-2-6").click();
    expect(await videoModelInput.inputValue()).toBe("seedance-2.6");
    expect(await depWarn.count()).toBe(0);

    // Run 4x2 parameter sweep with seedance-2.6, sand-ai/magi-2.5/text-to-video, alibaba/happywan & meta/muse-video-2 on ai-short-drama
    await page.getByTestId("tab-batch").click();
    await page.getByTestId("batch-mode-sweep").waitFor();
    expect(await page.getByTestId("sweep-axis-key-0").inputValue()).toBe("shot_video.model");
    expect(await page.getByTestId("sweep-axis-values-0").inputValue()).toContain("seedance-2.6");
    expect(await page.getByTestId("sweep-axis-values-0").inputValue()).toContain("meta/muse-video-2");
    await page.getByTestId("sweep-axis-values-0").fill("seedance-2.6, sand-ai/magi-2.5/text-to-video, alibaba/happywan, meta/muse-video-2");
    await page.getByTestId("sweep-axis-values-0").blur();
    expect(await page.getByTestId("sweep-combo-count").innerText()).toBe("4×2 = 8");
    await page.getByTestId("run-sweep-btn").click();
    await page.getByTestId("sweep-results-card").waitFor({ timeout: 90000 });
    expect(await page.getByTestId("sweep-completed-count").innerText()).toBe("8/8");
    expect(await page.getByTestId("sweep-reuse-script_gen").innerText()).toContain("1 run · 7 HIT");
    await screenshot(page, "wave8b-happywan-sweep-1440-en");

    // Wave-7 E2E: 1440x900 & 390x844 bilingual verification of 2x2 Parameter Sweep,
    // Flamegraph zoom/hover/CAS-hit highlight/SVG export, and .nodereel.zip pack download.
    await select("local-delivery");
    await page.getByTestId("tab-runs").click();
    await page.getByTestId("clear-cache-btn").click();
    await page.getByTestId("tab-batch").click();
    await page.getByTestId("batch-mode-sweep").waitFor();
    expect(await page.getByTestId("sweep-combo-count").innerText()).toBe("2×2 = 4");
    await page.getByTestId("run-sweep-btn").click();
    await page.getByTestId("sweep-results-card").waitFor({ timeout: 90000 });
    expect(await page.getByTestId("sweep-completed-count").innerText()).toBe("4/4");
    expect(await page.getByTestId("sweep-reuse-src").innerText()).toContain("1 run · 3 HIT");
    expect(await page.getByTestId("sweep-reuse-probe").innerText()).toContain("1 run · 3 HIT");
    const hitRateText = await page.getByTestId("sweep-hit-rate").innerText();
    expect(Number.parseInt(hitRateText, 10)).toBeGreaterThanOrEqual(40);

    // Interactive Flamegraph verification: CAS hit highlights, zoom, hover detail & SVG download
    const fgPanel = page.getByTestId("sweep-fg-panel");
    await fgPanel.waitFor();
    const casSpans = fgPanel.locator('[data-cache-hit="true"]');
    expect(await casSpans.count()).toBeGreaterThanOrEqual(8);
    expect(await fgPanel.locator('[data-critical="true"]').count()).toBeGreaterThanOrEqual(1);
    await page.getByTestId("sweep-fg-zoom-in").click();
    expect(await page.getByTestId("sweep-fg-zoom-val").innerText()).toBe("1.5×");
    await casSpans.first().hover();
    expect(await page.getByTestId("sweep-fg-hover-detail").innerText()).toContain("CAS HIT");
    const svgDownloadPromise = page.waitForEvent("download");
    await page.getByTestId("sweep-fg-export-svg").click();
    const svgPath = join(dir, "studio-sweep.svg");
    await (await svgDownloadPromise).saveAs(svgPath);
    expect(readFileSync(svgPath, "utf8")).toContain("<svg ");

    await fgPanel.scrollIntoViewIfNeeded();
    await screenshot(page, "flamegraph-view-1440-en");
    await page.getByTestId("sweep-fg-expand-btn").click();
    await page.getByTestId("sweep-fg-modal-canvas").waitFor();
    await screenshot(page, "flamegraph-modal-1440-en");
    await page.keyboard.press("Escape");

    // Download & cryptographically verify .nodereel.zip workflow pack
    const packDownloadPromise = page.waitForEvent("download");
    await page.getByTestId("sweep-export-pack-btn").click();
    const packDest = join(dir, "local-delivery.nodereel.zip");
    await (await packDownloadPromise).saveAs(packDest);
    const packBytes = new Uint8Array(readFileSync(packDest));
    expect(Buffer.from(packBytes.slice(0, 2)).toString("ascii")).toBe("PK");
    const packCheck = verifyWorkflowPack(packBytes);
    expect(packCheck.valid, packCheck.errors.join("; ")).toBe(true);
    expect(packCheck.workflow?.id).toBe("local-delivery");
    expect(packCheck.sweep?.axes).toHaveLength(2);
    await screenshot(page, "sweep-flamegraph-1440-en");

    // Verify 0 horizontal overflow at 1440x900 (EN & ZH) and 390x844 (ZH & EN)
    const assertNoOverflow = async () => {
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(overflow).toBeLessThanOrEqual(1);
    };
    await assertNoOverflow();
    await page.getByTestId("locale-toggle").click(); // ZH at 1440
    await page.getByText("多维参数扫描矩阵", { exact: true }).waitFor();
    await page.getByText("执行火焰图分析", { exact: true }).waitFor();
    await assertNoOverflow();
    await screenshot(page, "sweep-flamegraph-1440-zh");

    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByTestId("mobile-nav").getByRole("button").last().click();
    await assertNoOverflow();
    await screenshot(page, "sweep-flamegraph-390-zh");
    await page.getByTestId("locale-toggle").click(); // EN at 390
    await page.getByText("Parameter Sweep Grid", { exact: true }).waitFor();
    await assertNoOverflow();
    await screenshot(page, "sweep-flamegraph-390-en");

    // Verify canonical links on live pages
    expect(await page.locator('link[rel="canonical"]').getAttribute("href")).toBe("https://xixihhhh.github.io/nodereel/");

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.evaluate(async () => { await navigator.serviceWorker.ready; });
    await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller));
    await page.context().setOffline(true);
    await page.goto(new URL("/preflight-demo.html?lang=en", page.url()).href);
    expect(await page.locator('link[rel="canonical"]').getAttribute("href")).toBe("https://xixihhhh.github.io/nodereel/preflight-demo.html");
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
