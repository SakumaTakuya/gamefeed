import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";

/**
 * `/` の絵（run#A.14 の「固定の 1 枚」）。`og:image` は絶対 URL でないと読まれないので、
 * 本番のホスト名が分かるビルド（Vercel が `VERCEL_PROJECT_PRODUCTION_URL` を渡す）でだけ入れる。
 * 共有リンク（/r/、/g/、/t/）は API が目印の間ごと差し替えるので、ここで入れた値は `/` にだけ効く
 */
function fixedOgImage(host: string | undefined): Plugin {
  return {
    name: "gf-fixed-og-image",
    transformIndexHtml(html) {
      if (!host || !/^[a-z0-9.-]+$/i.test(host)) return html;
      const tags = `<meta property="og:url" content="https://${host}/" />\n    <meta property="og:image" content="https://${host}/og.png" />\n    `;
      return html.replace("<!--/gf:head-->", `${tags}<!--/gf:head-->`);
    },
  };
}

export default defineConfig({
  plugins: [react(), fixedOgImage(process.env.VERCEL_PROJECT_PRODUCTION_URL)],
  build: {
    // 書体は小さくても data: の URL に埋め込まない。アプリの CSP（se#A.6）は data: の書体を通さない。
    // 書体以外は Vite の既定（undefined を返す）
    assetsInlineLimit: (file) => (/\.woff2?$/.test(file) ? false : undefined),
  },
  server: {
    // ローカルでは apps/api（:3000）に /api を流す
    proxy: { "/api": "http://localhost:3000" },
  },
});
