/**
 * アプリのオリジンのレスポンスヘッダー（se#A.6）。値はここだけに書く。
 * 付けるのは 2 か所で、1 つの応答にはどちらか片方だけが付ける:
 *
 * - 関数（/api、/.well-known、共有リンク）: app.ts
 * - 静的ファイル（SPA の HTML、assets/）: ルートの vercel.ts（scripts/vercel-config.ts）
 */

/**
 * 配信オリジン（`VITE_GAMES_ORIGIN`）をオリジンの形にそろえる。無い・形式が違うなら null。
 * 通す形は apps/web の `gameUrl` と同じ（https のオリジン。手元だけ http://localhost）
 */
export function parseGamesOrigin(value: string | undefined): string | null {
  if (!value || !URL.canParse(value)) return null;
  const url = new URL(value);
  const local = url.protocol === "http:" && url.hostname === "localhost";
  if ((url.protocol !== "https:" && !local) || url.pathname !== "/" || url.search) return null;
  return url.origin;
}

/** @param gamesOrigin iframe に入れてよいただ 1 つのオリジン。分からなければ、どこも入れさせない */
export function securityHeaders(gamesOrigin: string | undefined): Record<string, string> {
  return {
    "Content-Security-Policy": [
      "default-src 'self'",
      "script-src 'self'",
      "style-src 'self' 'unsafe-inline'",
      // se#A.6 の <r2-public> は入れない。公開バケットはまだ無く、サムネは /api/posts/{id}/thumb から配っている
      "img-src 'self' data: blob:",
      "media-src 'self' blob:",
      "connect-src 'self'",
      `frame-src ${parseGamesOrigin(gamesOrigin) ?? "'none'"}`,
      "frame-ancestors 'none'",
      "object-src 'none'",
      "base-uri 'self'",
      "form-action 'self'",
    ].join("; "),
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    "X-Content-Type-Options": "nosniff",
  };
}
