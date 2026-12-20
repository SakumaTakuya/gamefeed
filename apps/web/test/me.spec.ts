// 「作る」ページ（mcp.md A.13、#300）。一覧の行に何を出すか、応答の読み方。
import { describe, expect, it } from "vitest";
import {
  actionText,
  connectPrompt,
  FIRST_PROMPT,
  type MyGameRow,
  readActionReply,
  readGames,
  openInAiUrl,
  rowView,
  shareTargetOf,
} from "../src/me/me.ts";
import { routeOf } from "../src/route.ts";

const ID = "01M782MV00TMYMTHTGG5C6KS3T";
const ORIGIN = "https://gamefeed.example";

function game(over: Partial<MyGameRow> = {}): MyGameRow {
  return {
    post_id: ID,
    title: "ほしキャッチ",
    status: "public",
    url: `${ORIGIN}/g/${ID}`,
    trial_url: `${ORIGIN}/draft/${ID}`,
    calibration: "uncalibrated",
    plays: 12,
    likes: 3,
    calibration_remaining: 2,
    author_score: 12,
    published_at: "2026-12-13T03:00:00.000Z",
    updated_at: "2026-12-13T03:00:00.000Z",
    thumb: true,
    ...over,
  };
}

describe("R-mc.A13-3 ルート", () => {
  it("`/me` は「作る」ページ", () => {
    expect(routeOf("/me")).toEqual({ page: "me" });
    expect(routeOf("/me/")).toEqual({ page: "me" });
    expect(routeOf("/me/x")).toEqual({ page: "home" });
  });
});

