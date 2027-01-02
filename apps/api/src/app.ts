import { requireMcpAuth } from "@better-auth/mcp";
import { parseReportInput } from "@gamefeed/domain";
import { type Context, Hono } from "hono";
import { DEVICE_ID_HEADER, ensureActor, parseDeviceId } from "./actors.ts";
import {
  AUTH_BASE_PATH,
  type Auth,
  CONSENT_PAGE,
  createAuth,
  MCP_PATH,
  SIGN_IN_PAGE,
} from "./auth.ts";
import { recordAuthorPlay } from "./author-play.ts";
import { type ApiConfig, configFromEnv, KV_VARS } from "./config.ts";
import type { ReplayCleaner } from "./daily.ts";
import { createDb } from "./db/client.ts";
import { finishRun, readRun } from "./finish.ts";
import { createServeKv } from "./kv.ts";
import { likePost } from "./likes.ts";
import {
  DEFAULT_PREVIEW,
  headTags,
  type LinkPreview,
  postPreview,
  renderIndex,
  runPreview,
  themePreview,
} from "./link-preview.ts";
import { createMcpFetchHandler } from "./mcp.ts";
import {
  type Moderated,
  type ModerationDeps,
  POST_OPERATIONS,
  parseModerationReason,
  USER_OPERATIONS,
} from "./moderation.ts";
import { deleteDraft, listMyGames, republishGame, unpublishGame } from "./my-games.ts";
import { CONSENT_SCRIPT, consentPage, SIGN_IN_SCRIPT, signInPage } from "./pages.ts";
import { issuePlayToken } from "./play-token.ts";
import type { ThumbStorage } from "./post-publish.ts";
import {
  listNewPosts,
  parseListLimit,
  parseScoreQuery,
  readDeviation,
  readPublicPost,
  readThumbKey,
} from "./post-read.ts";
import type { PublishDeps, ToolError, ToolErrorCode } from "./publish.ts";
import { createR2Storage } from "./r2.ts";
import { reportPost } from "./reports.ts";
import { createRun, parseCreateRunInput, type RunError } from "./runs.ts";
import { securityHeaders } from "./security-headers.ts";
import { recordSinglePlay } from "./single-plays.ts";
import { readTodayTheme } from "./themes.ts";
import { deviceKindOf, parseTurn, type ReplayStorage, settleTurn } from "./turns.ts";
import { isBanned } from "./users.ts";

// REST API・Better Auth・MCP サーバはすべてこの app に載せる。
// Vercel からは /api/index.ts 経由で、ローカルは src/dev.ts から起動する。
//
// ルートの置き場所:
//   /api/health            死活
//   /api/auth/*            Better Auth（Google ログイン、OAuth 2.1 の /oauth2/*、issuer 配下の .well-known）
//   /.well-known/*         RFC 8414 / 9728 のパス挿入形（issuer・リソースにパスがあるので root にも出る）
//   /api/connect/*         ログイン・同意画面（PoC。W5 で SPA へ）
//   /api/posts/:id             公開済みの投稿を読む（匿名可。limited / public だけ。mo#A.3）
//   /api/posts/:id/deviation   今の偏差値（GET ?score=N。匿名可。校正済みでなければ null。product#5.3）
//   /api/posts/:id/like        いいね（PUT。匿名可、X-Device-Id。冪等）
//   /api/posts/:id/reports     通報の受付（POST。匿名可、X-Device-Id。mo#A.4）
//   /api/me/games              自分のゲーム一覧（GET。ログイン済みだけ。mc#A.13）
//   /api/posts/:id/unpublish   非公開にする / /republish 再公開（POST。作者だけ。mc#A.13）
//   /api/posts/:id             下書きの削除（DELETE。作者だけ。mc#A.13）
//   /api/posts/:id/play-token  下書きの試遊トークン（ログイン済みの作者だけ。se#A.5）
//   /api/moderation/posts/:id/:kind  運営の操作のうち投稿が対象（POST。MODERATOR_IDS のユーザーだけ。mo#A.7、se#A.8）
//   /api/moderation/users/:id/:kind  同じくユーザーが対象（restrict / restore / ban_user）
//   /api/runs              ランの作成（匿名可。主体は X-Device-Id。run#A.3）
//   /api/runs/:id/turns/:t 手番 t の結果を記録に足す（そのランの主体だけ。run#A.3、sc#A.2）
//   /api/runs/:id          閉じたランの成績表を読む（誰でも。返す範囲が主体で変わる。run#A.3）
//   /api/runs/:id/finish   ランを閉じて成績表を凍結する（そのランの主体だけ。run#A.3、sc#A.9）
//   /api/themes/today      今日のお題（GET。匿名可。run#A.2、A.3）
//   /api/posts/:id/plays   ゲームページの結果（sc#A.13）
//   /api/mcp               MCP エンドポイント（POST のみ。アクセストークン必須）
//   /r/:id, /g/:id, /t/:theme/:date  共有リンク。SPA の HTML に、リンクごとの題・説明・絵を入れて返す（run#A.14）
// Vercel の rewrite は scripts/vercel-config.ts。/.well-known/* も関数に流す必要がある。
// どの応答にも se#A.6 のヘッダーが付く（createApp の先頭）。静的ファイルの側は Vercel が付ける。

