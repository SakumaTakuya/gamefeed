// アプリの画面を本番と同じヘッダー（se#A.6）で実ブラウザに開き、CSP の違反が 1 件も出ないことを確かめる（R-se.A6-1 の e2e）。
// CI では回さない（手元で実行する）。DATABASE_URL の DB は作り直す（integration テストと同じ、捨ててよい DB を渡す）。
//
//   VITE_GAMES_ORIGIN=http://localhost:5301 pnpm --filter @gamefeed/web build
//   DATABASE_URL=postgresql://… pnpm --filter @gamefeed/api csp:e2e
//
// :5300 は Vercel の代わり（静的ファイルは vercel-config.ts のヘッダー、関数に回すパスは本物の app）。:5301 は本物の配信 Worker。
// Google の画面だけ差し替える。
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { extname } from "node:path";
import { fileURLToPath } from "node:url";
import { testUtils } from "better-auth/plugins";
import { type BrowserContext, chromium, type Page } from "playwright";
import worker from "../../../games/src/index.ts";
import { vercelConfig } from "../../scripts/vercel-config.ts";
import { createApp } from "../../src/app.ts";
import { createAuth } from "../../src/auth.ts";
import { createDb, migrateDb, resetDb } from "../../src/db/client.ts";
import * as s from "../../src/db/schema.ts";

const APP = "http://127.0.0.1:5300";
const GAMES = "http://localhost:5301";
const CALLBACK = "http://127.0.0.1:5302/callback";
const WAIT_MS = 10_000;
const SECRET = "test-secret-".repeat(4);
const PUBLIC = "01M782MV00TMYMTHTGG5C6KS3A";
const DRAFT = "01M782MV00TMYMTHTGG5C6KS3B";

const root = fileURLToPath(new URL("../../../../", import.meta.url));
const dist = `${root}apps/web/dist`;
const indexHtml = readFileSync(`${dist}/index.html`, "utf8");
// 仕様の下限（3 秒）まで短くして、結果の画面まで早く進める
const game = readFileSync(`${root}fixtures/games/samples/catch.html`, "utf8").replace(
  'name="gf:duration" content="420"',
  'name="gf:duration" content="180"',
);
const hash = createHash("sha256").update(game).digest("hex");

// --- DB と app ---
const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL を設定してください（中身は消える）");
const { db, close } = createDb(url, { max: 4 });
await resetDb(db);
await migrateDb(db);
const auth = createAuth({
  baseURL: APP,
  secret: SECRET,
  db,
  google: { clientId: "client", clientSecret: "secret" },
  extraPlugins: [testUtils()],
});
const webp = Buffer.from("UklGRhoAAABXRUJQVlA4TA0AAAAvAAAAEAcQERGIiP4HAA==", "base64");
const app = createApp({
  auth,
  baseURL: APP,
  publish: { db, appOrigin: APP, now: () => new Date() },
  gamesSigningSecret: SECRET,
  thumbs: { getThumb: async () => new Uint8Array(webp) },
  spaIndexHtml: indexHtml,
  gamesOrigin: GAMES,
});
const helpers = (
  (await auth.$context) as unknown as {
    test: {
      createUser(u: object): { id: string };
      saveUser(u: object): Promise<unknown>;
      login(o: { userId: string }): Promise<{ cookies: { name: string; value: string }[] }>;
    };
  }
).test;
const user = helpers.createUser({ email: "a@example.test", name: "a" });
await helpers.saveUser(user);
const { cookies } = await helpers.login({ userId: user.id });
await db.insert(s.users).values({ id: user.id, handle: "author" });
await db.insert(s.games).values({
  hash,
  size: game.length,
  r2Key: `games/${hash}.html`,
  meta: {
    title: "ほしキャッチ",
    verb: "うけとめろ！",
    input: "drag",
    duration_frames: 180,
    target: 10,
    deterministic: true,
    warnings: [],
  },
});
const post = {
  userId: user.id,
  gameHash: hash,
  title: "ほしキャッチ",
  prompt: "",
  depth: 0,
  calibration: "calibrated" as const,
};
await db.insert(s.posts).values([
  {
    ...post,
    id: PUBLIC,
    treeId: PUBLIC,
    thumbKey: `thumbs/${PUBLIC}.webp`,
    baseStatus: "public",
    publishedAt: new Date(),
  },
  { ...post, id: DRAFT, treeId: DRAFT, calibration: "uncalibrated", baseStatus: "draft" },
]);
const scores = Array.from({ length: 20 }, (_, i) => i);
await db.insert(s.postStats).values({ postId: PUBLIC, n: scores.length, scores });

