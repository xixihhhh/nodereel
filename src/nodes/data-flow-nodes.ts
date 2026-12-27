/**
 * 14 Input, Data, Control Flow, and Output Production Nodes.
 * 100% browser-safe (uses `ctx.artifactWriter` when saving files/ZIPs in Node runtime).
 */

import type {
  ArtifactContent,
  ArtifactValue,
  NodeDefinition,
  NodeExecutionOutput,
  WorkflowDocument,
} from "../types/graph.js";
import {
  buildMediaPreviewSvg,
  extractArtifactText,
  interpolateTemplate,
  makeArtifact,
  numParam,
  parseCsvRows,
  seededUnitValues,
  strParam,
} from "./helpers.js";

function assetContent(asset: ArtifactValue, preview: boolean): ArtifactContent {
  if (!preview && asset.filePath) return { filePath: asset.filePath, fileSha256: asset.fileSha256 };
  if (!preview && /^(?:video|audio|image)\//.test(asset.mimeType)) {
    throw new Error("The media has no local file. Render or import it before exporting.");
  }
  return asset.text ?? (typeof asset.data === "string" ? asset.data : JSON.stringify(asset.data ?? {}, null, 2));
}

function assetExtension(asset: ArtifactValue): string {
  if (asset.filePath) {
    const extension = /\.([a-z0-9]{1,10})$/i.exec(asset.filePath)?.[1];
    if (extension) return extension.toLowerCase();
  }
  const byMime: Record<string, string> = {
    "video/mp4": "mp4", "audio/wav": "wav", "audio/mpeg": "mp3", "audio/mp4": "m4a",
    "image/png": "png", "image/jpeg": "jpg", "application/zip": "zip", "text/plain": "txt",
    "application/x-subrip": "srt", "application/xml": "fcpxml", "text/xml": "fcpxml",
  };
  return byMime[asset.mimeType] ?? "json";
}

function readField(obj: unknown, path: string): unknown {
  if (!path) return obj;
  let curr: unknown = obj;
  for (const seg of path.split(".")) {
    if (curr && typeof curr === "object" && seg in (curr as Record<string, unknown>)) {
      curr = (curr as Record<string, unknown>)[seg];
    } else {
      return undefined;
    }
  }
  return curr;
}

