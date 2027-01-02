import { describe, expect, it } from "vitest";
import { vercelConfig } from "../scripts/vercel-config.ts";
import { securityHeaders } from "../src/security-headers.ts";

const GAMES = "https://gamefeed-games.example.workers.dev";
const config = vercelConfig({ VITE_GAMES_ORIGIN: GAMES });
/** source は「/ + 正規表現の括弧」だけで書いてあるので、そのまま正規表現として読める */
const hit = (source: string, path: string) => new RegExp(`^${source}$`).test(path);
const rulesFor = (path: string) => config.headers.filter((r) => hit(r.source, path));
/** ファイルが無いときの行き先（最初に当たった rewrite） */
const destination = (path: string) =>
  config.rewrites.find((r) => hit(r.source, path))?.destination ?? null;

describe("R-5.4-6 / R-se.A6-1 静的ファイルのヘッダー（vercel.ts）", () => {
  it.each([
    "/",
    "/index.html",
    "/assets/index-abc.js",
    "/og.png",
    "/run",
    "/draft/01M782MV00TMYMTHTGG5C6KS3T",
    "/harness/01M782MV00TMYMTHTGG5C6KS3T",
    // 前方が同じだけの別のパス
    "/r",
    "/runs",
    "/games",
    "/apidocs",
  ])("%s は Vercel が付ける", (path) => {
    const rules = rulesFor(path);
    expect(rules).toHaveLength(1);
    expect(Object.fromEntries(rules[0]?.headers.map((h) => [h.key, h.value]) ?? [])).toEqual(
      securityHeaders(GAMES),
    );
    expect(destination(path)).toBe("/index.html");
  });

  // 関数は自分で付ける（integration/headers.spec.ts）。両方が付けると同じヘッダーが 2 つになる
  it.each([
    "/api",
    "/api/health",
    "/api/connect/sign-in",
    "/.well-known/oauth-protected-resource/api/mcp",
    "/r/x",
    "/g/x",
    "/t/opening/2026-12-28",
  ])("%s は関数が付けるので、Vercel は付けない", (path) => {
    expect(rulesFor(path)).toEqual([]);
    if (path !== "/api") expect(destination(path)).toBe("/api");
  });

  it.each([undefined, "", "http://games.example", "gamefeed-games.example"])(
    "VITE_GAMES_ORIGIN が無い・形式が違う（%j）なら、ビルドを止める（ゲームが開けない本番を出さない）",
    (value) => {
      expect(() => vercelConfig({ VITE_GAMES_ORIGIN: value })).toThrow("VITE_GAMES_ORIGIN");
    },
  );
});
