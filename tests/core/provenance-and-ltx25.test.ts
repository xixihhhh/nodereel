import { execFile } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { afterEach, describe, expect, it } from "vitest";
import {
  AI_SHORT_DRAMA_TEMPLATE,
  COMFY_BRIDGE_TEMPLATE,
  COMFY_WORKFLOW_PRESETS,
  LOCAL_DELIVERY_TEMPLATE,
  LTX25_MULTI_SHOT_AV_PROMPT,
  MODEL_CATALOG,
  MODEL_CATALOG_AS_OF,
  NODE_REGISTRY,
  PROVENANCE_SCHEMA,
  buildDeterministicZip,
  buildProvenanceBundle,
  createStudioServer,
  executeWorkflow,
  exportWorkflowPack,
  findModelEntry,
  getActiveModelOptions,
  getComfyWorkflowPreset,
  inspectComfyWorkflow,
  parseZipArchive,
  resolveModelLicenseTier,
  sha256Hex,
  verifyProvenanceBundle,
  verifyWorkflowPack,
  type ProvenanceBundleV1,
  type WorkflowDocument,
} from "../../src/index.js";

const execFileAsync = promisify(execFile);
const CLI_DIST = resolve("dist/cli/index.js");

const tempDirs: string[] = [];
function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), `nodereel-w9-${prefix}-`));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe("Lightricks LTX-2.5 Sync, Full licenseTier Catalog & ComfyUI Preset (2027-01-02)", () => {
  it("sets asOf to 2027-01-02 and assigns valid licenseTier across every catalog model", () => {
    expect(MODEL_CATALOG_AS_OF).toBe("2027-01-02");
    const validTiers = new Set([
      "commercial-api",
      "open-weights-apache2",
      "open-weights-community",
      "local-original",
      "unknown",
    ]);
    for (const entry of MODEL_CATALOG) {
      expect(entry.asOf, entry.id).toBe("2027-01-02");
      expect(validTiers.has(entry.licenseTier), `Invalid licenseTier on ${entry.id}`).toBe(true);
    }

    const ltxFast = MODEL_CATALOG.find((m) => m.id === "fal-ai/ltx-2.5/text-to-video/fast");
    expect(ltxFast).toMatchObject({
      id: "fal-ai/ltx-2.5/text-to-video/fast",
      modality: "video",
      provider: "lightricks",
      lifecycle: "active",
      licenseTier: "open-weights-community",
      asOf: "2027-01-02",
    });
    expect(ltxFast?.summaryEn).toContain("20s");
    expect(ltxFast?.summaryEn).toContain("1440p");
    expect(ltxFast?.summaryEn).toContain("Audio-to-Video");
    expect(ltxFast?.capabilities).toContain("multi-shot");
    expect(ltxFast?.capabilities).toContain("audio-to-video");
    expect(findModelEntry("ltx-2.5-fast")?.id).toBe("fal-ai/ltx-2.5/text-to-video/fast");
    expect(findModelEntry("LTX-2.5-FAST")?.id).toBe("fal-ai/ltx-2.5/text-to-video/fast");

    const ltxPro = MODEL_CATALOG.find((m) => m.id === "fal-ai/ltx-2.5/text-to-video/pro");
    expect(ltxPro).toMatchObject({
      id: "fal-ai/ltx-2.5/text-to-video/pro",
      modality: "video",
      provider: "lightricks",
      lifecycle: "active",
      licenseTier: "open-weights-community",
      asOf: "2027-01-02",
    });
    expect(ltxPro?.summaryEn).toContain("10s");
    expect(ltxPro?.summaryEn).toContain("DFR");
    expect(findModelEntry("ltx-2.5-pro")?.id).toBe("fal-ai/ltx-2.5/text-to-video/pro");

    const videoOptions = getActiveModelOptions("video").map((o) => o.value);
    expect(videoOptions).toContain("fal-ai/ltx-2.5/text-to-video/fast");
    expect(videoOptions).toContain("fal-ai/ltx-2.5/text-to-video/pro");

    expect(resolveModelLicenseTier("seedance-2.6")).toBe("commercial-api");
    expect(resolveModelLicenseTier("qwen3.5:4b")).toBe("open-weights-apache2");
    expect(resolveModelLicenseTier("ltx-2.5-fast")).toBe("open-weights-community");
    expect(resolveModelLicenseTier("unregistered/mystery-video-v0")).toBe("unknown");
  });

  it("provides zero-config LTX-2.5 Multi-Shot Audio-Video Local ComfyUI preflight preset", async () => {
    expect(COMFY_WORKFLOW_PRESETS.map((p) => p.id)).toContain("ltx-2.5-multi-shot-av");
    const preset = getComfyWorkflowPreset("ltx-2.5-multi-shot-av")!;
    expect(preset.labelEn).toBe("LTX-2.5 Multi-Shot Audio-Video Local");
    expect(preset.resolution).toBe("2560×1440");
    expect(preset.fps).toBe(24);
    expect(preset.nativeAudio).toBe(true);
    expect(preset.licenseTier).toBe("open-weights-community");

    const pass = inspectComfyWorkflow(LTX25_MULTI_SHOT_AV_PROMPT, preset.sampleObjectInfo);
    expect(pass.report.ready).toBe(true);
    expect(pass.report.issues).toEqual([]);
    expect(pass.report.missingNodes).toEqual([]);
    expect(pass.report.missingModels).toEqual([]);
    expect(pass.report.requiredModels).toEqual([
      "gemma-3-12b-it-fp8.safetensors",
      "ltx-2.5-19b-dev-fp8.safetensors",
    ]);
    expect(pass.report.requiredNodes).toContain("LTXVMultiShotConditioning");
    expect(pass.report.requiredNodes).toContain("LTXVAudioVAEDecode");
    expect(pass.report.requiredNodes).toContain("SaveVideo");

    // Missing LTX-2.5 checkpoint fails preflight precisely
    const badInv = structuredClone(preset.sampleObjectInfo) as Record<string, unknown>;
    badInv.CheckpointLoaderSimple = { input: { required: { ckpt_name: [[]] } } };
    const fail = inspectComfyWorkflow(LTX25_MULTI_SHOT_AV_PROMPT, badInv);
    expect(fail.report.ready).toBe(false);
    expect(fail.report.missingModels).toEqual(["ltx-2.5-19b-dev-fp8.safetensors"]);

    // Executes cleanly on comfyui.validate_and_run with only preset specified
    const wf = structuredClone(COMFY_BRIDGE_TEMPLATE);
    const bridge = wf.nodes.find((n) => n.id === "bridge")!;
    bridge.params = {
      preset: "ltx-2.5-multi-shot-av",
      mode: "offline",
      objectInfo: preset.sampleObjectInfo,
      endpoint: "http://127.0.0.1:8188",
    };
    const run = await executeWorkflow(wf, { dryRun: true });
    expect(run.status).toBe("completed");
    const report = run.nodeRuns.find((n) => n.nodeId === "bridge")?.outputs?.report?.data as {
      ready: boolean;
      requiredModels: string[];
    };
    expect(report.ready).toBe(true);
    expect(report.requiredModels).toContain("ltx-2.5-19b-dev-fp8.safetensors");
  });
});

