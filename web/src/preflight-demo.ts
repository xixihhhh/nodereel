/// <reference types="vite/client" />
import { inspectComfyWorkflow } from "../../src/engine/comfy-preflight.js";
import graph from "../../templates/podcast-chapter-cut.nodereel.json";
import { deliveries, runs } from "../proof/receipts.json";

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const labels = [...document.querySelectorAll<HTMLElement>("[data-zh]")].map(el => ({ el, en: el.textContent! }));
const url = new URL(location.href);
let zh = /^(zh|zh-cn)/i.test(url.searchParams.get("lang") || navigator.language);
const t = (en: string, cn: string) => zh ? cn : en;

function localize() {
  document.documentElement.lang = t("en", "zh-CN");
  for (const { el, en } of labels) el.textContent = t(en, el.dataset.zh!);
  $("language").textContent = t("中文", "English");
  const lang = t("en", "zh");
  $<HTMLAnchorElement>("studio").href = (url.protocol === "file:" ? "https://xixihhhh.github.io/nodereel/" : "./") + "?lang=" + lang;
  render();
}

$("language").addEventListener("click", () => {
  zh = !zh;
  if (/^https?:$/.test(url.protocol)) {
    url.searchParams.set("lang", t("en", "zh"));
    history.replaceState(null, "", url);
  }
  localize();
});

// The default offline ZIP needs no model. This separate preflight example
// intentionally depends on both a model and an example custom node.
const model = "Studio2x.pth", custom = "DemoFrameUpscale";
const prompt = {
  "1": { class_type: "LoadImage", inputs: { image: "contact-sheet.png" } },
  "2": { class_type: "UpscaleModelLoader", inputs: { model_name: model } },
  "3": { class_type: custom, inputs: { image: ["1", 0], model: ["2", 0] } },
  "4": { class_type: "SaveImage", inputs: { images: ["3", 0], filename_prefix: "NodeReel" } },
};
let hasModel = true, hasNode = true;
function check() {
  const { report } = inspectComfyWorkflow(prompt, {
    LoadImage: {}, SaveImage: {},
    UpscaleModelLoader: { input: { required: { model_name: [hasModel ? [model] : []] } } },
    ...(hasNode ? { [custom]: {} } : {}),
  });
  $("model").textContent = model;
  $("custom").textContent = custom;
  $("remove-model").textContent = hasModel ? t("Remove model", "移除模型") : t("Restore model", "恢复模型");
  $("remove-node").textContent = hasNode ? t("Remove node", "移除节点") : t("Restore node", "恢复节点");
  $("remove-model").classList.toggle("restore", !hasModel);
  $("remove-node").classList.toggle("restore", !hasNode);
  $("result").classList.toggle("blocked", !report.ready);
  $("decision").textContent = report.ready ? t("Preflight passed", "预检通过") : t("Submission blocked", "已拦截提交");
  const missing = [...report.missingModels, ...report.missingNodes].join(t(" and ", "、"));
  $("reason").textContent = report.ready
    ? t("All dependencies found. This check submits nothing.", "依赖齐全。此预检不会提交任务。")
    : t("Missing " + missing + ". Restore to pass.", "缺少 " + missing + "，请恢复后再试。");
  $("report").textContent = JSON.stringify(report, null, 2);
}
$("remove-model").onclick = () => { hasModel = !hasModel; check(); };
$("remove-node").onclick = () => { hasNode = !hasNode; check(); };

const templates = [...document.querySelectorAll<HTMLButtonElement>("#templates button")];
let selected = 1;
const size = (n: number) => n < 1000 ? n + " B" : (n / 1000).toFixed(1) + " kB";
function receipt() {
  const entry = deliveries[selected]!;
  const description = [
    t("One second of video and the source probe. The same cut also saves as master.mp4.",
      "一秒成片和素材探测信息。工作区另存同一段 master.mp4。"),
    t("Burned subtitles, a −14 LUFS target and a shot list linked to chapter.mp4.",
      "章节成片烧录字幕，响度目标为 −14 LUFS，分镜清单引用包内视频。"),
    t("Watermarked 1080 × 1920 and 1080 × 1080 exports, each with a frame sheet.",
      "带水印的 1080 × 1920 和 1080 × 1080 视频，各附一张帧接触表。"),
    t("The default bridge packages a reference and workflow offline. No server or model is needed.",
      "默认桥接模板离线打包参考图、工作流和清单，无需模型或服务。"),
  ];
  templates.forEach((button, i) => {
    const template = deliveries[i]!;
    button.setAttribute("aria-pressed", String(i === selected));
    button.title = t(template.name, template.nameZh);
    button.dataset.template = template.id;
  });
  $("zip").textContent = entry.archive;
  $("size").textContent = entry.nodes + t(" nodes", " 个节点") + " · " + size(entry.bytes);
  $("description").textContent = description[selected]!;
  $("files").replaceChildren();
  $("digests").replaceChildren();
  for (const file of [{ ...entry, name: entry.archive }, ...entry.files]) {
    const dt = document.createElement("dt"), dd = document.createElement("dd");
    dt.textContent = file.name;
    dd.textContent = file.sha256;
    $("digests").append(dt, dd);
    if (file.name === entry.archive) continue;
    const li = document.createElement("li");
    const name = document.createElement("code"), bytes = document.createElement("span");
    name.textContent = file.name;
    bytes.textContent = size(file.bytes);
    li.append(name, bytes);
    $("files").append(li);
  }
}
templates.forEach((button, i) => button.onclick = () => { selected = i; receipt(); });