export const DATA_FLOW_NODES: NodeDefinition[] = [
  // 25. input.text
  {
    type: "input.text",
    version: "1.0.0",
    category: "input",
    labelEn: "Text Input",
    labelZh: "文本输入",
    descriptionEn: "Provide a prompt, creative brief, or multiline script text (supports batch row interpolation).",
    descriptionZh: "输入提示词、创意大纲或脚本文本，支持批量行字段模板变量。",
    estimatedCostUsd: 0,
    inputs: [],
    outputs: [{ id: "text", labelEn: "Text", labelZh: "文本输出", type: "text" }],
    params: [
      {
        key: "text",
        labelEn: "Text Content",
        labelZh: "文本内容",
        type: "textarea",
        defaultValue: "Midnight cyber-ramen chef discovers a time-looping cassette tape in rain-soaked Shinjuku.",
      },
    ],
    async execute(ctx): Promise<NodeExecutionOutput> {
      const raw = strParam(ctx.params, "text", "");
      const vars: Record<string, unknown> = {
        ...(ctx.batchRow ?? {}),
        variant: ctx.batchVariant?.label ?? "",
        ...(ctx.batchVariant?.overrides ?? {}),
      };
      const resolved = Object.keys(vars).length > 0 ? interpolateTemplate(raw, vars) : raw;
      return {
        outputs: {
          text: makeArtifact({
            type: "text",
            mimeType: "text/plain",
            data: resolved,
            text: resolved,
            preview: {
              kind: "text",
              summary: `${resolved.length} chars`,
              textSnippet: resolved.slice(0, 140),
              badge: "TEXT",
            },
          }),
        },
        costUsd: 0,
      };
    },
  },

  // 26. input.media
  {
    type: "input.media",
    version: "1.0.0",
    category: "input",
    labelEn: "Media Input",
    labelZh: "媒体素材输入",
    descriptionEn: "Load a local video, audio, or image file path (or synthetic sample clip in browser mode).",
    descriptionZh: "加载本地视频、音频或图像文件路径（浏览器模式自动提供虚拟样本）。",
    estimatedCostUsd: 0,
    inputs: [],
    outputs: [
      { id: "video", labelEn: "Video Out", labelZh: "视频输出", type: "video" },
      { id: "audio", labelEn: "Audio Out", labelZh: "音频输出", type: "audio" },
      { id: "image", labelEn: "Image Out", labelZh: "图像输出", type: "image" },
    ],
    params: [
      { key: "filePath", labelEn: "Local File Path", labelZh: "本地文件路径", type: "string", defaultValue: "sample_podcast_ep42.mp4" },
      {
        key: "mediaKind",
        labelEn: "Media Type",
        labelZh: "素材类型",
        type: "select",
        defaultValue: "video",
        options: [
          { value: "video", labelEn: "Video (.mp4/.mov)", labelZh: "视频" },
          { value: "audio", labelEn: "Audio (.wav/.mp3)", labelZh: "音频" },
          { value: "image", labelEn: "Image (.png/.jpg)", labelZh: "图像" },
        ],
      },
      { key: "durationSec", labelEn: "Duration Hint (s)", labelZh: "时长(秒)", type: "number", defaultValue: 32, min: 0.5, max: 3600, step: 0.5 },
      { key: "width", labelEn: "Width (px)", labelZh: "宽度", type: "number", defaultValue: 1920, min: 128, max: 7680, step: 16 },
      { key: "height", labelEn: "Height (px)", labelZh: "高度", type: "number", defaultValue: 1080, min: 128, max: 4320, step: 16 },
    ],
    async execute(ctx): Promise<NodeExecutionOutput> {
      const filePath = strParam(ctx.params, "filePath", "sample_media.mp4");
      const mediaKind = strParam(ctx.params, "mediaKind", "video");
      const durationSec = numParam(ctx.params, "durationSec", 32);
      const width = numParam(ctx.params, "width", 1920);
      const height = numParam(ctx.params, "height", 1080);

      if (!ctx.dryRun) {
        if (!ctx.mediaExecutor?.inspectSource) throw new Error("Local media import requires ffprobe.");
        ctx.reportProgress(15, "Reading media");
        const info = await ctx.mediaExecutor.inspectSource(filePath, ctx.signal);
        ctx.reportProgress(80, "Streams checked");
        const dimensions = info.width && info.height ? `${info.width}×${info.height}` : undefined;
        const summary = [filePath, dimensions, info.durationSec && `${info.durationSec}s`, info.codec].filter(Boolean).join(" · ");
        const source = makeArtifact({
          type: info.kind,
          mimeType: info.mimeType,
          filePath: info.filePath,
          byteSize: info.byteSize,
          data: { ...info, mediaKind: info.kind },
          preview: {
            kind: info.kind, summary, resolution: dimensions,
            durationSec: info.durationSec, fps: info.fps, badge: "SOURCE",
          },
        });
        const outputs: Record<string, ArtifactValue> = { [info.kind]: source };
        // An audio stream in a video is usable by FFmpeg but still belongs to the video container.
        if (info.kind === "video" && info.hasAudio) outputs.audio = { ...source, type: "audio" };
        return { outputs, costUsd: 0 };
      }

      const commonData = { filePath, mediaKind, durationSec, width, height, fps: 30, lufs: -17.2 };
      const videoArtifact = makeArtifact({
        type: "video",
        mimeType: "video/mp4",
        data: commonData,
        byteSize: Math.round(durationSec * 480_000),
        preview: {
          kind: "video",
          summary: `${filePath} (${durationSec}s · ${width}×${height})`,
          durationSec,
          resolution: `${width}×${height}`,
          fps: 30,
          badge: "SOURCE",
          svgDataUrl: buildMediaPreviewSvg({
            title: filePath.split(/[\\/]/).pop() ?? "MEDIA",
            subtitle: `${width}x${height} · ${durationSec}s @ 30fps`,
            accent: "#FF4D2E",
            badge: "INPUT",
            seed: `${ctx.cacheKey}:${filePath}`,
            aspect: height > width ? "9:16" : "16:9",
          }),
        },
      });
      const audioArtifact = makeArtifact({
        type: "audio",
        mimeType: "audio/wav",
        data: commonData,
        byteSize: Math.round(durationSec * 192_000),
        preview: {
          kind: "audio",
          summary: `${filePath} (${durationSec}s audio)`,
          durationSec,
          lufs: -17.2,
          badge: "AUDIO IN",
          waveform: seededUnitValues(`${ctx.cacheKey}:${filePath}`, 24),
        },
      });
      const imageArtifact = makeArtifact({
        type: "image",
        mimeType: "image/png",
        data: commonData,
        byteSize: 210_000,
        preview: {
          kind: "image",
          summary: `${filePath} (${width}×${height})`,
          resolution: `${width}×${height}`,
          badge: "IMAGE IN",
          svgDataUrl: buildMediaPreviewSvg({
            title: filePath.split(/[\\/]/).pop() ?? "IMAGE",
            subtitle: `${width}x${height} source plate`,
            accent: "#3B82F6",
            badge: "IMG IN",
            seed: `${ctx.cacheKey}:img:${filePath}`,
            aspect: height > width ? "9:16" : "16:9",
          }),
        },
      });
      return {
        outputs: { video: videoArtifact, audio: audioArtifact, image: imageArtifact },
        costUsd: 0,
      };
    },
  },

  // 27. input.csv_batch
  {
    type: "input.csv_batch",
    version: "1.0.0",
    category: "input",
    labelEn: "CSV Batch Table",
    labelZh: "CSV 批量数据表",
    descriptionEn: "Parse inline CSV rows into a structured table for batch matrix fan-out.",
    descriptionZh: "解析内嵌或外部 CSV 表格为结构化数据行，驱动多规格矩阵批量生成。",
    estimatedCostUsd: 0,
    inputs: [],
    outputs: [
      { id: "table", labelEn: "Table Rows", labelZh: "数据表", type: "table" },
      { id: "firstRow", labelEn: "Active Row JSON", labelZh: "当前行 JSON", type: "json" },
    ],
    params: [
      {
        key: "csv",
        labelEn: "CSV Data",
        labelZh: "CSV 内容",
        type: "csv",
        defaultValue:
          "sku,product,benefit,price\nNR-01,AeroBrew Titanium Kettle,Boils in 45s with exact pour control,$89\nNR-02,LumenDesk Task Lamp,CRI 98 flicker-free cinema key light,$129\nNR-03,PulsePod Pocket Mic,32-bit float wireless studio audio,$149",
      },
    ],
    async execute(ctx): Promise<NodeExecutionOutput> {
      const csv = strParam(ctx.params, "csv", "");
      const rows = ctx.batchRow ? [ctx.batchRow as Record<string, string>] : parseCsvRows(csv);
      const active = ctx.batchRow ?? rows[0] ?? {};
      return {
        outputs: {
          table: makeArtifact({
            type: "table",
            mimeType: "application/json",
            data: rows,
            text: JSON.stringify(rows, null, 2),
            preview: {
              kind: "table",
              summary: `${rows.length} rows · ${Object.keys(active).length} columns`,
              badge: `${rows.length} ROWS`,
              rowsPreview: rows.slice(0, 4),
            },
          }),
          firstRow: makeArtifact({
            type: "json",
            mimeType: "application/json",
            data: active,
            text: JSON.stringify(active, null, 2),
            preview: {
              kind: "json",
              summary: `Row: ${Object.values(active).slice(0, 2).join(" · ") || "empty"}`,
              badge: "ROW",
            },
          }),
        },
        costUsd: 0,
      };
    },
  },

  // 28. data.json_map
  {
    type: "data.json_map",
    version: "1.0.0",
    category: "data_flow",
    labelEn: "JSON Field Map",
    labelZh: "JSON 字段映射抽取",
    descriptionEn: "Extract a dot-path field from JSON or map array records into a clean payload.",
    descriptionZh: "按点路径提取 JSON 字段或对数组记录进行结构映射。",
    estimatedCostUsd: 0,
    inputs: [{ id: "data", labelEn: "JSON / Table", labelZh: "JSON/数据表", type: "json", required: true }],
    outputs: [
      { id: "json", labelEn: "Mapped JSON", labelZh: "映射结果 JSON", type: "json" },
      { id: "text", labelEn: "Stringified Text", labelZh: "文本值", type: "text" },
    ],
    params: [
      { key: "path", labelEn: "Dot Path", labelZh: "提取路径", type: "string", defaultValue: "" },
      { key: "pickFields", labelEn: "Pick Fields (comma-sep)", labelZh: "保留字段(逗号分隔)", type: "string", defaultValue: "" },
    ],
    async execute(ctx): Promise<NodeExecutionOutput> {
      const path = strParam(ctx.params, "path", "").trim();
      const pickFields = strParam(ctx.params, "pickFields", "")
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      const raw = ctx.inputs.data?.data ?? {};
      let mapped = path ? readField(raw, path) : raw;

      if (pickFields.length > 0) {
        const pickOne = (obj: unknown) => {
          if (!obj || typeof obj !== "object") return obj;
          const out: Record<string, unknown> = {};
          for (const key of pickFields) {
            out[key] = (obj as Record<string, unknown>)[key];
          }
          return out;
        };
        mapped = Array.isArray(mapped) ? mapped.map(pickOne) : pickOne(mapped);
      }

      const textVal = typeof mapped === "string" ? mapped : JSON.stringify(mapped ?? null, null, 2);
      return {
        outputs: {
          json: makeArtifact({
            type: "json",
            mimeType: "application/json",
            data: mapped ?? null,
            text: textVal,
            preview: {
              kind: "json",
              summary: path ? `Mapped .${path}` : "Mapped JSON payload",
              badge: "MAP",
              textSnippet: textVal.slice(0, 120),
            },
          }),
          text: makeArtifact({
            type: "text",
            mimeType: "text/plain",
            data: textVal,
            text: textVal,
            preview: {
              kind: "text",
              summary: `${textVal.length} chars`,
              textSnippet: textVal.slice(0, 120),
            },
          }),
        },
        costUsd: 0,
      };
    },
  },

  // 29. data.template
  {
    type: "data.template",
    version: "1.0.0",
    category: "data_flow",
    labelEn: "Text Template",
    labelZh: "模板变量渲染",
    descriptionEn: "Interpolate {{field}} variables from upstream JSON, table rows, or batch variants.",
    descriptionZh: "将上游 JSON、批量数据行和文本渲染到 {{变量}} 模板中。",
    estimatedCostUsd: 0,
    inputs: [
      { id: "data", labelEn: "Variables JSON", labelZh: "变量数据", type: "any" },
      { id: "text", labelEn: "Extra Text", labelZh: "附加文本", type: "text" },
    ],
    outputs: [{ id: "text", labelEn: "Rendered Text", labelZh: "渲染文本", type: "text" }],
    params: [
      {
        key: "template",
        labelEn: "Template",
        labelZh: "模板字符串",
        type: "textarea",
        defaultValue: "Product: {{product}} ({{price}}) — Key Benefit: {{benefit}}. Style: {{style}}",
      },
    ],
    async execute(ctx): Promise<NodeExecutionOutput> {
      const tpl = strParam(ctx.params, "template", "{{text}}");
      const rawData = ctx.inputs.data?.data;
      const baseVars: Record<string, unknown> =
        Array.isArray(rawData) && rawData[0] && typeof rawData[0] === "object"
          ? { ...(rawData[0] as Record<string, unknown>) }
          : rawData && typeof rawData === "object"
            ? { ...(rawData as Record<string, unknown>) }
            : {};
      const vars: Record<string, unknown> = {
        ...baseVars,
        ...(ctx.batchRow ?? {}),
        ...(ctx.batchVariant?.overrides ?? {}),
        variant: ctx.batchVariant?.label ?? baseVars.variant ?? "default",
        text: extractArtifactText(ctx.inputs.text),
      };
      const rendered = interpolateTemplate(tpl, vars);
      return {
        outputs: {
          text: makeArtifact({
            type: "text",
            mimeType: "text/plain",
            data: rendered,
            text: rendered,
            preview: {
              kind: "text",
              summary: `Rendered · ${rendered.length} chars`,
              textSnippet: rendered.slice(0, 140),
              badge: "TEMPLATE",
            },
          }),
        },
        costUsd: 0,
      };
    },
  },

  // 30. data.merge_rows
  {
    type: "data.merge_rows",
    version: "1.0.0",
    category: "data_flow",
    labelEn: "Merge Rows",
    labelZh: "数据表合并",
    descriptionEn: "Concatenate or zip-join two table/JSON datasets into a unified table.",
    descriptionZh: "将两份表格或 JSON 数组按行拼接或按索引合并。",
    estimatedCostUsd: 0,
    inputs: [
      { id: "left", labelEn: "Table A", labelZh: "数据表 A", type: "any", required: true },
      { id: "right", labelEn: "Table B", labelZh: "数据表 B", type: "any" },
    ],
    outputs: [{ id: "table", labelEn: "Merged Table", labelZh: "合并后数据表", type: "table" }],
    params: [
      {
        key: "mode",
        labelEn: "Merge Mode",
        labelZh: "合并模式",
        type: "select",
        defaultValue: "concat",
        options: [
          { value: "concat", labelEn: "Append Rows", labelZh: "纵向追加" },
          { value: "zip", labelEn: "Zip Columns by Index", labelZh: "按行号横向合并" },
        ],
      },
    ],
    async execute(ctx): Promise<NodeExecutionOutput> {
      const mode = strParam(ctx.params, "mode", "concat");
      const toRows = (a?: ArtifactValue): Array<Record<string, unknown>> => {
        if (!a) return [];
        if (Array.isArray(a.data)) return a.data.map((r) => (r && typeof r === "object" ? (r as Record<string, unknown>) : { value: r }));
        if (a.data && typeof a.data === "object") return [a.data as Record<string, unknown>];
        return [{ value: a.data }];
      };
      const left = toRows(ctx.inputs.left);
      const right = toRows(ctx.inputs.right);
      const merged =
        mode === "zip"
          ? left.map((row, idx) => ({ ...row, ...(right[idx] ?? {}) }))
          : [...left, ...right];
      return {
        outputs: {
          table: makeArtifact({
            type: "table",
            mimeType: "application/json",
            data: merged,
            text: JSON.stringify(merged, null, 2),
            preview: {
              kind: "table",
              summary: `Merged ${merged.length} rows (${mode})`,
              badge: `${merged.length} ROWS`,
              rowsPreview: merged.slice(0, 4),
            },
          }),
        },
        costUsd: 0,
      };
    },
  },

  // 31. data.filter
  {
    type: "data.filter",
    version: "1.0.0",
    category: "data_flow",
    labelEn: "Filter Rows",
    labelZh: "条件过滤",
    descriptionEn: "Filter table/JSON rows by field equality, substring match, or numeric threshold.",
    descriptionZh: "按字段等于、包含或数值阈值筛选符合条件的数据行。",
    estimatedCostUsd: 0,
    inputs: [{ id: "table", labelEn: "Input Table", labelZh: "输入表", type: "any", required: true }],
    outputs: [{ id: "table", labelEn: "Filtered Table", labelZh: "筛选结果", type: "table" }],
    params: [
      { key: "field", labelEn: "Field Name", labelZh: "字段名", type: "string", defaultValue: "score" },
      {
        key: "operator",
        labelEn: "Operator",
        labelZh: "比较运算",
        type: "select",
        defaultValue: "gte",
        options: [
          { value: "gte", labelEn: ">=", labelZh: "大于等于" },
          { value: "lte", labelEn: "<=", labelZh: "小于等于" },
          { value: "eq", labelEn: "==", labelZh: "等于" },
          { value: "contains", labelEn: "contains", labelZh: "包含文本" },
        ],
      },
      { key: "value", labelEn: "Compare Value", labelZh: "比较值", type: "string", defaultValue: "0" },
    ],
    async execute(ctx): Promise<NodeExecutionOutput> {
      const field = strParam(ctx.params, "field", "");
      const operator = strParam(ctx.params, "operator", "gte");
      const target = strParam(ctx.params, "value", "");
      const raw = ctx.inputs.table?.data;
      const rows: Array<Record<string, unknown>> = Array.isArray(raw)
        ? (raw as Array<Record<string, unknown>>)
        : raw && typeof raw === "object"
          ? [raw as Record<string, unknown>]
          : [];
      const filtered = !field
        ? rows
        : rows.filter((r) => {
            const val = readField(r, field);
            if (operator === "gte") return Number(val) >= Number(target);
            if (operator === "lte") return Number(val) <= Number(target);
            if (operator === "contains") return String(val ?? "").toLowerCase().includes(target.toLowerCase());
            return String(val ?? "") === target;
          });
      return {
        outputs: {
          table: makeArtifact({
            type: "table",
            mimeType: "application/json",
            data: filtered,
            text: JSON.stringify(filtered, null, 2),
            preview: {
              kind: "table",
              summary: `Kept ${filtered.length}/${rows.length} rows (${field} ${operator} ${target})`,
              badge: `${filtered.length}/${rows.length}`,
              rowsPreview: filtered.slice(0, 4),
            },
          }),
        },
        costUsd: 0,
      };
    },
  },

  // 32. flow.branch_if
  {
    type: "flow.branch_if",
    version: "1.0.0",
    category: "data_flow",
    labelEn: "Branch If",
    labelZh: "条件分支 (If)",
    descriptionEn: "Route payload to True or False branch based on field comparison; skips inactive branch.",
    descriptionZh: "根据指标阈值或条件表达式将流程路由至 True/False 分支并跳过未命中支路。",
    estimatedCostUsd: 0,
    inputs: [{ id: "input", labelEn: "Payload", labelZh: "输入数据", type: "any", required: true }],
    outputs: [
      { id: "true", labelEn: "True Branch", labelZh: "满足分支", type: "any" },
      { id: "false", labelEn: "False Branch", labelZh: "不满足分支", type: "any" },
    ],
    params: [
      { key: "field", labelEn: "Field Path", labelZh: "判断字段", type: "string", defaultValue: "score" },
      {
        key: "operator",
        labelEn: "Operator",
        labelZh: "比较符",
        type: "select",
        defaultValue: "gte",
        options: [
          { value: "gte", labelEn: ">=", labelZh: "大于等于" },
          { value: "gt", labelEn: ">", labelZh: "大于" },
          { value: "lte", labelEn: "<=", labelZh: "小于等于" },
          { value: "eq", labelEn: "==", labelZh: "等于" },
          { value: "truthy", labelEn: "is truthy", labelZh: "为真" },
        ],
      },
      { key: "threshold", labelEn: "Threshold", labelZh: "阈值", type: "string", defaultValue: "75" },
    ],
    async execute(ctx): Promise<NodeExecutionOutput> {
      const payload = ctx.inputs.input;
      const field = strParam(ctx.params, "field", "score");
      const operator = strParam(ctx.params, "operator", "gte");
      const threshold = strParam(ctx.params, "threshold", "75");
      const val = field ? readField(payload?.data, field) : payload?.data;

      let passed = false;
      if (operator === "truthy") passed = Boolean(val);
      else if (operator === "eq") passed = String(val ?? "") === threshold;
      else if (operator === "gt") passed = Number(val) > Number(threshold);
      else if (operator === "lte") passed = Number(val) <= Number(threshold);
      else passed = Number(val) >= Number(threshold);

      const forwarded =
        payload ??
        makeArtifact({
          type: "json",
          mimeType: "application/json",
          data: { passed },
          preview: { kind: "json", summary: `Branch -> ${passed ? "TRUE" : "FALSE"}` },
        });

      const activePort = passed ? "true" : "false";
      return {
        outputs: {
          [activePort]: {
            ...forwarded,
            preview: {
              ...forwarded.preview,
              badge: passed ? "TRUE" : "FALSE",
            },
          },
        },
        activePorts: [activePort],
        costUsd: 0,
      };
    },
  },

  // 33. flow.switch
  {
    type: "flow.switch",
    version: "1.0.0",
    category: "data_flow",
    labelEn: "Multi-Way Switch",
    labelZh: "多路路由 (Switch)",
    descriptionEn: "Route payload to caseA, caseB, or default output based on a selector field.",
    descriptionZh: "按字段匹配值将流向分发到分支 A、分支 B 或默认出口。",
    estimatedCostUsd: 0,
    inputs: [{ id: "input", labelEn: "Payload", labelZh: "输入", type: "any", required: true }],
    outputs: [
      { id: "caseA", labelEn: "Case A", labelZh: "分支 A", type: "any" },
      { id: "caseB", labelEn: "Case B", labelZh: "分支 B", type: "any" },
      { id: "default", labelEn: "Default", labelZh: "默认分支", type: "any" },
    ],
    params: [
      { key: "field", labelEn: "Selector Field", labelZh: "路由字段", type: "string", defaultValue: "platform" },
      { key: "matchA", labelEn: "Case A Match", labelZh: "分支 A 匹配值", type: "string", defaultValue: "youtube" },
      { key: "matchB", labelEn: "Case B Match", labelZh: "分支 B 匹配值", type: "string", defaultValue: "tiktok" },
    ],
    async execute(ctx): Promise<NodeExecutionOutput> {
      const payload = ctx.inputs.input;
      const field = strParam(ctx.params, "field", "platform");
      const matchA = strParam(ctx.params, "matchA", "youtube");
      const matchB = strParam(ctx.params, "matchB", "tiktok");
      const actual = String(readField(payload?.data, field) ?? "");
      const activePort = actual === matchA ? "caseA" : actual === matchB ? "caseB" : "default";
      const forwarded =
        payload ??
        makeArtifact({
          type: "json",
          mimeType: "application/json",
          data: { route: activePort },
          preview: { kind: "json", summary: `Switch -> ${activePort}` },
        });
      return {
        outputs: { [activePort]: forwarded },
        activePorts: [activePort],
        costUsd: 0,
      };
    },
  },

  // 34. flow.merge
  {
    type: "flow.merge",
    version: "1.0.0",
    category: "data_flow",
    labelEn: "Flow Merge",
    labelZh: "多支路汇聚",
    descriptionEn: "Converge parallel or conditional branches into a single unified output.",
    descriptionZh: "将多条并行或条件支路的产物汇总为单一继续流。",
    estimatedCostUsd: 0,
    inputs: [
      { id: "inA", labelEn: "Branch A", labelZh: "输入 A", type: "any" },
      { id: "inB", labelEn: "Branch B", labelZh: "输入 B", type: "any" },
      { id: "inC", labelEn: "Branch C", labelZh: "输入 C", type: "any" },
    ],
    outputs: [{ id: "out", labelEn: "Merged Output", labelZh: "汇聚输出", type: "any" }],
    params: [
      {
        key: "strategy",
        labelEn: "Merge Strategy",
        labelZh: "汇聚策略",
        type: "select",
        defaultValue: "bundle",
        options: [
          { value: "bundle", labelEn: "Bundle All Present", labelZh: "打包所有非空输入" },
          { value: "first", labelEn: "First Non-Empty", labelZh: "取首个非空分支" },
        ],
      },
    ],
    async execute(ctx): Promise<NodeExecutionOutput> {
      const strategy = strParam(ctx.params, "strategy", "bundle");
      const present = [ctx.inputs.inA, ctx.inputs.inB, ctx.inputs.inC].filter(
        (v): v is ArtifactValue => Boolean(v)
      );
      if (strategy === "first" && present[0]) {
        return { outputs: { out: present[0] }, costUsd: 0 };
      }
      const bundled = present.map((item, idx) => ({
        index: idx,
        type: item.type,
        summary: item.preview.summary,
        data: item.data,
      }));
      return {
        outputs: {
          out: makeArtifact({
            type: "json",
            mimeType: "application/json",
            data: bundled,
            text: JSON.stringify(bundled, null, 2),
            preview: {
              kind: "json",
              summary: `Merged ${present.length} inputs`,
              badge: `MERGE ×${present.length}`,
            },
          }),
        },
        costUsd: 0,
      };
    },
  },

  // 35. flow.delay
  {
    type: "flow.delay",
    version: "1.0.0",
    category: "data_flow",
    labelEn: "Rate-Limit Delay",
    labelZh: "限流延时",
    descriptionEn: "Pause execution for N milliseconds to respect BYOK API rate limits.",
    descriptionZh: "延迟指定毫秒数，保护外部 BYOK API 并发限速（dry-run 下自动缩短）。",
    estimatedCostUsd: 0,
    inputs: [{ id: "in", labelEn: "Input", labelZh: "输入", type: "any" }],
    outputs: [{ id: "out", labelEn: "Output", labelZh: "输出", type: "any" }],
    params: [
      { key: "delayMs", labelEn: "Delay (ms)", labelZh: "延时(毫秒)", type: "number", defaultValue: 250, min: 0, max: 30000, step: 50 },
    ],
    async execute(ctx): Promise<NodeExecutionOutput> {
      const requested = Math.max(0, numParam(ctx.params, "delayMs", 250));
      const actualWait = ctx.dryRun ? Math.min(requested, 10) : Math.min(requested, 30000);
      if (actualWait > 0) {
        ctx.signal?.throwIfAborted();
        await new Promise<void>((resolve, reject) => {
          const timer = setTimeout(() => {
            ctx.signal?.removeEventListener("abort", cancel);
            resolve();
          }, actualWait);
          const cancel = () => {
            clearTimeout(timer);
            reject(ctx.signal?.reason);
          };
          ctx.signal?.addEventListener("abort", cancel, { once: true });
        });
      }
      const forwarded =
        ctx.inputs.in ??
        makeArtifact({
          type: "json",
          mimeType: "application/json",
          data: { delayedMs: actualWait },
          preview: { kind: "json", summary: `Delayed ${actualWait}ms`, badge: `${actualWait}ms` },
        });
      return { outputs: { out: forwarded }, costUsd: 0 };
    },
  },

  // 36. flow.subgraph
  {
    type: "flow.subgraph",
    version: "1.0.0",
    category: "data_flow",
    labelEn: "Reusable Subgraph",
    labelZh: "可复用子图",
    descriptionEn: "Invoke an encapsulated sub-workflow DAG as a single modular node.",
    descriptionZh: "将封装好的子工作流作为单个模块化节点嵌套复用。",
    estimatedCostUsd: 0,
    inputs: [{ id: "in", labelEn: "Subgraph Input", labelZh: "子图输入", type: "any" }],
    outputs: [{ id: "out", labelEn: "Subgraph Output", labelZh: "子图输出", type: "any" }],
    params: [
      { key: "subgraphId", labelEn: "Subgraph ID", labelZh: "子图标识", type: "string", defaultValue: "caption_polish" },
      { key: "entryPort", labelEn: "Entry Port", labelZh: "入口端口", type: "string", defaultValue: "in" },
      { key: "exitPort", labelEn: "Exit Port", labelZh: "出口端口", type: "string", defaultValue: "out" },
    ],
    async execute(ctx): Promise<NodeExecutionOutput> {
      const subgraphId = strParam(ctx.params, "subgraphId", "caption_polish");
      const subDoc =
        (ctx.params.subgraphWorkflow as WorkflowDocument | undefined) ??
        ctx.subgraphs?.[subgraphId];

      if (subDoc && ctx.executeSubgraph) {
        const subOutputs = await ctx.executeSubgraph(subDoc, ctx.inputs);
        const firstOut = Object.values(subOutputs)[0];
        if (firstOut) {
          return { outputs: { out: firstOut }, costUsd: 0 };
        }
      }

      if (!ctx.dryRun) throw new Error(`Subgraph "${subgraphId}" is missing or produced no output.`);
      const forwarded =
        ctx.inputs.in ??
        makeArtifact({
          type: "json",
          mimeType: "application/json",
          data: { subgraphId, status: "pass_through" },
          preview: {
            kind: "json",
            summary: `Subgraph "${subgraphId}" preview`,
            badge: "SUBGRAPH",
          },
        });
      return { outputs: { out: forwarded }, costUsd: 0 };
    },
  },

  // 41. output.save_asset
  {
    type: "output.save_asset",
    version: "1.0.0",
    category: "output",
    labelEn: "Save Asset",
    labelZh: "导出本地文件",
    descriptionEn: "Persist final video, image, subtitle, manifest, or FCPXML to local output folder.",
    descriptionZh: "将成片、封面、字幕、分镜清单或 FCPXML 持久化保存到本地输出目录。",
    estimatedCostUsd: 0,
    inputs: [{ id: "asset", labelEn: "Asset", labelZh: "待保存产物", type: "any", required: true }],
    outputs: [{ id: "saved", labelEn: "Saved Record", labelZh: "导出回执", type: "json" }],
    params: [
      { key: "filename", labelEn: "Output Filename", labelZh: "输出文件名", type: "string", defaultValue: "nodereel-output.json" },
    ],
    async execute(ctx): Promise<NodeExecutionOutput> {
      const asset = ctx.inputs.asset;
      const requested = strParam(ctx.params, "filename", "nodereel-output.json");
      const ext = asset && assetExtension(asset);
      const filename = requested === "nodereel-output.json" && ext ? `nodereel-output.${ext}` : requested;
      const mimeType = asset?.mimeType ?? "application/json";
      let filePath: string | undefined;
      let byteSize = asset?.byteSize ?? 0;
      if (!ctx.dryRun) {
        if (!asset || !ctx.artifactWriter) throw new Error("A local writer and a verified asset are required.");
        const content = assetContent(asset, false);
        const mediaExtension = /\.(mp4|mov|mkv|webm|wav|mp3|m4a|aac|flac|png|jpe?g|webp|gif|zip)$/i.exec(filename)?.[1];
        if (mediaExtension && (!asset.filePath || mediaExtension.toLowerCase().replace("jpeg", "jpg") !== ext?.replace("jpeg", "jpg"))) {
          throw new Error(`Cannot save this asset as .${mediaExtension}. Choose its original format or convert it first.`);
        }
        ctx.reportProgress(15, "Writing file");
        const written = await ctx.artifactWriter.saveAsset(filename, content, mimeType, ctx.cacheKey, ctx.signal);
        ctx.reportProgress(90, "File saved");
        filePath = written.filePath;
        byteSize = written.byteSize;
      }
      const record = {
        filename,
        filePath,
        mimeType,
        byteSize,
        sourceType: asset?.type ?? "any",
        persistedToDisk: Boolean(!ctx.dryRun && ctx.artifactWriter),
      };
      return {
        outputs: {
          saved: makeArtifact({
            type: "json",
            mimeType: "application/json",
            filePath,
            byteSize,
            data: record,
            text: JSON.stringify(record, null, 2),
            preview: {
              kind: "bundle",
              summary: `${filePath ? "Saved" : "Preview"} ${filename} (${Math.max(1, Math.round(byteSize / 1024))} KB)`,
              badge: filePath ? "SAVED" : "PREVIEW",
            },
          }),
        },
        costUsd: 0,
      };
    },
  },

  // 42. output.zip_bundle
  {
    type: "output.zip_bundle",
    version: "1.1.0",
    category: "output",
    labelEn: "Export ZIP Bundle",
    labelZh: "打包 ZIP 交付物",
    descriptionEn: "Package original media bytes, subtitles, manifests and FCPXML into one ZIP archive.",
    descriptionZh: "将多份产物（字幕、FCPXML、shot-manifest、报告等）打包为单个 ZIP 交付包。",
    estimatedCostUsd: 0,
    inputs: [
      { id: "assets", labelEn: "Assets", labelZh: "打包素材列表", type: "any", multiple: true, required: true },
      { id: "manifest", labelEn: "Manifest / Timeline", labelZh: "时间线/清单(可选)", type: "any" },
    ],
    outputs: [{ id: "bundle", labelEn: "ZIP Bundle", labelZh: "ZIP 交付包", type: "json" }],
    params: [
      { key: "entryNames", labelEn: "File names in wire order, separated by commas", labelZh: "按连线顺序填写文件名，用逗号分隔", type: "string", defaultValue: "" },
      { key: "bundleName", labelEn: "Archive Name", labelZh: "压缩包文件名", type: "string", defaultValue: "nodereel-deliverable.zip" },
    ],
    async execute(ctx): Promise<NodeExecutionOutput> {
      const bundleName = strParam(ctx.params, "bundleName", "nodereel-deliverable.zip");
      const allAssets = [...(ctx.inputLists.assets ?? []), ...(ctx.inputLists.manifest ?? [])];
      const rawNames = strParam(ctx.params, "entryNames", "").trim();
      const names = rawNames ? rawNames.split(",").map(s => s.trim()) : [];
      if (rawNames && (names.length !== allAssets.length ||
          new Set(names.map(s => s.toLowerCase())).size !== names.length)) {
        throw new Error("Give every connected asset a unique filename. Put the manifest last.");
      }
      const entries = allAssets.map((asset, index) => {
        const ext = assetExtension(asset);
        const name = names[index] ?? `artifact_${String(index + 1).padStart(2, "0")}.${ext}`;
        const srt = asset.type === "text" && asset.text?.includes("-->") && /\.srt$/i.test(name);
        if (!/^[\p{L}\p{N}_-][\p{L}\p{N}._-]{0,159}$/u.test(name) ||
            (!srt && !name.toLowerCase().endsWith("." + ext))) {
          throw new Error(`Choose a filename ending in .${ext} for asset ${index + 1}.`);
        }
        let content = assetContent(asset, ctx.dryRun);
        if (rawNames && asset.type === "timeline" && !ctx.dryRun) {
          // Keep a packaged shot list portable without changing the working copy.
          const manifest = structuredClone(asset.data) as { shots?: Array<{ source_uri: string }> };
          if (Array.isArray(manifest?.shots)) {
            for (const shot of manifest.shots) {
              const source = allAssets.findIndex(a => a.filePath && a.filePath === shot.source_uri);
              if (source < 0) throw new Error("Connect each shot's source file before packaging a named manifest.");
              shot.source_uri = names[source]!;
            }
            content = JSON.stringify(manifest, null, 2);
          }
        }
        return { name, content };
      });
      let filePath: string | undefined;
      let byteSize = allAssets.reduce((sum, a) => sum + a.byteSize, 0);
      if (!ctx.dryRun) {
        if (!ctx.artifactWriter || entries.length === 0) throw new Error("A local writer and at least one asset are required.");
        ctx.reportProgress(10, "Packing files");
        const created = await ctx.artifactWriter.createZipBundle(bundleName, entries, ctx.cacheKey, ctx.signal);
        ctx.reportProgress(90, "Archive saved");
        filePath = created.filePath;
        byteSize = created.byteSize;
      }
      const payload = {
        bundleName,
        filePath,
        entryCount: entries.length,
        entries: entries.map((e) => e.name),
        byteSize,
        persistedToDisk: Boolean(!ctx.dryRun && ctx.artifactWriter),
      };
      return {
        outputs: {
          bundle: makeArtifact({
            type: "json",
            mimeType: "application/zip",
            filePath,
            byteSize,
            data: payload,
            text: JSON.stringify(payload, null, 2),
            preview: {
              kind: "bundle",
              summary: `ZIP ${bundleName} (${entries.length} files · ${Math.max(1, Math.round(byteSize / 1024))} KB)`,
              badge: `ZIP · ${entries.length}`,
            },
          }),
        },
        costUsd: 0,
      };
    },
  },
];