export interface AppDeps {
  auth: Auth;
  baseURL: string;
  /** `publish_game` が使うもの（DB・R2・KV・時計）。R2 / KV が無ければツールは `not_configured` を返す（mc#A.2） */
  publish: PublishDeps;
  /** 試遊トークンの署名鍵（se#A.5）。配信 Worker と同じ値。無ければ play-token は `not_configured` */
  gamesSigningSecret?: string;
  /** 入力ログの置き場（R2）。無ければ結果は受理するが入力ログは保存しない（dm#A.6） */
  replays?: ReplayStorage;
  /** 消した下書きの入力ログを R2 から消す側（mc#A.13）。無ければ入力ログは残す（日次ジョブは `replays/` の孤児を見ない） */
  replayCleaner?: ReplayCleaner;
  /** 静止サムネの置き場（R2）。無ければ `GET /api/posts/:id/thumb` は `not_found`（mc#A.9） */
  thumbs?: Pick<ThumbStorage, "getThumb">;
  /** 運営の `users.id`（se#A.8 の `MODERATOR_IDS`）。無い・空なら運営の操作は誰も呼べない */
  moderatorIds?: readonly string[];
  /** [0, 1) の乱数。山札の抽選（run#A.10）とランの seed に使う。既定は Math.random。テストは seed から決まるものを渡す */
  random?: () => number;
  /**
   * SPA の HTML（apps/web をビルドした index.html）。共有リンク `/r/*`・`/g/*`・`/t/*` のひな形（run#A.14）。
   * 無ければその経路は作らない（手元では Vite が SPA を配る）
   */
  spaIndexHtml?: string;
  /** 配信オリジン（`VITE_GAMES_ORIGIN`。SPA のビルドと同じ値）。CSP の `frame-src` に入る。無ければ `'none'`（se#A.6） */
  gamesOrigin?: string;
}

/**
 * ビルドのときに esbuild が埋める（scripts/build.ts の define）。テストと手元の起動では未定義。
 * 関数の実行環境から apps/web/dist は読めないので、文字列として束に入れる
 */
declare const __SPA_INDEX_HTML__: string | undefined;
const EMBEDDED_SPA_INDEX = typeof __SPA_INDEX_HTML__ === "string" ? __SPA_INDEX_HTML__ : undefined;

/** プレビューの値を読むのを待つ上限。超えたら既定の値でページを返す（遊ぶ側を待たせない） */
const PREVIEW_TIMEOUT_MS = 1500;

/**
 * 共有リンク（run#A.14）。SPA の HTML の <head> に、リンクごとの題・説明・絵を入れて返す。
 * 値が決まらない・読めないときは `/` と同じ値で、どの場合も 200 で SPA を返す（開けるかどうかは SPA と API が決める）。
 * @param lookup 設定が足りず DB が無いときは渡さない（既定の値だけを返す）
 */
