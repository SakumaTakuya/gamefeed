// 「作る」ページの画面（mcp.md A.13、#300）。ログインの前後で中身を替える 1 枚。
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { MeScreen, type MeState } from "../src/me/MeScreen.tsx";
import { FIRST_PROMPT, type MyGameRow } from "../src/me/me.ts";

const ORIGIN = "https://gamefeed.example";
const noop = () => {};
const text = (html: string) =>
  html
    .replace(/<style>.*?<\/style>/gs, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&gt;/g, ">")
    .replace(/\s+/g, " ")
    .trim();

function game(n: number, over: Partial<MyGameRow> = {}): MyGameRow {
  const id = `01M782MV00TMYMTHTGG5C6KS${String(n).padStart(2, "0")}`;
  return {
    post_id: id,
    title: `ゲーム${n}`,
    status: "public",
    url: `${ORIGIN}/g/${id}`,
    trial_url: `${ORIGIN}/draft/${id}`,
    calibration: "calibrated",
    plays: 10 + n,
    likes: n,
    author_score: 12,
    published_at: "2026-12-13T03:00:00.000Z",
    updated_at: "2026-12-13T03:00:00.000Z",
    thumb: true,
    ...over,
  };
}

function draw(state: MeState, over: Partial<Parameters<typeof MeScreen>[0]> = {}) {
  return renderToStaticMarkup(
    <MeScreen
      state={state}
      origin={ORIGIN}
      ai="muse"
      busy={null}
      message={null}
      onAi={noop}
      onCopy={noop}
      onSignIn={noop}
      onSignOut={noop}
      onAction={noop}
      {...over}
    />,
  );
}

describe("R-mc.A13-3 ログイン前", () => {
  it("見出し、流れ 3 行、つなぎ方（URL・手順・最初に頼む文・同意の説明）、ログイン。一覧は無い", () => {
    const html = draw({ kind: "guest" });
    const t = text(html);
    expect(t).toContain("ゲームをつくる");
    expect(t).toContain("1 AI につなぐ");
    expect(t).toContain("2 AI に頼んで、遊んで確かめる");
    expect(t).toContain("3 公開する");
    // コネクタの URL と「コピー」
    expect(t).toContain(`${ORIGIN}/api/mcp`);
    // 最初に頼む文
    expect(t).toContain(FIRST_PROMPT);
    expect(FIRST_PROMPT).toBe(
      "GameFeed に投稿する、数秒で終わるミクロゲームを作って。まず下書きで投稿して、試遊の URL を教えて",
    );
    expect((html.match(/>コピー</g) ?? []).length).toBe(2);
    // 同意の説明（mc#A.11）
    expect(t).toContain("ほかの人が改変して再投稿すること（リミックス）を許す");
    expect(t).toContain("ログイン");
    expect(t).not.toContain("ログアウト");
    expect(t).not.toContain("自分のゲーム");
  });

  it("AI ごとの手順を切り替える（Muse / Claude）", () => {
    const muse = text(draw({ kind: "guest" }, { ai: "muse" }));
    const claude = text(draw({ kind: "guest" }, { ai: "claude" }));
    expect(muse).toContain("Muse の設定");
    expect(muse).not.toContain("claude.ai");
    expect(claude).toContain("claude.ai");
    expect(claude).not.toContain("Muse の設定");
    // 切り替えのボタンは、選んでいる方に印
    const html = draw({ kind: "guest" }, { ai: "claude" });
    expect(html).toMatch(/aria-pressed="true"[^>]*>Claude</);
    expect(html).toMatch(/aria-pressed="false"[^>]*>Muse</);
  });
});