describe("DAG Cascading Provenance & Commercial Compliance (nodereel.provenance.v1)", () => {
  it("traces local-original workflow as GREEN with zero AI disclosures and valid C2PA claims", async () => {
    const run = await executeWorkflow(LOCAL_DELIVERY_TEMPLATE, { dryRun: true });
    const bundle = buildProvenanceBundle({ workflow: LOCAL_DELIVERY_TEMPLATE, run });

    expect(bundle.schema).toBe(PROVENANCE_SCHEMA);
    expect(bundle.compliance.status).toBe("green");
    expect(bundle.compliance.commercialEligible).toBe(true);
    expect(bundle.compliance.licenseTiers).toEqual(["local-original"]);
    expect(bundle.summary.aiNodeCount).toBe(0);
    expect(bundle.summary.containsSyntheticVideo).toBe(false);
    expect(bundle.summary.containsSyntheticAudio).toBe(false);
    expect(bundle.platformDisclosures.douyin.required).toBe(false);
    expect(bundle.platformDisclosures.tiktok.required).toBe(false);
    expect(bundle.platformDisclosures.youtube.required).toBe(false);
    expect(bundle.c2pa.specVersion).toBe("2.1");
    expect(bundle.c2pa.ingredients.length).toBeGreaterThanOrEqual(1);

    const zipArt = bundle.artifacts.find((a) => a.nodeId === "zip");
    const saveArt = bundle.artifacts.find((a) => a.nodeId === "save");
    expect(zipArt?.lineageChain).toEqual(["src", "probe", "trim", "zip"]);
    expect(saveArt?.lineageChain).toEqual(["src", "trim", "save"]);
    expect(zipArt?.upstreamInputs[0]?.nodeId).toBe("src");
    expect(zipArt?.upstreamInputs[0]?.sha256).toMatch(/^[a-f0-9]{64}$/);

    const verification = verifyProvenanceBundle(bundle, {
      workflow: LOCAL_DELIVERY_TEMPLATE,
      run,
    });
    expect(verification.valid, verification.errors.join("; ")).toBe(true);
    expect(verification.complianceStatus).toBe("green");
  });

  it("traces cascading AI lineage on ai-short-drama & LTX-2.5 with AMBER compliance and mandatory platform disclosures", async () => {
    const ltxWorkflow = structuredClone(AI_SHORT_DRAMA_TEMPLATE);
    ltxWorkflow.nodes.find((n) => n.id === "shot_video")!.params.model = "ltx-2.5-fast";

    const run = await executeWorkflow(ltxWorkflow, { dryRun: true });
    const bundle = buildProvenanceBundle({ workflow: ltxWorkflow, run });

    expect(bundle.compliance.status).toBe("amber");
    expect(bundle.compliance.commercialEligible).toBe(true);
    expect(bundle.compliance.requiresReview).toBe(true);
    expect(bundle.compliance.licenseTiers).toContain("commercial-api");
    expect(bundle.compliance.licenseTiers).toContain("open-weights-community");
    expect(bundle.summary.containsSyntheticVideo).toBe(true);
    expect(bundle.summary.containsSyntheticAudio).toBe(true);
    expect(bundle.summary.containsSyntheticImage).toBe(true);
    expect(bundle.platformDisclosures.douyin).toMatchObject({ required: true, severity: "mandatory" });
    expect(bundle.platformDisclosures.tiktok).toMatchObject({ required: true, severity: "mandatory" });
    expect(bundle.platformDisclosures.youtube).toMatchObject({ required: true, severity: "mandatory" });

    // Terminal artifact traces back through every upstream AI node including alias-resolved LTX-2.5 Fast
    const terminalArt = bundle.artifacts.find((a) => a.isTerminal);
    expect(terminalArt).toBeDefined();
    const ltxAi = terminalArt!.aiNodes.find((n) => n.nodeId === "shot_video");
    expect(ltxAi).toMatchObject({
      modelId: "ltx-2.5-fast",
      canonicalModelId: "fal-ai/ltx-2.5/text-to-video/fast",
      provider: "lightricks",
      licenseTier: "open-weights-community",
      generatesSyntheticVideo: true,
      generatesSyntheticAudio: true,
    });
    expect(ltxAi?.paramsHash).toMatch(/^[a-f0-9]{64}$/);

    const verified = verifyProvenanceBundle(bundle, { workflow: ltxWorkflow, run });
    expect(verified.valid, verified.errors.join("; ")).toBe(true);
  });

  it("classifies license tiers strictly: Apache-2.0 text-only GREEN, community weights AMBER, unknown & deprecated RED", () => {
    const makeSingleAiWf = (id: string, type: string, model: string): WorkflowDocument => ({
      id,
      name: id,
      description: "",
      version: "1.0.0",
      schemaVersion: "1.0",
      nodes: [
        { id: "in1", type: "input.text", position: { x: 0, y: 0 }, params: { text: "hello" } },
        { id: "ai1", type, position: { x: 200, y: 0 }, params: { provider: "openai", model } },
      ],
      edges: [{ id: "e1", source: "in1", sourcePort: "text", target: "ai1", targetPort: "prompt" }],
    });

    // Apache-2.0 local text-only -> GREEN
    const apacheWf = makeSingleAiWf("apache-text", "llm.prompt", "qwen3.5:4b");
    const apacheProv = buildProvenanceBundle({ workflow: apacheWf });
    expect(apacheProv.compliance.status).toBe("green");
    expect(apacheProv.compliance.licenseTiers).toEqual(["open-weights-apache2"]);
    expect(verifyProvenanceBundle(apacheProv, { workflow: apacheWf }).valid).toBe(true);

    // Community open weights video (ComfyUI LTX-2.5 preset) -> AMBER
    const comfyLtxWf = structuredClone(COMFY_BRIDGE_TEMPLATE);
    comfyLtxWf.nodes.find((n) => n.id === "bridge")!.params.preset = "ltx-2.5-multi-shot-av";
    const comfyProv = buildProvenanceBundle({ workflow: comfyLtxWf });
    expect(comfyProv.compliance.status).toBe("amber");
    expect(comfyProv.compliance.licenseTiers).toContain("open-weights-community");
    expect(comfyProv.summary.containsSyntheticVideo).toBe(true);
    expect(comfyProv.summary.containsSyntheticAudio).toBe(true);

    // Unregistered custom model -> RED
    const unknownWf = makeSingleAiWf("unknown-vid", "video.generate", "mystery-vendor/unlicensed-v1");
    const unknownProv = buildProvenanceBundle({ workflow: unknownWf });
    expect(unknownProv.compliance.status).toBe("red");
    expect(unknownProv.compliance.blocked).toBe(true);
    expect(unknownProv.compliance.commercialEligible).toBe(false);
    expect(unknownProv.compliance.licenseTiers).toContain("unknown");

    // Deprecated Sora-2 -> RED
    const soraWf = makeSingleAiWf("retired-sora", "video.generate", "sora-2");
    const soraProv = buildProvenanceBundle({ workflow: soraWf });
    expect(soraProv.compliance.status).toBe("red");
    expect(soraProv.compliance.blocked).toBe(true);
    expect(soraProv.compliance.reasons.some((r) => r.includes("sora-2"))).toBe(true);
  });

  it("precisely intercepts artifact hash tampering, forged compliance downgrade, forged licenseTier, suppressed disclosure, and workflow mismatch", async () => {
    const wf = structuredClone(AI_SHORT_DRAMA_TEMPLATE);
    wf.nodes.find((n) => n.id === "shot_video")!.params.model = "fal-ai/ltx-2.5/text-to-video/fast";
    const run = await executeWorkflow(wf, { dryRun: true });
    const bundle = buildProvenanceBundle({ workflow: wf, run });

    // 1. Tampered artifact output SHA-256 inside bundle
    const tamperedHash = structuredClone(bundle);
    tamperedHash.artifacts[0]!.outputs[0]!.sha256 = "0".repeat(64);
    const res1 = verifyProvenanceBundle(tamperedHash);
    expect(res1.valid).toBe(false);
    expect(res1.errors.some((e) => e.includes("LINEAGE_DIGEST_MISMATCH"))).toBe(true);
    expect(res1.errors.some((e) => e.includes("BUNDLE_SHA256_MISMATCH"))).toBe(true);

    // 2. External real artifact bytes mismatch (media file swapped post-export)
    const targetNodeId = bundle.artifacts[0]!.nodeId;
    const res2 = verifyProvenanceBundle(bundle, {
      artifactBytes: { [targetNodeId]: new TextEncoder().encode("tampered video bytes") },
    });
    expect(res2.valid).toBe(false);
    expect(res2.errors.some((e) => e.includes("ARTIFACT_HASH_MISMATCH"))).toBe(true);

    // 3. Forged compliance status downgrade (amber -> green)
    const forgedCompliance = structuredClone(bundle);
    forgedCompliance.compliance.status = "green";
    const res3 = verifyProvenanceBundle(forgedCompliance);
    expect(res3.valid).toBe(false);
    expect(res3.errors.some((e) => e.includes("FORGED_COMPLIANCE_CLAIM"))).toBe(true);

    // 4. Forged licenseTier on catalog model (open-weights-community -> commercial-api)
    const forgedLicense = structuredClone(bundle);
    for (const art of forgedLicense.artifacts) {
      for (const ai of art.aiNodes) {
        if (ai.nodeId === "shot_video") ai.licenseTier = "commercial-api";
      }
    }
    const res4 = verifyProvenanceBundle(forgedLicense);
    expect(res4.valid).toBe(false);
    expect(res4.errors.some((e) => e.includes("FORGED_LICENSE_TIER"))).toBe(true);

    // 5. Suppressed platform AIGC disclosure (douyin.required -> false)
    const forgedDisclosure = structuredClone(bundle);
    forgedDisclosure.platformDisclosures.douyin.required = false;
    const res5 = verifyProvenanceBundle(forgedDisclosure);
    expect(res5.valid).toBe(false);
    expect(res5.errors.some((e) => e.includes("FORGED_DISCLOSURE_CLAIM"))).toBe(true);

    // 6. Workflow binding mismatch
    const res6 = verifyProvenanceBundle(bundle, { workflow: LOCAL_DELIVERY_TEMPLATE });
    expect(res6.valid).toBe(false);
    expect(res6.errors.some((e) => e.includes("WORKFLOW_MISMATCH"))).toBe(true);

    // 7. Prototype pollution rejection
    const res7 = verifyProvenanceBundle('{"__proto__":{"polluted":true}}');
    expect(res7.valid).toBe(false);
    expect(res7.errors[0]).toMatch(/Reserved JSON key/i);
  });

  it("embeds deterministic provenance.json inside .nodereel.zip and rejects tampered pack provenance", () => {
    const pack1 = exportWorkflowPack({
      workflow: LOCAL_DELIVERY_TEMPLATE,
      includeProvenance: true,
    });
    const pack2 = exportWorkflowPack({
      workflow: LOCAL_DELIVERY_TEMPLATE,
      includeProvenance: true,
    });
    expect(pack1.packSha256).toBe(pack2.packSha256);
    expect(pack1.manifest.provenanceSha256).toMatch(/^[a-f0-9]{64}$/);
    expect(pack1.provenance?.schema).toBe(PROVENANCE_SCHEMA);

    const verified = verifyWorkflowPack(pack1.zipBytes, NODE_REGISTRY);
    expect(verified.valid, verified.errors.join("; ")).toBe(true);
    expect(verified.provenance?.schema).toBe(PROVENANCE_SCHEMA);
    expect(verified.provenanceVerification?.valid).toBe(true);
    expect(verified.provenance?.compliance.status).toBe("green");

    // Tamper provenance.json inside archive (valid ZIP CRC, stale SHA-256 + broken seal)
    const files = parseZipArchive(pack1.zipBytes);
    const provObj = JSON.parse(new TextDecoder().decode(files.get("provenance.json")!)) as ProvenanceBundleV1;
    provObj.compliance.status = "red";
    const tamperedBytes = new TextEncoder().encode(JSON.stringify(provObj, null, 2));
    const tamperedZip = buildDeterministicZip(
      [...files.entries()].map(([path, bytes]) => ({
        path,
        bytes: path === "provenance.json" ? tamperedBytes : bytes,
      }))
    );
    const badReport = verifyWorkflowPack(tamperedZip, NODE_REGISTRY);
    expect(badReport.valid).toBe(false);
    expect(badReport.errors.some((e) => e.includes("provenance.json") || e.includes("Provenance error"))).toBe(true);
  });

  it("exercises CLI nodereel provenance / verify, pack export --include-provenance, and Studio HTTP provenance APIs", async () => {
    const dir = makeTempDir("cli-prov");
    const wsDir = join(dir, ".nodereel");
    const provPath = join(dir, "drama.provenance.json");
    const zipPath = join(dir, "drama-with-prov.nodereel.zip");

    // 1. CLI export provenance.json
    const genRes = await execFileAsync(process.execPath, [
      CLI_DIST,
      "provenance",
      "ai-short-drama",
      "--dry-run",
      "--workspace",
      wsDir,
      "--out",
      provPath,
      "--json",
    ]);
    const provJson = JSON.parse(genRes.stdout) as ProvenanceBundleV1;
    expect(provJson.schema).toBe(PROVENANCE_SCHEMA);
    expect(provJson.compliance.status).toBe("amber");
    expect(JSON.parse(readFileSync(provPath, "utf8")).integrity.bundleSha256).toBe(
      provJson.integrity.bundleSha256
    );

    // 2. CLI verify provenance.json
    const verifyRes = await execFileAsync(process.execPath, [
      CLI_DIST,
      "provenance",
      "verify",
      provPath,
      "--workflow",
      "ai-short-drama",
      "--json",
    ]);
    expect(JSON.parse(verifyRes.stdout).valid).toBe(true);

    // 3. CLI verify rejects tampered file with non-zero exit code
    const tamperedPath = join(dir, "tampered.provenance.json");
    const bad = structuredClone(provJson);
    bad.compliance.status = "green";
    writeFileSync(tamperedPath, JSON.stringify(bad, null, 2), "utf8");
    await expect(
      execFileAsync(process.execPath, [CLI_DIST, "provenance", "verify", tamperedPath, "--json"])
    ).rejects.toThrow();

    // 4. CLI pack export --include-provenance + pack verify
    const packExport = await execFileAsync(process.execPath, [
      CLI_DIST,
      "pack",
      "export",
      "local-delivery",
      "--include-provenance",
      "--out",
      zipPath,
      "--json",
    ]);
    const exportJson = JSON.parse(packExport.stdout);
    expect(exportJson.hasProvenance).toBe(true);
    expect(exportJson.complianceStatus).toBe("green");

    const packVerify = await execFileAsync(process.execPath, [
      CLI_DIST,
      "pack",
      "verify",
      zipPath,
      "--json",
    ]);
    const pvJson = JSON.parse(packVerify.stdout);
    expect(pvJson.valid).toBe(true);
    expect(pvJson.hasProvenance).toBe(true);
    expect(pvJson.provenanceValid).toBe(true);

    // 5. Local Studio Server /api/provenance/export, /api/provenance/verify & /api/runs/:id/provenance
    const srv = await createStudioServer({
      port: 0,
      host: "127.0.0.1",
      workspaceDir: join(dir, ".studio-ws"),
      staticDir: resolve("docs"),
    });
    try {
      const runRes = await fetch(`${srv.url}/api/runs`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ workflowId: "ai-short-drama", dryRun: true }),
      });
      const { runId } = (await runRes.json()) as { runId: string };

      const runProvRes = await fetch(`${srv.url}/api/runs/${runId}/provenance`);
      expect(runProvRes.status).toBe(200);
      const runProvBody = (await runProvRes.json()) as {
        provenance: ProvenanceBundleV1;
        verification: { valid: boolean };
      };
      expect(runProvBody.provenance.schema).toBe(PROVENANCE_SCHEMA);
      expect(runProvBody.verification.valid).toBe(true);

      const verifyApiRes = await fetch(`${srv.url}/api/provenance/verify`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ provenance: runProvBody.provenance }),
      });
      expect(verifyApiRes.status).toBe(200);
      expect((await verifyApiRes.json()).valid).toBe(true);

      // Tampered payload rejected with HTTP 422
      const tampered = structuredClone(runProvBody.provenance);
      tampered.integrity.bundleSha256 = sha256Hex("fake");
      const badApiRes = await fetch(`${srv.url}/api/provenance/verify`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ provenance: tampered }),
      });
      expect(badApiRes.status).toBe(422);
      expect((await badApiRes.json()).valid).toBe(false);
    } finally {
      await srv.close();
    }
  });
});