function linkPreviewRoutes(
  app: Hono,
  template: string,
  o: {
    origin?: string;
    lookup?: (kind: "r" | "g" | "t", id: string) => Promise<LinkPreview | null>;
  },
): void {
  const handle = (kind: "r" | "g" | "t") => async (c: Context) => {
    const url = new URL(c.req.url);
    const id = url.pathname.slice(3).replace(/\/$/, "");
    let preview: LinkPreview | null = null;
    let failed = false;
    if (o.lookup) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        preview = await Promise.race([
          o.lookup(kind, id),
          new Promise<never>((_, reject) => {
            timer = setTimeout(() => reject(new Error("timeout")), PREVIEW_TIMEOUT_MS);
          }),
        ]);
      } catch {
        failed = true;
      } finally {
        clearTimeout(timer);
      }
    }
    const tags = headTags(preview ?? DEFAULT_PREVIEW, {
      origin: o.origin ?? url.origin,
      path: url.pathname,
    });
    return c.html(renderIndex(template, tags), 200, {
      // 値は閉じたラン・公開済みの内容から決まり、ほぼ変わらない。読めなかったときの既定の値は残さない
      "cache-control": failed ? "no-store" : "public, max-age=0, s-maxage=60",
    });
  };
  app.get("/r/*", handle("r"));
  app.get("/g/*", handle("g"));
  app.get("/t/*", handle("t"));
}

const RUN_ERROR_STATUS = {
  invalid_request: 400,
  run_not_found: 404,
  theme_not_found: 404,
  theme_closed: 409,
  no_games: 409,
} as const satisfies Record<RunError, number>;

const MODERATION_ERROR_STATUS = {
  forbidden: 403,
  not_found: 404,
  invalid_state: 409,
} as const;

const TURN_ERROR_STATUS = {
  run_not_found: 404,
  invalid_request: 400,
  out_of_order: 409,
  run_closed: 409,
  invalid_result: 422,
} as const;

/** 「作る」ページの操作（mc#A.13）。ツールの error code を HTTP の状態にする */
const ME_ERROR_STATUS: Partial<Record<ToolErrorCode, 403 | 404 | 409 | 503>> = {
  banned: 403,
  not_found: 404,
  invalid_state: 409,
  storage_failed: 503,
};

const AUTHOR_PLAY_ERROR_STATUS = {
  not_found: 404,
  stale: 409,
  invalid_request: 400,
  invalid_result: 422,
} as const;

export type AppInput = AppDeps | { missing: string[]; spaIndexHtml?: string; gamesOrigin?: string };