describe("R-mc.A13-3 一覧の行（rowView）", () => {
  it("公開している行（limited / public）の状態の言葉は「放送中」。押すとゲームページ。共有・遊び直す・非公開", () => {
    for (const status of ["limited", "public"] as const) {
      expect(rowView(game({ status }))).toMatchObject({
        title: "ほしキャッチ",
        label: "放送中",
        on: true,
        plays: 12,
        likes: 3,
        href: `/g/${ID}`,
        actions: ["share", "replay", "unpublish"],
        // 主な操作 1 つがボタン。ほかは文字のリンク（R-mc.A13-5）
        primary: "share",
        card: "on",
        counts: "stats",
      });
    }
  });

  it("公開の直後（サムネがまだ無く、未校正）は「準備中（数分）」。できたら「共有できます」。校正までの残りも出す", () => {
    // 札の隣のひとことと、5 目盛りのメーター（R-mc.A13-5）。点く数は 5 − 残り
    expect(rowView(game({ thumb: false }))).toMatchObject({
      badge: { text: "準備中（数分）", tone: "dim" },
      meter: { lit: 3, text: "エンドレスに入るまで あと 2 回" },
      notes: [],
    });
    expect(rowView(game({ thumb: true })).badge).toEqual({ text: "共有できます", tone: "dim" });
    expect(rowView(game({ calibration_remaining: 5 })).meter).toEqual({
      lit: 0,
      text: "エンドレスに入るまで あと 5 回",
    });
    // 残り 0（件数は足りたが、検査がまだ）でも 5 つまで。範囲の外の値で崩れない
    expect(rowView(game({ calibration_remaining: 0 })).meter).toEqual({
      lit: 5,
      text: "もう少し遊ばれるとエンドレスに入ります",
    });
    expect(rowView(game({ calibration_remaining: 9 })).meter?.lit).toBe(0);
    expect(rowView(game({ calibration_remaining: undefined })).meter).toBeNull();
  });

  it("invalid は、サムネが無くても「準備中」を出し続けない。ランに出ないことを言う", () => {
    const v = rowView(
      game({ calibration: "invalid", thumb: false, calibration_remaining: undefined }),
    );
    expect(v.notes).toEqual([
      "エンドレスには出ません（ゲームページでは遊べます）。直すなら新しい下書きで",
    ]);
    expect(v.inRun).toBe(false);
    expect(v.badge).toBeNull();
    expect(v.meter).toBeNull();
  });

  it("review は「運営が確認しています」", () => {
    const v = rowView(
      game({ calibration: "review", thumb: false, calibration_remaining: undefined }),
    );
    expect(v.notes).toEqual(["運営が確認しています"]);
  });

  it("calibrated は「エンドレスに入りました」の印だけ", () => {
    const v = rowView(game({ calibration: "calibrated", calibration_remaining: undefined }));
    expect(v.inRun).toBe(true);
    expect(v.badge).toEqual({ text: "エンドレスに入りました", tone: "run" });
    expect(v.meter).toBeNull();
    expect(v.notes).toEqual([]);
  });

  it("draft: 押すと試遊ページ。作者の点が無ければ「遊んで確かめると公開できます」。主な操作は「遊んで確かめる」、ほかに削除", () => {
    const base = { status: "draft", published_at: null, thumb: false } as const;
    const fresh = rowView(game({ ...base, author_score: null }));
    expect(fresh).toMatchObject({
      label: "下書き",
      on: false,
      href: `/draft/${ID}`,
      notes: ["遊んで確かめると公開できます"],
      actions: ["trial", "delete"],
      primary: "trial",
      trialHref: `/draft/${ID}`,
      card: "draft",
      // 下書きには、プレイ数といいね数を出さない
      counts: "none",
      inRun: false,
    });
    expect(rowView(game({ ...base, author_score: 12 })).notes).toEqual([]);
  });

  it("unpublished: 押せない。操作は再公開だけ。校正の表示は出さない", () => {
    expect(
      rowView(game({ status: "unpublished", trial_url: null, calibration: "calibrated" })),
    ).toMatchObject({
      label: "非公開",
      on: false,
      href: null,
      notes: [],
      actions: ["republish"],
      primary: "republish",
      card: "off",
      // 非公開は「n 回あそばれた」
      counts: "played",
      badge: null,
      inRun: false,
    });
  });

  it("restricted: 押せない。理由（通報カテゴリの集計）を、遊ぶ人と同じ言葉で出す。操作なし", () => {
    const v = rowView(
      game({ status: "restricted", trial_url: null, restricted_reason: { broken: 2, other: 1 } }),
    );
    expect(v).toMatchObject({
      label: "制限中",
      href: null,
      actions: [],
      primary: null,
      card: "off",
    });
    expect(v.notes).toEqual(["通報: 動作しない 2 件、その他 1 件"]);
    // 理由が空（ツリーの制限など）なら、通報の行は出さない
    expect(rowView(game({ status: "restricted", restricted_reason: {} })).notes).toEqual([
      "運営が制限しています",
    ]);
  });

  it("removed: 押せない。操作なし", () => {
    expect(rowView(game({ status: "removed", trial_url: null }))).toMatchObject({
      label: "削除済み",
      href: null,
      notes: ["運営が削除しました"],
      actions: [],
    });
  });

  it("R-mc.A13-4 サムネ: 公開している行で thumb が true のときだけ絵。ほかは「？」（null）", () => {
    const src = `/api/posts/${ID}/thumb`;
    expect(rowView(game({ status: "public", thumb: true })).thumb).toBe(src);
    expect(rowView(game({ status: "limited", thumb: true })).thumb).toBe(src);
    // 公開の直後（絵がまだ無い）
    expect(rowView(game({ status: "public", thumb: false })).thumb).toBeNull();
    // 校正状態は見ない: 絵ができた後で invalid になった行は、絵を出す
    expect(rowView(game({ calibration: "invalid", thumb: true })).thumb).toBe(src);
    expect(rowView(game({ calibration: "invalid", thumb: false })).thumb).toBeNull();
    // 見えない投稿には、絵があっても出さない（配る側が返さない）
    for (const status of ["draft", "unpublished", "restricted", "removed"] as const) {
      expect(rowView(game({ status, thumb: true })).thumb).toBeNull();
    }
  });

  it("共有の文面とリンク: 「<題> をつくりました。→」と `/g/<post_id>`", () => {
    expect(shareTargetOf(game(), ORIGIN)).toEqual({
      text: "ほしキャッチ をつくりました。→",
      url: `${ORIGIN}/g/${ID}`,
    });
  });
});