describe("R-mc.A13-3 ログイン後", () => {
  it("自分のゲーム一覧。1 行に、題、状態、プレイ数、いいね数。下につなぎ方と「ログアウト」", () => {
    const games = [
      game(1),
      game(2, { status: "draft", author_score: null, published_at: null, thumb: false }),
    ];
    const html = draw({ kind: "games", games });
    const t = text(html);
    expect(t).toContain("自分のゲーム");
    // 押せる行は、右端に「›」
    expect(t).toContain("ゲーム1 放送中 ランに入りました プレイ 11 いいね 1 ›");
    expect(t).toContain("ゲーム2 下書き プレイ 12 いいね 2 › 遊んで確かめると公開できます");
    // 行の行き先
    expect(html).toContain(`href="/g/${games[0]?.post_id}"`);
    expect(html).toContain(`href="/draft/${games[1]?.post_id}"`);
    // 行ごとの操作
    expect(t).toContain("共有する");
    expect(t).toContain("遊び直す");
    expect(t).toContain("非公開にする");
    expect(t).toContain("削除");
    expect(t).not.toContain("再公開");
    // 一覧の下に、つなぎ方とログアウト。流れの 3 行は出さない
    expect(t).toContain(`${ORIGIN}/api/mcp`);
    expect(t).toContain("ログアウト");
    expect(t).not.toContain("1 AI につなぐ");
    expect(t.indexOf("自分のゲーム")).toBeLessThan(t.indexOf(`${ORIGIN}/api/mcp`));
  });

  it("R-mc.A13-4 行の左にサムネ。絵が無い行は「？」の枠", () => {
    const games = [
      game(1),
      game(2, { thumb: false }),
      game(3, { status: "unpublished", trial_url: null }),
    ];
    const html = draw({ kind: "games", games });
    // 絵は飾り（題は隣に書いてある）。画面の外の行は、近づいてから読む
    expect(html).toContain(
      `<img src="/api/posts/${games[0]?.post_id}/thumb" alt="" loading="lazy"`,
    );
    expect((html.match(/<img /g) ?? []).length).toBe(1);
    expect((html.match(/aria-hidden="true"[^>]*>？</g) ?? []).length).toBe(2);
    // 行の先頭（題より前）に置く
    expect(html.indexOf("<img ")).toBeLessThan(html.indexOf("ゲーム1"));
  });

  it("押せない状態（非公開・制限中・削除済み）の行は、リンクにしない", () => {
    const games = [
      game(1, { status: "unpublished", trial_url: null }),
      game(2, { status: "restricted", trial_url: null, restricted_reason: { broken: 1 } }),
      game(3, { status: "removed", trial_url: null }),
    ];
    const html = draw({ kind: "games", games });
    expect(html).not.toContain('href="/g/');
    expect(html).not.toContain('href="/draft/');
    const t = text(html);
    expect(t).toContain("ゲーム1 非公開");
    expect(t).toContain("再公開");
    expect(t).toContain("通報: 動作しない 1 件");
  });

  it("投稿が 1 件も無い人には、一覧の代わりに流れとつなぎ方", () => {
    const t = text(draw({ kind: "games", games: [] }));
    expect(t).not.toContain("自分のゲーム");
    expect(t).toContain("1 AI につなぐ");
    expect(t).toContain(`${ORIGIN}/api/mcp`);
    expect(t).toContain("ログアウト");
    expect(t).not.toContain("ログイン ");
  });

  it("操作の途中の行はボタンを押せない。結果の文を出す", () => {
    const g = game(1);
    const html = draw(
      { kind: "games", games: [g] },
      { busy: g.post_id, message: "反映できませんでした。もう一度試してください。" },
    );
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>非公開にする</);
    expect(text(html)).toContain("反映できませんでした。もう一度試してください。");
  });
});

describe("R-mc.A13-3 そのほかの状態", () => {
  it("読み込み中、利用できないアカウント、読めなかったとき", () => {
    expect(text(draw({ kind: "loading" }))).toContain("読み込んでいます…");
    expect(text(draw({ kind: "banned" }))).toContain("このアカウントは利用できません。");
    const failed = text(draw({ kind: "failed", detail: "500" }));
    expect(failed).toContain("読み込めませんでした（500）。");
    // 読めなくても、つなぎ方は見せる
    expect(failed).toContain(`${ORIGIN}/api/mcp`);
  });

  it("結果の文は、一覧が無い画面でも出す（ログインを始められなかった、ログアウトできなかった）", () => {
    const failed = "ログインを始められませんでした（500）";
    for (const state of [{ kind: "guest" }, { kind: "games", games: [] }] as MeState[]) {
      expect(text(draw(state, { message: failed }))).toContain(failed);
    }
    // 1 回だけ出す
    const html = draw({ kind: "games", games: [game(1)] }, { message: failed });
    expect(html.split(failed).length - 1).toBe(1);
  });

  it("どの状態でも、遊ぶ側（`/`）へ戻るリンクがある", () => {
    for (const state of [{ kind: "guest" }, { kind: "games", games: [] }] as MeState[]) {
      expect(draw(state)).toContain('href="/"');
    }
  });
});