// --- サーバ ---
const config = vercelConfig({ VITE_GAMES_ORIGIN: GAMES });
const match = (source: string, path: string) => new RegExp(`^${source}$`).test(path);
const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".png": "image/png",
};
async function toRequest(req: IncomingMessage, origin: string): Promise<Request> {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  return new Request(`${origin}${req.url}`, {
    method: req.method ?? "GET",
    headers: req.headers as Record<string, string>,
    ...(chunks.length > 0 ? { body: Buffer.concat(chunks) } : {}),
  });
}
async function send(res: ServerResponse, r: Response): Promise<void> {
  const cookie = r.headers.getSetCookie();
  res.writeHead(r.status, {
    ...Object.fromEntries(r.headers),
    ...(cookie.length > 0 ? { "set-cookie": cookie } : {}),
  });
  res.end(Buffer.from(await r.arrayBuffer()));
}
const appServer = createServer(async (req, res) => {
  const path = new URL(req.url ?? "/", APP).pathname;
  const headers = Object.fromEntries(
    config.headers
      .filter((r) => match(r.source, path))
      .flatMap((r) => r.headers.map((h) => [h.key, h.value] as const)),
  );
  if (path !== "/" && !path.includes("..")) {
    try {
      const body = readFileSync(`${dist}${path}`);
      res.writeHead(200, { ...headers, "content-type": TYPES[extname(path)] ?? "text/plain" });
      return res.end(body);
    } catch {}
  }
  const to = config.rewrites.find((r) => match(r.source, path))?.destination;
  if (to === "/api") return send(res, await app.fetch(await toRequest(req, APP)));
  res.writeHead(200, { ...headers, "content-type": "text/html; charset=utf-8" });
  res.end(indexHtml);
}).listen(5300, "127.0.0.1");
const gamesServer = createServer(async (req, res) => {
  const env = {
    APP_ORIGIN: APP,
    GAMES_SIGNING_SECRET: SECRET,
    SERVE: {
      get: async (key: string) =>
        JSON.stringify({ hash, status: key === `serve:${DRAFT}` ? "draft" : "ok" }),
    },
    GAMES: { get: async () => ({ text: async () => game }) },
  };
  await send(res, await worker.fetch(await toRequest(req, GAMES), env as never));
}).listen(5301);
const callback = createServer((_req, res) => res.end("ok")).listen(5302, "127.0.0.1");

// --- ブラウザ ---
let failed = 0;
const browser = await chromium.launch();
async function screen(
  name: string,
  context: BrowserContext,
  path: string,
  act: (page: Page) => Promise<unknown>,
): Promise<void> {
  const page = await context.newPage();
  const problems: string[] = [];
  page.on("console", (m) => {
    // ブラウザは止めたものをコンソールに出す（iframe の中のものも届く）
    if (/content security policy|refused to/i.test(m.text())) problems.push(m.text());
  });
  page.on("pageerror", (e) => problems.push(`例外: ${e.message}`));
  try {
    const res = await page.goto(`${APP}${path}`);
    const csp = res?.headers()["content-security-policy"] ?? "";
    if (!csp.includes(`frame-src ${GAMES};`)) problems.push(`CSP が無い: ${csp}`);
    await act(page);
  } catch (e) {
    problems.push(`操作が終わらない: ${String(e).split("\n")[0]}`);
  }
  if (process.env.CSP_E2E_OUT) {
    await page.screenshot({ path: `${process.env.CSP_E2E_OUT}/${name}.png` }).catch(() => {});
  }
  if (problems.length > 0) failed++;
  console.log(`${problems.length === 0 ? "PASS" : "FAIL"} ${name} ${path.split("?")[0]}`);
  for (const p of problems) console.log(`    ${p}`);
  await page.close();
}
const shows =
  (text: string | RegExp, timeout = WAIT_MS) =>
  (page: Page) =>
    page.getByText(text).first().waitFor({ timeout });