export function createApp(input: AppInput): Hono {
  const app = new Hono();

  // se#A.6。404・例外（500）・Better Auth や MCP がそのまま返す応答も含め、すべてに付ける
  const security = Object.entries(securityHeaders(input.gamesOrigin));
  app.use(async (c, next) => {
    await next();
    for (const [name, value] of security) c.header(name, value);
  });

  app.get("/api/health", (c) => c.json({ ok: true, service: "gamefeed-api" }));

  if ("missing" in input) {
    // 設定不足でも health は生かす（Vercel のプレビュー等）。認証系は理由付きで 503。
    const notConfigured = (c: Context) =>
      c.json({ error: "not_configured", missing: input.missing }, 503);
    for (const path of [
      `${AUTH_BASE_PATH}/*`,
      "/.well-known/*",
      "/api/connect/*",
      "/api/posts/*",
      "/api/moderation/*",
      "/api/runs",
      "/api/runs/*",
      "/api/themes/*",
      MCP_PATH,
    ]) {
      app.all(path, notConfigured);
    }
    // 設定が足りなくても、共有リンクは SPA を返す（題と絵は既定の値）
    if (input.spaIndexHtml) linkPreviewRoutes(app, input.spaIndexHtml, {});
    return app;
  }

  const { auth, baseURL, publish, gamesSigningSecret } = input;
  const random = input.random ?? Math.random;
  const moderatorIds = new Set(input.moderatorIds ?? []);
  const authHandler = (req: Request) => auth.handler(req);

  app.all(`${AUTH_BASE_PATH}/*`, (c) => authHandler(c.req.raw));
  app.get("/.well-known/*", (c) => authHandler(c.req.raw));

  if (input.spaIndexHtml) {
    linkPreviewRoutes(app, input.spaIndexHtml, {
      origin: baseURL,
      lookup: (kind, id) =>
        kind === "r"
          ? runPreview(publish.db, id)
          : kind === "t"
            ? themePreview(publish.db, `/t/${id}`)
            : postPreview(publish.db, id, input.thumbs !== undefined),
    });
  }

  app.get(SIGN_IN_PAGE, (c) => c.html(signInPage()));
  app.get(CONSENT_PAGE, (c) => c.html(consentPage()));
  for (const script of [SIGN_IN_SCRIPT, CONSENT_SCRIPT]) {
    app.get(script.path, (c) =>
      c.body(script.body, 200, {
        "content-type": "text/javascript; charset=utf-8",
        "cache-control": "no-cache",
      }),
    );
  }

  // 新しく公開されたゲーム（ホーム。hd#A.12、mo#A.3）。匿名で呼べ、セッションも端末も引かない。
  // だれが読んでも同じ内容なので、60 秒（暫定）だけ共有のキャッシュに置く
  app.get("/api/posts", async (c) => {
    const limit = parseListLimit(c.req.query("limit"));
    if (c.req.query("order") !== "new" || limit === null) {
      c.header("cache-control", "no-store");
      return c.json({ error: "invalid_request" }, 400);
    }
    const list = await listNewPosts(publish.db, limit);
    c.header("cache-control", "public, max-age=60");
    return c.json({ posts: list });
  });

  // 公開済みの投稿を読む（ゲームページ。mo#A.3、mc#A.9）。匿名で呼べ、セッションを引かない。
  // limited / public 以外は、存在しない ID も含めて理由を区別せず not_found
  app.get("/api/posts/:id", async (c) => {
    c.header("cache-control", "no-store");
    // X-Device-Id があれば、その端末がいいね済みかを返す。無い・形式外でも読める
    const deviceId = parseDeviceId(c.req.header(DEVICE_ID_HEADER));
    const post = await readPublicPost(publish.db, c.req.param("id"), deviceId);
    return post ? c.json(post) : c.json({ error: "not_found" }, 404);
  });

  // 静止サムネ（mc#A.9、sc#A.10）。匿名で呼べる。見える投稿で、本物のキーが入っているときだけ画像を返す。
  // 目印 `manual`・NULL・見えない投稿・存在しない ID は、理由を区別せず not_found
  app.get("/api/posts/:id/thumb", async (c) => {
    const key = input.thumbs ? await readThumbKey(publish.db, c.req.param("id")) : null;
    // R2 に無ければ null。読めなかった（権限、5xx、通信）は握りつぶさず 500 にする
    const webp = key ? await input.thumbs?.getThumb(key) : null;
    if (!webp) {
      c.header("cache-control", "no-store");
      return c.json({ error: "not_found" }, 404);
    }
    // 画像は作り直さない（1 投稿 1 枚）。制限された投稿のキャッシュは 1 時間で切れる（暫定）
    return new Response(webp, {
      status: 200,
      headers: {
        "content-type": "image/webp",
        "cache-control": "public, max-age=3600",
      },
    });
  });

  // ゲームページの「今の偏差値」（product#5.3、sc#A.5）。匿名で呼べ、セッションも主体も引かない。何も残さない
  app.get("/api/posts/:id/deviation", async (c) => {
    c.header("cache-control", "no-store");
    const score = parseScoreQuery(c.req.query("score"));
    if (score === null) return c.json({ error: "invalid_request" }, 400);
    const found = await readDeviation(publish.db, c.req.param("id"), score);
    return found ? c.json(found) : c.json({ error: "not_found" }, 404);
  });

  // いいね（product#3 の 5、I14）。匿名で呼べる。主体は X-Device-Id から upsert する。冪等
  app.put("/api/posts/:id/like", async (c) => {
    c.header("cache-control", "no-store");
    const deviceId = parseDeviceId(c.req.header(DEVICE_ID_HEADER));
    if (!deviceId) return c.json({ error: "invalid_device" }, 400);
    // ログイン中なら主体に user_id を結ぶ。Cookie が無ければセッションを引かない
    const session = c.req.header("cookie")
      ? await auth.api.getSession({ headers: c.req.raw.headers })
      : null;
    const ok = await likePost(
      { db: publish.db, now: publish.now },
      { postId: c.req.param("id"), deviceId, userId: session?.user.id ?? null },
    );
    return ok ? c.json({ liked: true }) : c.json({ error: "not_found" }, 404);
  });

  // 通報の受付（mo#A.4）。匿名で呼べる。主体は X-Device-Id から upsert する。2 回目は何もせず成功
  app.post("/api/posts/:id/reports", async (c) => {
    c.header("cache-control", "no-store");
    // 通報は自動制限を起こす（mo#A.4）。KV に書けない構成では制限が配信に届かないので、受け付けない
    const kv = publish.kv;
    if (!kv) return c.json({ error: "not_configured", missing: [...KV_VARS] }, 503);
    const deviceId = parseDeviceId(c.req.header(DEVICE_ID_HEADER));
    if (!deviceId) return c.json({ error: "invalid_device" }, 400);
    const report = parseReportInput(await c.req.json().catch(() => null));
    if (!report) return c.json({ error: "invalid_request" }, 400);
    // ログイン中なら主体に user_id を結ぶ（重みと、作者自身の検査に使う）
    const session = c.req.header("cookie")
      ? await auth.api.getSession({ headers: c.req.raw.headers })
      : null;
    const outcome = await reportPost(
      { db: publish.db, now: publish.now, kv },
      { postId: c.req.param("id"), deviceId, userId: session?.user.id ?? null, report },
    );
    if (outcome === "not_found") return c.json({ error: "not_found" }, 404);
    if (outcome === "invalid") return c.json({ error: "invalid" }, 400);
    return c.json({ reported: true });
  });

  // ゲームページの結果（sc#A.13）。認証なし（主体は X-Device-Id）。プレイ数に数え、最初の 3 件は分布にも入れる
  app.post("/api/posts/:id/plays", async (c) => {
    c.header("cache-control", "no-store");
    const deviceId = parseDeviceId(c.req.header(DEVICE_ID_HEADER));
    if (!deviceId) return c.json({ error: "invalid_device" }, 400);
    const body: unknown = await c.req.json().catch(() => undefined);
    const deps = {
      db: publish.db,
      now: publish.now,
      ...(input.replays ? { replays: input.replays } : {}),
    };
    // Cookie のセッションがあれば主体に利用者を結ぶ（作った人が自分のゲームを遊んだ結果の印になる）
    const session = await auth.api.getSession({ headers: c.req.raw.headers });
    const actor = await ensureActor(deps, deviceId, session?.user.id);
    const result = await recordSinglePlay(deps, {
      postId: c.req.param("id"),
      actor,
      deviceKind: deviceKindOf(c.req.header("user-agent")),
      body,
    });
    if (result.ok) return c.json(result.value);
    if (result.error === "invalid_result") {
      return c.json({ error: result.error, reason: result.reason }, 422);
    }
    return c.json({ error: result.error }, result.error === "not_found" ? 404 : 400);
  });

  // 作者の点（sc#A.12）。試遊ページの遊んだ結果を保存し、等速で 1 点以上なら作者の点を置き換える
  app.put("/api/posts/:id/author-play", async (c) => {
    c.header("cache-control", "no-store");
    const session = await auth.api.getSession({ headers: c.req.raw.headers });
    if (!session) return c.json({ error: "unauthorized" }, 401);
    const deviceId = parseDeviceId(c.req.header(DEVICE_ID_HEADER));
    if (!deviceId) return c.json({ error: "invalid_device" }, 400);
    const body: unknown = await c.req.json().catch(() => undefined);
    const deps = {
      db: publish.db,
      now: publish.now,
      ...(input.replays ? { replays: input.replays } : {}),
    };
    const actor = await ensureActor(deps, deviceId, session.user.id);
    const result = await recordAuthorPlay(deps, {
      userId: session.user.id,
      postId: c.req.param("id"),
      actor,
      deviceKind: deviceKindOf(c.req.header("user-agent")),
      body,
    });
    if (result.ok) return c.json(result.value);
    const status = AUTHOR_PLAY_ERROR_STATUS[result.error];
    if (result.error === "invalid_result") {
      return c.json({ error: result.error, reason: result.reason }, status);
    }
    return c.json({ error: result.error }, status);
  });

  // 試遊トークン（se#A.5）。作者本人の draft にはトークン、limited / public には状態だけ（#276）。
  // それ以外は理由を区別せず not_found
  app.get("/api/posts/:id/play-token", async (c) => {
    c.header("cache-control", "no-store");
    const session = await auth.api.getSession({ headers: c.req.raw.headers });
    if (!session) return c.json({ error: "unauthorized" }, 401);
    const token = await issuePlayToken(
      { db: publish.db, now: publish.now, secret: gamesSigningSecret },
      session.user.id,
      c.req.param("id"),
    );
    if (token === "not_configured") {
      return c.json({ error: "not_configured", missing: ["GAMES_SIGNING_SECRET"] }, 503);
    }
    return token ? c.json(token) : c.json({ error: "not_found" }, 404);
  });

  // ---- 「作る」ページの操作（mc#A.13）。Cookie のセッション。状態を変えるのは POST と DELETE だけ（se#A.8） ----
  const meFailure = (c: Context, error: ToolError) => {
    const status = ME_ERROR_STATUS[error.code];
    if (!status) throw new Error(`「作る」ページの操作が想定外の error を返した: ${error.code}`);
    return c.json({ error: error.code }, status);
  };

  // 自分のゲーム一覧。`list_my_games` と同じ項目に `thumb` を足す
  app.get("/api/me/games", async (c) => {
    c.header("cache-control", "no-store");
    const session = await auth.api.getSession({ headers: c.req.raw.headers });
    if (!session) return c.json({ error: "unauthorized" }, 401);
    const result = await listMyGames(publish, session.user.id, { thumb: true });
    return result.ok ? c.json(result.value) : meFailure(c, result.error);
  });

  // 非公開にする（`unpublish_game` と同じ処理・同じ応答）
  app.post("/api/posts/:id/unpublish", async (c) => {
    c.header("cache-control", "no-store");
    const session = await auth.api.getSession({ headers: c.req.raw.headers });
    if (!session) return c.json({ error: "unauthorized" }, 401);
    const result = await unpublishGame(publish, session.user.id, { post_id: c.req.param("id") });
    return result.ok ? c.json(result.value) : meFailure(c, result.error);
  });

  // 再公開（mo#A.2）
  app.post("/api/posts/:id/republish", async (c) => {
    c.header("cache-control", "no-store");
    const session = await auth.api.getSession({ headers: c.req.raw.headers });
    if (!session) return c.json({ error: "unauthorized" }, 401);
    const result = await republishGame(publish, session.user.id, { post_id: c.req.param("id") });
    return result.ok ? c.json(result.value) : meFailure(c, result.error);
  });

  // 下書きの削除（mo#A.2）
  app.delete("/api/posts/:id", async (c) => {
    c.header("cache-control", "no-store");
    const session = await auth.api.getSession({ headers: c.req.raw.headers });
    if (!session) return c.json({ error: "unauthorized" }, 401);
    const result = await deleteDraft(
      { ...publish, ...(input.replayCleaner ? { replays: input.replayCleaner } : {}) },
      session.user.id,
      { post_id: c.req.param("id") },
    );
    return result.ok ? c.body(null, 204) : meFailure(c, result.error);
  });

  // 運営の操作（mo#A.7）。se#A.8: MODERATOR_IDS に含まれるユーザーだけが呼べる。
  // 権限の無い人には、対象があるかどうかも本文の形も答えない（先に forbidden）
  const moderation = (
    path: string,
    operate: (
      deps: ModerationDeps,
      id: string,
      by: { moderatorId: string; reason: string },
    ) => Promise<Moderated<object>>,
  ) =>
    app.post(path, async (c) => {
      c.header("cache-control", "no-store");
      const session = await auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) return c.json({ error: "unauthorized" }, 401);
      if (!moderatorIds.has(session.user.id)) return c.json({ error: "forbidden" }, 403);
      // 操作は配信を変える（se#A.5）。KV に書けない構成では DB と配信が食い違ったままになるので、受け付けない
      const kv = publish.kv;
      if (!kv) return c.json({ error: "not_configured", missing: [...KV_VARS] }, 503);
      const reason = parseModerationReason(await c.req.json().catch(() => null));
      if (!reason) return c.json({ error: "invalid_request" }, 400);
      const result = await operate(
        {
          db: publish.db,
          now: publish.now,
          kv,
          ...(input.replayCleaner ? { replays: input.replayCleaner } : {}),
        },
        c.req.param("id") as string,
        { moderatorId: session.user.id, reason },
      );
      return result.ok
        ? c.json(result.value)
        : c.json({ error: result.error }, MODERATION_ERROR_STATUS[result.error]);
    });
  for (const [kind, operate] of Object.entries(POST_OPERATIONS)) {
    moderation(`/api/moderation/posts/:id/${kind}`, (deps, postId, by) =>
      operate(deps, { postId, ...by }),
    );
  }
  for (const [kind, operate] of Object.entries(USER_OPERATIONS)) {
    moderation(`/api/moderation/users/:id/${kind}`, (deps, userId, by) =>
      operate(deps, { userId, ...by }),
    );
  }

  // 今日のお題（run#A.3、#377）。匿名で呼べ、セッションも端末も引かない。
  // だれが読んでも同じ内容なので、60 秒（暫定）だけ共有のキャッシュに置く
  app.get("/api/themes/today", async (c) => {
    const today = await readTodayTheme(publish);
    c.header("cache-control", "public, max-age=60");
    return c.json(today);
  });

  // ランの作成（run#A.3）。匿名で呼べる。主体は X-Device-Id から upsert する（dm#A.3、#141）
  app.post("/api/runs", async (c) => {
    c.header("cache-control", "no-store");
    const deviceId = parseDeviceId(c.req.header(DEVICE_ID_HEADER));
    if (!deviceId) return c.json({ error: "invalid_device" }, 400);
    const input = parseCreateRunInput(await c.req.json().catch(() => null));
    if (!input) return c.json({ error: "invalid_request" }, RUN_ERROR_STATUS.invalid_request);
    // ログイン中なら主体に user_id を結ぶ。Cookie が無ければセッションを引かない
    const session = c.req.header("cookie")
      ? await auth.api.getSession({ headers: c.req.raw.headers })
      : null;
    const deps = { db: publish.db, now: publish.now, random };
    const actor = await ensureActor(deps, deviceId, session?.user.id);
    const result = await createRun(deps, actor.id, input);
    return result.ok
      ? c.json(result.value, 201)
      : c.json({ error: result.error }, RUN_ERROR_STATUS[result.error]);
  });

  // 手番 t の結果を記録に足す（run#A.3、sc#A.2）。ランを作った主体だけが送れる。
  // 本文は記録の次の手番のときにだけ読む（記録にある手番は本文を見ずに同じ内容を返す）
  app.put("/api/runs/:id/turns/:t", async (c) => {
    c.header("cache-control", "no-store");
    const deviceId = parseDeviceId(c.req.header(DEVICE_ID_HEADER));
    if (!deviceId) return c.json({ error: "invalid_device" }, 400);
    const turn = parseTurn(c.req.param("t"));
    if (turn === null) return c.json({ error: "invalid_request" }, 400);
    const body: unknown = await c.req.json().catch(() => undefined);
    // ログイン中なら主体に user_id を結ぶ（作者本人の結果を分布に入れないため。sc#A.4）
    const session = c.req.header("cookie")
      ? await auth.api.getSession({ headers: c.req.raw.headers })
      : null;
    const deps = {
      db: publish.db,
      now: publish.now,
      ...(input.replays ? { replays: input.replays } : {}),
    };
    const actor = await ensureActor(deps, deviceId, session?.user.id);
    const result = await settleTurn(deps, {
      runId: c.req.param("id"),
      turn,
      actor,
      deviceKind: deviceKindOf(c.req.header("user-agent")),
      body,
    });
    if (result.ok) return c.json(result.value);
    const status = TURN_ERROR_STATUS[result.error];
    if (result.error === "invalid_result") {
      return c.json({ error: result.error, reason: result.reason }, status);
    }
    if (result.error === "out_of_order" || result.error === "run_closed") {
      return c.json({ error: result.error, settled: result.settled }, status);
    }
    return c.json({ error: result.error }, status);
  });

  // 閉じたランの成績表を読む（run#A.3）。作った主体には全部、ほかの主体には本数と総合偏差値だけ
  app.get("/api/runs/:id", async (c) => {
    c.header("cache-control", "no-store");
    const deviceId = parseDeviceId(c.req.header(DEVICE_ID_HEADER));
    if (!deviceId) return c.json({ error: "invalid_device" }, 400);
    const result = await readRun({ db: publish.db }, { runId: c.req.param("id"), deviceId });
    return result.ok
      ? c.json(result.value)
      : c.json({ error: result.error }, RUN_ERROR_STATUS[result.error]);
  });

  // ランを閉じる（run#A.3）。凍結した成績表を返す。2 回目以降も同じ値
  app.post("/api/runs/:id/finish", async (c) => {
    c.header("cache-control", "no-store");
    const deviceId = parseDeviceId(c.req.header(DEVICE_ID_HEADER));
    if (!deviceId) return c.json({ error: "invalid_device" }, 400);
    const deps = { db: publish.db, now: publish.now };
    const actor = await ensureActor(deps, deviceId);
    const result = await finishRun(deps, { runId: c.req.param("id"), actorId: actor.id });
    return result.ok
      ? c.json(result.value)
      : c.json({ error: result.error }, RUN_ERROR_STATUS[result.error]);
  });

  const mcpHandler = createMcpFetchHandler(publish);
  const protectedMcp = requireMcpAuth(
    auth,
    async (req, claims) => {
      // アクセストークン（JWT）は期限まで検証を通る。BAN された人の分は、ここで無効として扱う（mc#A.2）
      if (claims.sub && (await isBanned(publish.db, claims.sub))) return bannedToken(baseURL);
      return mcpHandler.fetch(req, {
        authInfo: {
          token: req.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? "",
          clientId: typeof claims.client_id === "string" ? claims.client_id : "",
          scopes: typeof claims.scope === "string" ? claims.scope.split(" ") : [],
          ...(claims.exp !== undefined ? { expiresAt: claims.exp } : {}),
          extra: { userId: claims.sub },
        },
      });
    },
    { resource: `${baseURL}${MCP_PATH}` },
  );
  app.post(MCP_PATH, (c) => protectedMcp(c.req.raw));
  // 2025 世代の GET（SSE 再開）/ DELETE（セッション終了）は無状態なので受けない
  app.on(["GET", "DELETE"], MCP_PATH, (c) => c.text("Method not allowed", 405));

  return app;
}

