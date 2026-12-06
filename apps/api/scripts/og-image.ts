// 共有リンクの「固定の 1 枚」（run#A.14）を作る。表紙（hd#A.4）と同じ色・書体の、1200 × 630 の PNG。
// 使い方: PLAYWRIGHT_BROWSERS_PATH=… pnpm --filter @gamefeed/api og-image
// 出力は apps/web/public/og.png（コミットする）。絵を変えたいときだけ走らせる。
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const require = createRequire(new URL("../../web/package.json", import.meta.url));
const woff2 = (subset: string): string =>
  readFileSync(
    require.resolve(`@fontsource/zen-maru-gothic/files/zen-maru-gothic-${subset}-900-normal.woff2`),
  ).toString("base64");
const out = fileURLToPath(new URL("../../web/public/og.png", import.meta.url));

// 色は apps/web/src/run/drill.css の --blue / --yel / --pen と表紙の傾いた帯
const html = `<!doctype html><meta charset="utf-8"><style>
@font-face { font-family: "Zen Maru Gothic"; font-weight: 900; src: url(data:font/woff2;base64,${woff2("latin")}) format("woff2"); unicode-range: U+0000-00FF; }
@font-face { font-family: "Zen Maru Gothic"; font-weight: 900; src: url(data:font/woff2;base64,${woff2("japanese")}) format("woff2"); }
html, body { margin: 0; }
body { width: 1200px; height: 630px; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 36px;
  background: linear-gradient(160deg, #2b6fd6 0 60%, #ffd84d 60% 64%, #1f57b0 64%);
  font-family: "Zen Maru Gothic", sans-serif; font-weight: 900; }
.plate { background: #fff; color: #1d2b4f; border-radius: 28px; padding: 28px 84px; font-size: 136px; line-height: 1.1; }
.band { background: #ffd84d; color: #1d2b4f; border-radius: 99px; padding: 8px 56px; font-size: 44px; }
</style><div class="plate">GameFeed</div><div class="band">エンドレス ドリル</div>`;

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
