import { parseGamesOrigin, securityHeaders } from "../src/security-headers.ts";

/**
 * Vercel のプロジェクト設定。ルートの `vercel.ts` がビルドのときの環境変数を渡して呼ぶ。
 * 固定の `vercel.json` にしないのは、CSP の `frame-src`（se#A.6）に配信オリジンを環境変数から入れるため。
 */
export function vercelConfig(env: Record<string, string | undefined>) {
  // 無いまま出すと frame-src が 'none' になり、本番でゲームが 1 本も開けない。デプロイを失敗させ、前の版を残す
  if (!parseGamesOrigin(env.VITE_GAMES_ORIGIN)) {
    throw new Error("VITE_GAMES_ORIGIN に配信オリジン（https://…）を設定してください");
  }
  return {
    installCommand: "pnpm install --frozen-lockfile",
    buildCommand: "pnpm --filter @gamefeed/web build && pnpm --filter @gamefeed/api build",
    outputDirectory: "apps/web/dist",
    regions: ["hnd1"],
    // 関数に回すパス以外（静的ファイルと SPA）。関数の応答には app.ts が同じヘッダーを付ける。
    // 下の rewrites で "/api" に回すパスを足したら、ここの除外にも足す（test/vercel-config.spec.ts）
    headers: [
      {
        source: "/((?!api$|api/|\\.well-known/|r/|g/|t/).*)",
        headers: Object.entries(securityHeaders(env.VITE_GAMES_ORIGIN)).map(([key, value]) => ({
          key,
          value,
        })),
      },
    ],
    rewrites: [
      { source: "/api/(.*)", destination: "/api" },
      { source: "/.well-known/(.*)", destination: "/api" },
      { source: "/r/(.*)", destination: "/api" },
      { source: "/g/(.*)", destination: "/api" },
      { source: "/t/(.*)", destination: "/api" },
      { source: "/((?!api/).*)", destination: "/index.html" },
    ],
  };
}