describe("R-mc.A13-3 応答の読み方", () => {
  it("一覧: 200 は形を確かめる。401 はログイン前、403 banned、ほかは failed", () => {
    expect(readGames(200, { games: [game()] })).toEqual({ kind: "games", games: [game()] });
    expect(readGames(200, { games: [] })).toEqual({ kind: "games", games: [] });
    expect(readGames(401, { error: "unauthorized" })).toEqual({ kind: "signed_out" });
    expect(readGames(403, { error: "banned" })).toEqual({ kind: "banned" });
    for (const body of [null, {}, { games: "x" }, { games: [{ post_id: 1 }] }, { games: [{}] }]) {
      expect(readGames(200, body)).toEqual({ kind: "failed", detail: "200" });
    }
    expect(readGames(500, null)).toEqual({ kind: "failed", detail: "500" });
    // 別のもの（プロキシ）が返した 401 は、API の答えとして読まない
    expect(readGames(401, null)).toEqual({ kind: "failed", detail: "401" });
  });

  it("操作: 200 / 204 は ok。401・404・409・503 は本文の error が合うときだけ", () => {
    expect(readActionReply(200, { post_id: ID, status: "unpublished" })).toEqual({ kind: "ok" });
    expect(readActionReply(204, null)).toEqual({ kind: "ok" });
    expect(readActionReply(401, { error: "unauthorized" })).toEqual({ kind: "signed_out" });
    expect(readActionReply(404, { error: "not_found" })).toEqual({ kind: "not_found" });
    expect(readActionReply(409, { error: "invalid_state" })).toEqual({ kind: "invalid_state" });
    expect(readActionReply(503, { error: "storage_failed" })).toEqual({ kind: "storage_failed" });
    expect(readActionReply(503, null)).toEqual({ kind: "failed", detail: "503" });
    expect(readActionReply(500, { error: "x" })).toEqual({ kind: "failed", detail: "500" });
  });

  it("操作の結果の文。うまくいったときは何も言わない（一覧が変わる）", () => {
    expect(actionText({ kind: "ok" })).toBeNull();
    expect(actionText({ kind: "signed_out" })).toBe(
      "ログインが切れました。ログインし直してください。",
    );
    expect(actionText({ kind: "not_found" })).toBe("そのゲームは見つかりません。");
    expect(actionText({ kind: "invalid_state" })).toBe(
      "ゲームの状態が変わっていました。一覧を読み直しました。",
    );
    expect(actionText({ kind: "storage_failed" })).toBe(
      "反映できませんでした。もう一度試してください。",
    );
    expect(actionText({ kind: "failed", detail: "500" })).toBe("うまくいきませんでした（500）。");
  });
});

describe("R-mc.A13-6 「<AI> で開く」のリンクと、Muse に頼む文", () => {
  it("Muse は https://muse.ai/?prompt=、Claude は https://claude.ai/new?q= に、文を encodeURIComponent して付ける", () => {
    expect(openInAiUrl("muse", "テスト")).toBe(
      "https://muse.ai/?prompt=%E3%83%86%E3%82%B9%E3%83%88",
    );
    expect(openInAiUrl("claude", "テスト")).toBe(
      "https://claude.ai/new?q=%E3%83%86%E3%82%B9%E3%83%88",
    );
  });

  it("空白・記号・URL が入った文も、1 つの値として渡る（& や # で切れない）", () => {
    const say = "a b&c=d#e?f/g 「か」";
    for (const ai of ["muse", "claude"] as const) {
      const url = new URL(openInAiUrl(ai, say));
      const key = ai === "muse" ? "prompt" : "q";
      expect([...url.searchParams.keys()]).toEqual([key]);
      expect(url.searchParams.get(key)).toBe(say);
      expect(url.hash).toBe("");
    }
    expect(new URL(openInAiUrl("muse", FIRST_PROMPT)).searchParams.get("prompt")).toBe(
      FIRST_PROMPT,
    );
  });

  it("Muse に頼む文は、コネクタの URL を入れた 1 文", () => {
    expect(connectPrompt(ORIGIN)).toBe(
      "https://gamefeed.example/api/mcp の MCP サーバー（GameFeed）につなぐカスタムコネクタを作って。",
    );
    expect(new URL(openInAiUrl("muse", connectPrompt(ORIGIN))).searchParams.get("prompt")).toBe(
      connectPrompt(ORIGIN),
    );
  });
});
