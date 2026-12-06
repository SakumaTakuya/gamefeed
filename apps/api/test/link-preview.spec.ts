/**
 * 共有リンクのプレビュー（run#A.14）の、HTML を組み立てる部分。R-run.A14-8。
 * DB を引く部分は integration/link-preview.spec.ts。
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_PREVIEW,
  HEAD_CLOSE,
  HEAD_OPEN,
  headTags,
  type LinkPreview,
  renderIndex,
} from "../src/link-preview.ts";

const ORIGIN = "https://app.example.test";
const TEMPLATE = `<!doctype html><html lang="ja"><head><meta charset="UTF-8" />
${HEAD_OPEN}<title>GameFeed</title>${HEAD_CLOSE}
<script type="module" src="/assets/index-abc.js"></script></head><body><div id="root"></div></body></html>`;

const run: LinkPreview = {
  title: "エンドレス ドリル 23 本（総合 偏差値 52.3）",
  description: "同じ山札で挑戦する",
  image: "/og.png",
  card: "summary_large_image",
};

describe("headTags（run#A.14 リンクのプレビュー）", () => {
  it("R-run.A14-8 題・説明・絵・カードの種類・リンクを、絶対 URL で出す", () => {
    const tags = headTags(run, { origin: ORIGIN, path: "/r/01JABCDEFGHJKMNPQRSTVWXYZ0" });
    expect(tags).toContain("<title>エンドレス ドリル 23 本（総合 偏差値 52.3） - GameFeed</title>");
    expect(tags).toContain(
      '<meta property="og:title" content="エンドレス ドリル 23 本（総合 偏差値 52.3）">',
    );
    expect(tags).toContain('<meta property="og:description" content="同じ山札で挑戦する">');
    expect(tags).toContain('<meta name="description" content="同じ山札で挑戦する">');
    expect(tags).toContain(`<meta property="og:image" content="${ORIGIN}/og.png">`);
    expect(tags).toContain('<meta name="twitter:card" content="summary_large_image">');
    expect(tags).toContain(
      `<meta property="og:url" content="${ORIGIN}/r/01JABCDEFGHJKMNPQRSTVWXYZ0">`,
    );
  });

  it("既定の値は、題に「 - GameFeed」を重ねない", () => {
    const tags = headTags(DEFAULT_PREVIEW, { origin: ORIGIN, path: "/" });
    expect(tags).toContain("<title>GameFeed</title>");
    expect(tags).toContain('<meta property="og:title" content="GameFeed">');
  });

  it("R-run.A14-8 題と説明は HTML として解釈されない（\" < > & ' を文字にする）", () => {
    const evil: LinkPreview = {
      ...run,
      title: `"><script>alert(1)</script><meta content="`,
      description: `a & b <img src=x onerror='x'>`,
    };
    const tags = headTags(evil, { origin: ORIGIN, path: "/g/x" });
    expect(tags).not.toContain("<script>");
    expect(tags).not.toContain("<img");
    expect(tags).not.toMatch(/content="[^"]*"[^>\s/]/);
    expect(tags).toContain("&quot;&gt;&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(tags).toContain("a &amp; b &lt;img src=x onerror=&#39;x&#39;&gt;");
    // 属性の数は増えない（content が途中で閉じていない）
    expect(tags.match(/<meta /g)?.length).toBe(
      headTags(run, { origin: ORIGIN, path: "/g/x" }).match(/<meta /g)?.length,
    );
  });
});

describe("renderIndex", () => {
  it("目印の間だけを差し替え、ほかの HTML（束ねたスクリプトの名前）は変えない", () => {
    const out = renderIndex(TEMPLATE, "<title>x</title>");
    expect(out).toContain(`${HEAD_OPEN}<title>x</title>${HEAD_CLOSE}`);
    expect(out).not.toContain("<title>GameFeed</title>");
    expect(out).toContain('<script type="module" src="/assets/index-abc.js"></script>');
  });

  it("差し込む文字列の $ を置換の記号として読まない", () => {
    expect(renderIndex(TEMPLATE, "<title>$& $1 $$</title>")).toContain("<title>$& $1 $$</title>");
  });

  it("目印が無いひな形は、そのまま返す（ページは必ず開く）", () => {
    const bare = "<!doctype html><html><head><title>GameFeed</title></head><body></body></html>";
    expect(renderIndex(bare, "<title>x</title>")).toBe(bare);
  });
});

describe("apps/web/index.html", () => {
  it("目印が 1 組あり、その間に既定の題がある（API が差し替える場所）", () => {
    const html = readFileSync(
      fileURLToPath(new URL("../../web/index.html", import.meta.url)),
      "utf8",
    );
    expect(html.split(HEAD_OPEN).length).toBe(2);
    expect(html.split(HEAD_CLOSE).length).toBe(2);
    const inner = html.slice(html.indexOf(HEAD_OPEN), html.indexOf(HEAD_CLOSE));
    expect(inner).toContain("<title>GameFeed</title>");
    expect(inner).toContain(`content="${DEFAULT_PREVIEW.description}"`);
  });
});
