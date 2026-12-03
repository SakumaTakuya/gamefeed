import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react()],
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
