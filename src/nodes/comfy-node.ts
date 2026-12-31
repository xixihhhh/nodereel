import type { ArtifactValue, NodeDefinition, NodeExecutionOutput } from "../types/graph.js";
import {
  COMFY_WORKFLOW_PRESETS,
  DEFAULT_COMFY_PROMPT,
  getComfyWorkflowPreset,
  inspectComfyWorkflow,
} from "../engine/comfy-preflight.js";
import { makeArtifact, strParam } from "./helpers.js";

export const COMFY_NODE: NodeDefinition = {
  type: "comfyui.validate_and_run", version: "1.0.0", category: "ecosystem", estimatedCostUsd: 0,
  labelEn: "ComfyUI Bridge", labelZh: "ComfyUI 工作流",
  descriptionEn: "Inspect workflow JSON and package a reference locally. Only Run queues an API prompt on loopback.",
  descriptionZh: "解析工作流并打包本地参考图。只有选择运行才会向本机 ComfyUI 提交任务。",
  inputs: [
    { id: "reference", type: "image", labelEn: "Reference PNG", labelZh: "参考图 PNG" },
    { id: "workflow", type: "any", labelEn: "Workflow JSON", labelZh: "工作流 JSON" },
  ],
  outputs: [
    { id: "report", type: "json", labelEn: "Preflight", labelZh: "预检清单" },
    { id: "bundle", type: "json", labelEn: "Workflow ZIP", labelZh: "工作流压缩包" },
    { id: "image", type: "image", labelEn: "Review PNG", labelZh: "待核验 PNG" },
  ],
  params: [
    { key: "mode", labelEn: "Action", labelZh: "操作", type: "select", defaultValue: "offline", options: [
      { value: "offline", labelEn: "Package offline", labelZh: "离线打包" },
      { value: "preflight", labelEn: "Check local server", labelZh: "核对本机清单" },
      { value: "run", labelEn: "Upload reference and run locally", labelZh: "上传参考图并在本机运行" },
    ] },
    { key: "preset", labelEn: "Workflow Preset", labelZh: "本地架构预设", type: "select", defaultValue: "default", options:
      COMFY_WORKFLOW_PRESETS.map((p) => ({ value: p.id, labelEn: p.labelEn, labelZh: p.labelZh })),
    },
    { key: "workflow", labelEn: "ComfyUI workflow JSON", labelZh: "ComfyUI 工作流 JSON", type: "json", defaultValue: DEFAULT_COMFY_PROMPT },
    { key: "endpoint", labelEn: "Local address", labelZh: "本机地址", type: "string", defaultValue: "http://127.0.0.1:8188" },
    { key: "objectInfo", labelEn: "Optional offline object_info", labelZh: "可选离线节点清单 object_info", type: "json", defaultValue: "" },
  ],
  async execute(ctx): Promise<NodeExecutionOutput> {
    const mode = ctx.dryRun ? "offline" : strParam(ctx.params, "mode", "offline");
    if (!["offline", "preflight", "run"].includes(mode)) throw new Error("Choose offline, preflight or run.");
    const endpoint = strParam(ctx.params, "endpoint", "http://127.0.0.1:8188");
    const presetId = strParam(ctx.params, "preset", "default");
    const preset = getComfyWorkflowPreset(presetId);
    const usesDefaultWorkflow =
      ctx.node.params.workflow === undefined ||
      ctx.node.params.workflow === "" ||
      JSON.stringify(ctx.params.workflow) === JSON.stringify(DEFAULT_COMFY_PROMPT);
    const raw =
      ctx.inputs.workflow?.data ??
      (preset && preset.id !== "default" && usesDefaultWorkflow
        ? preset.prompt
        : ctx.params.workflow ?? preset?.prompt ?? DEFAULT_COMFY_PROMPT);
    if (mode !== "offline" && !ctx.comfyClient) throw new Error("Open local Studio to contact ComfyUI.");
    const inventory = mode === "offline" ? ctx.params.objectInfo : await ctx.comfyClient!.inventory(endpoint, ctx.signal);
    const { prompt, workflow, report } = inspectComfyWorkflow(raw, inventory);
    const reference = ctx.inputs.reference;
    const text = JSON.stringify(report, null, 2);
    const summary = report.issues.length || report.missingNodes.length || report.missingModels.length
      ? `${report.issues.length} issues · ${report.missingNodes.length} missing nodes · ${report.missingModels.length} missing models`
      : report.ready ? "Local inventory checked" : `${report.nodeCount} nodes · inventory unconfirmed`;
    const asset = makeArtifact({ type: "json", mimeType: "application/json", data: report, text,
      preview: { kind: "json", summary, badge: "PREFLIGHT", textSnippet: text } });
    if (ctx.dryRun) return { outputs: { report: asset }, verified: false };
    const writer = ctx.artifactWriter;
    if (!writer) throw new Error("Open a local workspace to save the ComfyUI checklist.");
    if (reference && (!reference.filePath || reference.mimeType !== "image/png" || !reference.verified || !reference.fileSha256)) {
      throw new Error("Connect a verified reference PNG.");
    }
    const scope = ctx.cacheKey;
    const saved = await writer.saveAsset("preflight.json", text, "application/json", scope, ctx.signal);
    const bundle = await writer.createZipBundle("comfyui-workflow.zip", [
      { name: "preflight.json", content: text },
      { name: "workflow.json", content: JSON.stringify(workflow, null, 2) },
      ...(reference ? [{ name: "contact-sheet.png", content: { filePath: reference.filePath!, fileSha256: reference.fileSha256 } }] : []),
    ], scope, ctx.signal);
    const outputs: Record<string, ArtifactValue> = {
      bundle: makeArtifact({ type: "json", mimeType: "application/zip", filePath: bundle.filePath, byteSize: bundle.byteSize,
        data: { ...bundle, ...report }, preview: { kind: "bundle", summary, badge: "PREFLIGHT" } }),
      report: { ...asset, ...saved },
    };
    if (mode !== "run") return { outputs };
    if (!report.ready || !prompt) {
      throw new Error(["Resolve the ComfyUI checklist before running.", ...report.issues,
        ...report.missingNodes, ...report.missingModels, ...report.uncheckedModels].join(" ").slice(0, 800));
    }
    ctx.reportProgress(30, "Queueing on local ComfyUI");
    const job = await ctx.comfyClient!.generate(endpoint, prompt, reference, ctx.signal, ctx.onRemoteJob);
    const image = await writer.saveAsset("review.png", job.png, "image/png", scope, ctx.signal);
    // Decoding validates bytes, not provenance. An arbitrary local server
    // (including a mock) can return a valid PNG, so never certify generation.
    return { verified: false, outputs: { image: makeArtifact({
      type: "image", mimeType: "image/png", ...image, data: { promptId: job.promptId, verified: false },
      preview: { kind: "image", summary: "Local PNG · review origin", badge: "UNVERIFIED" },
    }), ...outputs } };
  },
};
