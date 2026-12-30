import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

const demo = "preflight-demo.html";
const homepage = "https://xixihhhh.github.io/nodereel/";
const read = (path: string) => readFileSync(path, "utf8");

it("ships the bilingual overview and matching structured data without client rendering", () => {
  for (const entry of ["web/index.html", "docs/index.html"]) {
    const html = read(entry);
    const body = html.split("<body>")[1]!.split("</body>")[0]!.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "");
    const text = body.replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();
    expect(text.length).toBeGreaterThanOrEqual(800);
    expect(body).toContain("<h1>NodeReel</h1>");
    expect(body).toContain('lang="zh-CN"');
    expect(body).toContain(`href="./${demo}"`);
    const ld = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)]
      .map(match => JSON.parse(match[1]!));
    const app = ld.find(data => data["@type"] === "SoftwareApplication");
    expect(app).toMatchObject({ "@context": "https://schema.org", name: "NodeReel", url: homepage });
    expect(app.description).toMatch(/[\u4e00-\u9fff]/);
    const faq = ld.find(data => data["@type"] === "FAQPage");
    expect(faq.mainEntity.length).toBeGreaterThanOrEqual(4);
    for (const question of faq.mainEntity) {
      expect(text).toContain(question.name);
      expect(text).toContain(question.acceptedAnswer.text);
    }
  }
});

it("links the standalone demo from both guides and precaches it separately", () => {
  for (const file of ["README.md", "README.zh-CN.md", "docs/sitemap.xml", "docs/llms.txt"]) {
    expect(read(file)).toContain(homepage + demo);
  }
  expect(read("docs/sw.js")).toContain("./" + demo);
  const html = read("docs/" + demo);
  expect(html.split("</head>")[0]).toContain('<script type="module" blocking="render">');
  expect(html).toContain('type="range"');
  expect(html).toContain("serviceWorker");
  expect(html).not.toMatch(/<script[^>]+src=|<link rel="stylesheet"|["']\.\/src\//);
});

it("keeps strictly self-referencing canonical URLs across every published HTML page", () => {
  const indexCanonical = read("docs/index.html").match(/<link rel="canonical" href="([^"]+)"/)?.[1];
  expect(indexCanonical).toBe(homepage);
  const demoCanonical = read("docs/" + demo).match(/<link rel="canonical" href="([^"]+)"/)?.[1];
  expect(demoCanonical).toBe(homepage + demo);
  const notFoundHtml = read("docs/404.html");
  expect(notFoundHtml).not.toMatch(/<link rel="canonical"/);
});