/** ゲームの iframe が本当に動いた（CSP で止まると枠が空のまま）ことは、結果の画面が出ることで見る */
const play = (start: string, timeout?: number) => async (page: Page) => {
  await page.getByText(start).first().click({ timeout: WAIT_MS });
  await shows("もう一回", timeout)(page);
};

try {
  const anonymous = await browser.newContext();
  const author = await browser.newContext();
  await author.addCookies(cookies.map((c) => ({ name: c.name, value: c.value, url: APP })));
  // Google の代わり
  for (const c of [anonymous, author]) {
    await c.route("https://accounts.google.com/**", (r) => r.fulfill({ body: "google" }));
  }

  // 認可の入口（DCR → authorize）。MCP クライアントがブラウザに開かせる URL
  const client = (await (
    await app.request("/api/auth/oauth2/register", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        client_name: "csp-e2e",
        redirect_uris: [CALLBACK],
        grant_types: ["authorization_code"],
        response_types: ["code"],
        token_endpoint_auth_method: "none",
      }),
    })
  ).json()) as { client_id: string };
  const authorize = `/api/auth/oauth2/authorize?${new URLSearchParams({
    client_id: client.client_id,
    redirect_uri: CALLBACK,
    response_type: "code",
    scope: "openid profile",
    state: "s",
    code_challenge: createHash("sha256").update("v".repeat(43)).digest("base64url"),
    code_challenge_method: "S256",
    resource: `${APP}/api/mcp`,
  })}`;

  await Promise.all([
    screen("home", anonymous, "/", shows("ほしキャッチ")),
    screen("me", author, "/me", shows("ほしキャッチ")),
    screen("me-signed-out", anonymous, "/me", shows(/Google/)),
    screen("restore", author, `/mod/restore/${PUBLIC}`, shows(/./)),
    screen("theme", anonymous, "/t/opening/2026-12-28", shows(/./)),
    screen("shared-run", anonymous, "/r/none", shows(/./)),
    screen("auth-error", anonymous, "/api/auth/error?error=x", shows(/./)),
    screen("sign-in", anonymous, authorize, async (page) => {
      await page.getByRole("button", { name: "Google でログイン" }).click();
      await page.waitForURL("https://accounts.google.com/**");
    }),
    screen("consent", author, authorize, async (page) => {
      await shows(client.client_id)(page);
      await page.getByRole("button", { name: "許可する" }).click();
      await page.waitForURL(/\/callback\?.*code=/);
    }),
  ]);
  // 遊ぶ画面は、ほかの画面と処理時間を取り合わないように 1 つずつ
  await screen("harness", anonymous, `/harness/${PUBLIC}`, (page) =>
    page.locator(`[data-harness*='"outcome":"ended"']`).waitFor({ timeout: WAIT_MS }),
  );
  await screen("game", anonymous, `/g/${PUBLIC}`, play("タップしてスタート"));
  await screen("draft", author, `/draft/${DRAFT}`, play("タップしてスタート"));
  // 入力なしなので 3 局で残機が尽きて、成績表に着く
  await screen("run", anonymous, "/endless", play("スタート", 30_000));
} finally {
  await browser.close();
  for (const server of [appServer, gamesServer, callback]) server.close();
  await close();
}
console.log(failed === 0 ? "すべての画面で違反 0 件" : `${failed} 画面で問題あり`);
process.exit(failed === 0 ? 0 : 1);
