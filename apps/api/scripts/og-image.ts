// 共有リンクの「固定の 1 枚」（run#A.14）を作る。表紙（hd#A.4）と同じ色・書体の、1200 × 630 の PNG。
// 使い方: PLAYWRIGHT_BROWSERS_PATH=… pnpm --filter @gamefeed/api og-image
// 出力は apps/web/public/og.png（コミットする）。絵を変えたいときだけ走らせる。
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const require = createRequire(new URL("../../web/package.json", import.meta.url));
const woff2 = (family: string, subset: string, weight: number): string =>
  readFileSync(
    require.resolve(`@fontsource/${family}/files/${family}-${subset}-${weight}-normal.woff2`),
  ).toString("base64");
const face = (name: string, family: string, weight: number): string =>
  `@font-face { font-family: "${name}"; font-weight: ${weight}; src: url(data:font/woff2;base64,${woff2(family, "latin", weight)}) format("woff2"); unicode-range: U+0000-00FF; }
@font-face { font-family: "${name}"; font-weight: ${weight}; src: url(data:font/woff2;base64,${woff2(family, "japanese", weight)}) format("woff2"); }`;
const out = fileURLToPath(new URL("../../web/public/og.png", import.meta.url));

// 色と形は apps/web/src/run/channel.css のゴールデンの組（--tel / --hot / --ray-a / --ray-b）と、表紙の題字・赤い帯の札
const html = `<!doctype html><meta charset="utf-8"><style>
${face("Dela Gothic One", "dela-gothic-one", 400)}
${face("Zen Kaku Gothic New", "zen-kaku-gothic-new", 900)}
html, body { margin: 0; }
body { width: 1200px; height: 630px; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 44px;
  overflow: hidden; background: repeating-conic-gradient(from 0deg at 50% 46%, #15153a 0 9deg, #1e1e52 9deg 18deg); }
.title { font-family: "Dela Gothic One", sans-serif; font-size: 168px; line-height: 1.1; color: #ffe600;
  -webkit-text-stroke: 26px #000; paint-order: stroke fill; text-shadow: 12px 12px 0 #e6002d; transform: rotate(-3deg); }
.tag { font-family: "Zen Kaku Gothic New", sans-serif; font-weight: 900; font-size: 52px; color: #fff; background: #e6002d;
  padding: 8px 64px; transform: skewX(-8deg); }
</style><div class="title">GameFeed</div><div class="tag">エンドレス</div>`;

const browser = await chromium.launch();
try {
  const page = await browser.newPage({
    viewport: { width: 1200, height: 630 },
    deviceScaleFactor: 1,
  });
  await page.setContent(html);
  // 書体が読み込まれるまで待つ（式は文字列で渡す。この束には DOM の型が無い）
  await page.evaluate("document.fonts.ready");
  writeFileSync(out, await page.screenshot({ type: "png" }));
} finally {
  await browser.close();
}
console.log(`wrote ${out}`);
