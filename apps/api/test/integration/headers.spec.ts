/**
 * アプリのオリジンのヘッダー（se#A.6）のうち、関数（Hono）が返す応答。
 * 静的ファイル（`/`、`/assets/*` など）の側は test/vercel-config.spec.ts。
 */
import { beforeAll, describe, expect, it } from "vitest";
import { createApp, createAppFromEnv } from "../../src/app.ts";
import { CONSENT_PAGE, createAuth, SIGN_IN_PAGE } from "../../src/auth.ts";
import { BASE, SPA_INDEX, useRunHarness } from "../helpers/run-harness.ts";

const GAMES = "https://gamefeed-games.example.workers.dev";
const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "media-src 'self' blob:",
  "connect-src 'self'",
  `frame-src ${GAMES}`,
  "frame-ancestors 'none'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
].join("; ");

function expectSecurityHeaders(res: Response, csp = CSP): void {
  expect(res.headers.get("content-security-policy")).toBe(csp);
  expect(res.headers.get("x-frame-options")).toBe("DENY");
  expect(res.headers.get("referrer-policy")).toBe("strict-origin-when-cross-origin");
  expect(res.headers.get("x-content-type-options")).toBe("nosniff");
}

describe("R-5.4-6 / R-se.A6-1 設定が足りない app の応答にも付く", () => {
  const app = createApp({ missing: ["DATABASE_URL"], spaIndexHtml: SPA_INDEX, gamesOrigin: GAMES });

  it.each([
    ["/api/health", 200],
    ["/api/auth/get-session", 503],
    [SIGN_IN_PAGE, 503],
    ["/r/x", 200],
    ["/api/none", 404],
  ])("%s → %i", async (path, status) => {
    const res = await app.request(path);
    expect(res.status).toBe(status);
    expectSecurityHeaders(res);
  });

  it("配信オリジンは環境変数 VITE_GAMES_ORIGIN から取る", async () => {
    const res = await createAppFromEnv({ VITE_GAMES_ORIGIN: GAMES }).request("/api/health");
    expectSecurityHeaders(res);
  });

  it.each([undefined, "", "gamefeed-games.example", "http://games.example", `${GAMES}/p/; x`])(
    "配信オリジンが無い・形式が違う（%j）なら、frame-src は 'none'（緩い側に倒さない）",
    async (value) => {
      const res = await createAppFromEnv({ VITE_GAMES_ORIGIN: value }).request("/api/health");
      expectSecurityHeaders(res, CSP.replace(`frame-src ${GAMES}`, "frame-src 'none'"));
    },
  );
});

const url = process.env.DATABASE_URL;
if (!url) console.warn("DATABASE_URL が未設定なので headers の integration テストを skip します");
const dbSuite = url ? describe : describe.skip;

dbSuite("R-5.4-6 / R-se.A6-1 関数が返すすべての応答に付く", () => {
  const h = useRunHarness(url as string);
  let app: ReturnType<typeof createApp>;

  beforeAll(() => {
    app = createApp({
      auth: createAuth({
        baseURL: BASE,
        secret: "test-secret-".repeat(4),
        db: h.db,
        google: { clientId: "client", clientSecret: "secret" },
      }),
      baseURL: BASE,
      publish: { db: h.db, appOrigin: BASE, now: () => new Date() },
      thumbs: {
        getThumb: async () => {
          throw new Error("R2 が読めない");
        },
      },
      spaIndexHtml: SPA_INDEX,
      gamesOrigin: GAMES,
    });
  });

  it.each([
    // ログイン・同意の画面（クリックジャッキングの相手になる）
    [SIGN_IN_PAGE, 200],
    [CONSENT_PAGE, 200],
    // Better Auth がそのまま返す応答
    ["/api/auth/get-session", 200],
    ["/api/auth/error?error=x", 200],
    ["/.well-known/oauth-authorization-server/api/auth", 200],
    // 共有リンク（SPA の HTML）、読み取り、404、MCP の 405
    ["/r/x", 200],
    ["/g/x", 200],
    ["/t/opening/2026-12-28", 200],
    ["/api/posts?order=new&limit=1", 200],
    ["/api/posts/none", 404],
    ["/api/none", 404],
    ["/api/mcp", 405],
  ])("GET %s → %i", async (path, status) => {
    const res = await app.request(path);
    expect(res.status).toBe(status);
    expectSecurityHeaders(res);
  });

  it("未認証の MCP（401）にも付き、WWW-Authenticate は残る", async () => {
    const res = await app.request("/api/mcp", { method: "POST" });
    expect(res.status).toBe(401);
    expect(res.headers.get("www-authenticate")).toContain("resource_metadata");
    expectSecurityHeaders(res);
  });

  it("ハンドラの例外（500）にも付く", async () => {
    const id = await h.seedPost({ id: "01M782MV00TMYMTHTGG5C6KS3T" });
    const res = await app.request(`/api/posts/${id}/thumb`);
    expect(res.status).toBe(500);
    expectSecurityHeaders(res);
  });

  it("ログインの開始にも付き、Better Auth の Cookie は 1 つも落ちない", async () => {
    const res = await app.request("/api/auth/sign-in/social", {
      method: "POST",
      headers: { "content-type": "application/json", origin: BASE },
      body: JSON.stringify({ provider: "google", callbackURL: "/" }),
    });
    expect(res.status).toBe(200);
    expect(res.headers.getSetCookie().length).toBeGreaterThan(0);
    expectSecurityHeaders(res);
  });
});

dbSuite("R-se.A6-1 ログイン・同意の画面はインラインスクリプトを使わない", () => {
  const h = useRunHarness(url as string);

  it.each([SIGN_IN_PAGE, CONSENT_PAGE])("%s", async (path) => {
    const html = await (await h.app.request(`${path}?client_id=c&sig=1`)).text();
    const scripts = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)];
    expect(scripts.length).toBeGreaterThan(0);
    for (const [, attrs, body] of scripts) {
      expect(body).toBe("");
      // 同じオリジンの、関数に届くパス
      const src = /\bsrc="([^"]+)"/.exec(attrs ?? "")?.[1] ?? "";
      expect(src).toMatch(/^\/api\/connect\//);
      const js = await h.app.request(src);
      expect(js.status).toBe(200);
      // nosniff なので、JavaScript の型でないと動かない
      expect(js.headers.get("content-type")).toMatch(/^text\/javascript/);
    }
    // onclick="…" の類も script-src 'self' で止まる
    expect(html).not.toMatch(/\son[a-z]+\s*=/i);
  });
});