/** トークンが無効なときの MCP の応答。@better-auth/mcp が無効なトークンに返す形に、RFC 6750 の `error` を足す */
function bannedToken(baseURL: string): Response {
  const metadata = `${baseURL}/.well-known/oauth-protected-resource${MCP_PATH}`;
  return Response.json(
    { jsonrpc: "2.0", error: { code: -32000, message: "invalid token" }, id: null },
    {
      status: 401,
      headers: {
        "www-authenticate": `Bearer error="invalid_token", resource_metadata="${metadata}"`,
      },
    },
  );
}

/** 環境変数から app を組む。足りなければ認証系だけ 503 にした app を返す。 */
export function createAppFromEnv(env: Record<string, string | undefined>): Hono {
  const result = configFromEnv(env);
  const common = {
    ...(EMBEDDED_SPA_INDEX ? { spaIndexHtml: EMBEDDED_SPA_INDEX } : {}),
    ...(env.VITE_GAMES_ORIGIN ? { gamesOrigin: env.VITE_GAMES_ORIGIN } : {}),
  };
  if (!result.ok) return createApp({ missing: result.missing, ...common });
  return createApp({ ...depsFromConfig(result.config), ...common });
}

export function depsFromConfig(config: ApiConfig): AppDeps {
  const { db } = createDb(config.databaseUrl);
  const auth = createAuth({
    baseURL: config.baseURL,
    secret: config.secret,
    db,
    google: config.google,
  });
  // SPA と API は同じ Vercel プロジェクトなので、試遊 URL・ゲームページの元（mc#A.9）は baseURL と同じ。
  // R2_* / KV の変数が揃っていなければ storage / kv は入らず、publish_game は not_configured を返す（mc#A.2）
  const storage = config.r2 ? createR2Storage(config.r2) : undefined;
  const publish: PublishDeps = {
    db,
    appOrigin: config.baseURL,
    now: () => new Date(),
    ...(storage ? { storage } : {}),
    ...(config.kv ? { kv: createServeKv(config.kv) } : {}),
    storageMissing: config.storageMissing,
  };
  return {
    auth,
    baseURL: config.baseURL,
    publish,
    ...(storage ? { replays: storage, replayCleaner: storage, thumbs: storage } : {}),
    ...(config.gamesSigningSecret ? { gamesSigningSecret: config.gamesSigningSecret } : {}),
    moderatorIds: config.moderatorIds,
  };
}

export const app = createAppFromEnv(process.env);

export type App = typeof app;