// Routes are drawn from the shipped podcast graph. Transpose the flow on a
// narrow screen so labels stay readable without horizontal panning.
const layout: Record<string, [number, number, string, string]> = {
  src: [0, 1, "Source", "原素材"], trim: [1, 1, "Trim", "裁切"], srt: [1, 2, "Subtitles", "字幕输入"],
  extract: [2, 0, "Audio", "提取音频"], level: [3, 0, "Level", "响度"],
  burn: [2, 1, "Burn SRT", "烧录字幕"], master: [3, 1, "Mux", "合成"],
  save: [4, 0, "Save MP4", "保存成片"], sheet: [4, 1, "Frames", "接触表"],
  shots: [4, 2, "Shot list", "分镜清单"], saveShots: [5, 2, "Save JSON", "保存清单"],
  zip: [5, 1, "ZIP", "打包"],
};
const narrow = matchMedia("(max-width: 740px)");
const dag = document.querySelector<SVGSVGElement>("#dag")!;
function svg(tag: string, attrs: Record<string, number | string>) {
  const el = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [key, value] of Object.entries(attrs)) el.setAttribute(key, String(value));
  return el;
}
function draw(hits: Set<string>) {
  const mobile = narrow.matches;
  const step = mobile ? 78 : 174, cross = mobile ? 130 : 92;
  const w = mobile ? 110 : 128, h = mobile ? 44 : 46;
  const half = (mobile ? h : w) / 2;
  const point = (x: number, y: number) => mobile ? [y, x] : [x, y];
  const [width, height] = point(6 * step, 3.12 * cross);
  dag.setAttribute("viewBox", `0 0 ${width} ${height}`);
  dag.replaceChildren();
  const defs = svg("defs", {});
  for (const state of ["hit", "miss"]) {
    const marker = svg("marker", { id: state, class: state, markerUnits: "userSpaceOnUse",
      markerWidth: 9, markerHeight: 10, refX: 9, refY: 5, orient: "auto" });
    marker.append(svg("polygon", { points: "0,0 9,5 0,10", fill: "currentColor" }));
    defs.append(marker);
  }
  dag.append(defs);
  for (const { source, target } of graph.edges) {
    const [from, row] = layout[source]!, [to, endRow] = layout[target]!;
    const offset = from === to ? 0 : Math.sign(endRow - row) * 10;
    const x = (from + .5) * step + half, y = (row + .5) * cross + offset;
    const end = (to + .5) * step - half, bottom = (endRow + .5) * cross - offset;
    const line = (end - x) / 2;
    let d = `M${point(x, y)} C${point(x + line, y)} ${point(end - line, bottom)} ${point(end, bottom)}`;
    if (from === to) {
      const offset = (mobile ? w : h) / 2;
      const center = (from + .5) * step;
      d = `M${point(center, y + offset)} L${point(center, bottom - offset)}`;
    }
    // Route long connections around the intermediate nodes.
    if (target === "zip" && (source === "master" || source === "srt")) {
      const route = (source === "master" ? 1 : 3) * cross;
      const via = mobile ? 13 : 20;
      const inlet = bottom + (source === "master" ? -13 : 9);
      d = `M${point(x, y)} L${point(x + via, route)} ${point(end - via, route)} ${point(end, inlet)}`;
    }
    const state = hits.has(target) ? "hit" : "miss";
    dag.append(svg("path", { d, class: state, "marker-end": `url(#${state})` }));
  }
  for (const { id } of graph.nodes) {
    const [column, row, en, cn] = layout[id]!;
    const [x, y] = point((column + .5) * step, (row + .5) * cross);
    const hit = hits.has(id);
    const group = svg("g", { transform: `translate(${x} ${y})`, class: hit ? "hit" : "miss", "data-node": id });
    const text = svg("text", { x: 0, y: 1 });
    text.textContent = (hit ? "✓ " : "↻ ") + t(en, cn);
    group.append(svg("rect", { x: -w / 2, y: -h / 2, width: w, height: h, rx: 8 }), text);
    dag.append(group);
  }
}

const trim = $<HTMLInputElement>("trim");
function replay() {
  const run = runs.find(row => row.startSec === trim.valueAsNumber)!;
  const hits = new Set(run.hits);
  const current = run.startSec.toFixed(2) + t(" s", " 秒");
  $("time").textContent = current;
  trim.setAttribute("aria-valuetext", current);
  $("hits").textContent = String(hits.size);
  $("misses").textContent = String(graph.nodes.length - hits.size);
  $("explain").textContent = run.startSec === .2
    ? t("All 12 nodes hit the warm cache. Drag left to change the trim start and see which outputs need rebuilding.",
      "按原参数复跑，12 个节点全部命中缓存。向左拖动裁切起点，查看需要重算的分支。")
    : t(`0.20 s → ${current}. Cache hits fell from 12 to 2. The source clip and subtitle text stayed the same. Trim and its nine downstream nodes ran again.`,
      `0.20 秒 → ${current}。缓存命中从 12 降到 2。原素材和字幕不变，裁切及其下游 9 个节点重新运行。`);
  draw(hits);
}
trim.addEventListener("input", replay);
$("change").onclick = () => { trim.value = trim.min; replay(); };
$("reset").onclick = () => { trim.value = trim.max; replay(); };
narrow.addEventListener("change", replay);
function render() {
  document.title = t("ComfyUI preflight and Run-Diff demo", "ComfyUI 预检与运行对比") + " | NodeReel";
  document.querySelector<HTMLAnchorElement>("footer a")!.href =
    "https://github.com/xixihhhh/nodereel" + t("#readme", "/blob/main/README.zh-CN.md");
  check();
  receipt();
  replay();
}
localize();
if ("serviceWorker" in navigator && /^https?:$/.test(location.protocol) && import.meta.env.PROD) {
  void navigator.serviceWorker.register("./sw.js").catch(() => { /* The page also works without storage. */ });
}
