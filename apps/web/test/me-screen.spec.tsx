// 「作る」ページの画面（mcp.md A.13、#300）。ログインの前後で中身を替える 1 枚。
// 絵と並べ方は、オーナーが承認した案（#356。キャンバス「GameFeed 主な画面」の「作る」2 枚）。
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { MeScreen, type MeState } from "../src/me/MeScreen.tsx";
import { connectPrompt, FIRST_PROMPT, type MyGameRow, openInAiUrl } from "../src/me/me.ts";

const ORIGIN = "https://gamefeed.example";
const noop = () => {};
const text = (html: string) =>
  html
    .replace(/<style>.*?<\/style>/gs, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&gt;/g, ">")
    .replace(/\s+/g, " ")
    .trim();
const count = (html: string, part: string) => html.split(part).length - 1;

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
      connectOpen={false}
      busy={null}
      message={null}
      onAi={noop}
      onToggleConnect={noop}
      onCopy={noop}
      onSignIn={noop}
      onSignOut={noop}
      onAction={noop}
      {...over}
    />,
  );
}

describe("R-mc.A13-3 / A13-5 ログイン前", () => {
  it("見出しとひとこと、STEP 1〜3 のカード（つなぎ方はその中）、同意の説明、ログイン。一覧は無い", () => {
    const html = draw({ kind: "guest" });
    const t = text(html);
    expect(t).toContain("ゲームを つくる");
    expect(t).toContain(
      "つくるのは、あなたの AI。 つなぐと、頼むだけで数秒のゲームが放送できます。",
    );
    // 流れの 3 つが、そのままカードの見出し
    expect(t).toContain("STEP 1 AI につなぐ");
    expect(t).toContain("STEP 2 AI に頼んで、遊んで確かめる");
    expect(t).toContain("STEP 3 公開する");
    // STEP 1（Muse）: AI の切り替えがいちばん上、頼む文、「Muse で開く」、「文をコピー」（#373）
    expect(t).toContain(
      `STEP 1 AI につなぐ Muse Claude ${connectPrompt(ORIGIN)} Muse で開く 文をコピー`,
    );
    // STEP 2: 最初に頼む文、「Muse で開く」、「文をコピー」
    expect(t).toContain(`${FIRST_PROMPT} Muse で開く 文をコピー`);
    expect(FIRST_PROMPT).toBe(
      "GameFeed に投稿する、数秒で終わるミクロゲームを作って。まず下書きで投稿して、試遊の URL を教えて",
    );
    // STEP 3
    expect(t).toContain("遊んでよければ、AI に「公開して」と頼む。数分で「放送中」になります。");
    // 順番: 1 → 2 → 3 → 同意の説明 → ログイン
    const at = (part: string) => t.indexOf(part);
    expect(at("STEP 1")).toBeLessThan(at("STEP 2"));
    expect(at("STEP 2")).toBeLessThan(at("STEP 3"));
    expect(at("STEP 3")).toBeLessThan(at("リミックス"));
    expect(at("リミックス")).toBeLessThan(t.lastIndexOf("ログイン"));
    expect(t).toContain("ほかの人が改変して再投稿すること（リミックス）を許す");
    expect(t).not.toContain("ログアウト");
    expect(t).not.toContain("あなたのゲーム 0");
    expect(html).not.toContain("me-card");
  });

  it("R-mc.A13-6 Muse: STEP 1 は頼む文と「Muse で開く」。設定の手順と URL の箱は出さない", () => {
    const html = draw({ kind: "guest" }, { ai: "muse" });
    const t = text(html);
    expect(t).toContain(
      "文が入った Muse が開きます。送ると、Muse がコネクタを作ります。ブラウザが開いたら、Google でログインして「許可する」",
    );
    expect(t).toContain("文が入った Muse が開きます。送ると、AI が試遊のリンクをくれます");
    expect(t).not.toContain("設定");
    expect(t).not.toContain("claude.ai");
    expect(html).not.toContain("me-url");
    // 「開く」は 2 つ（STEP 1・2）。新しいタブで、文が入った Muse へ
    const hrefs = [...html.matchAll(/<a [^>]*href="(https:\/\/muse\.ai\/[^"]*)"[^>]*>/g)];
    expect(hrefs.map((m) => m[1]?.replace(/&amp;/g, "&"))).toEqual([
      openInAiUrl("muse", connectPrompt(ORIGIN)),
      openInAiUrl("muse", FIRST_PROMPT),
    ]);
    for (const m of hrefs) {
      expect(m[0]).toContain('target="_blank"');
      expect(m[0]).toContain('rel="noopener noreferrer"');
      expect(m[0]).toContain("me-pill-main");
    }
    expect(html).not.toContain("claude.ai/new");
    // 「文をコピー」は残す（リンクは非公式）
    expect(count(t, "文をコピー")).toBe(2);
  });

  it("R-mc.A13-6 Claude: STEP 1 は URL・「コピー」・設定の手順のまま。「開く」は STEP 2 だけ", () => {
    const html = draw({ kind: "guest" }, { ai: "claude" });
    const t = text(html);
    expect(t).toContain(`STEP 1 AI につなぐ Muse Claude ${ORIGIN}/api/mcp コピー`);
    expect(t).toContain(
      "claude.ai の 設定 → コネクタ →「カスタムコネクタを追加」に、上の URL を貼る",
    );
    expect(t).toContain("「接続」を押すとブラウザが開く。Google でログインして「許可する」");
    expect(t).not.toContain("カスタムコネクタを作って");
    expect(t).toContain(`${FIRST_PROMPT} Claude で開く 文をコピー`);
    expect(t).toContain("文が入った Claude が開きます。送ると、AI が試遊のリンクをくれます");
    const hrefs = [...html.matchAll(/<a [^>]*href="(https:\/\/claude\.ai\/[^"]*)"/g)];
    expect(hrefs.map((m) => m[1]?.replace(/&amp;/g, "&"))).toEqual([
      openInAiUrl("claude", FIRST_PROMPT),
    ]);
    expect(html).not.toContain("muse.ai");
    expect(count(t, "文をコピー")).toBe(1);
    expect(html).toMatch(/aria-pressed="true"[^>]*>Claude</);
    expect(html).toMatch(/aria-pressed="false"[^>]*>Muse</);
  });
});

describe("R-mc.A13-3 / A13-5 ログイン後", () => {
  const games = [
    game(1),
    game(2, { calibration: "uncalibrated", calibration_remaining: 3, thumb: false }),
    game(3, { status: "draft", author_score: null, published_at: null, thumb: false }),
    game(4, { status: "unpublished", trial_url: null, plays: 128 }),
  ];

  it("見出し「あなたのゲーム」と本数。1 本が 1 枚のカード", () => {
    const html = draw({ kind: "games", games });
    expect(text(html)).toContain("あなたのゲーム 4 本");
    expect(count(html, '<li class="me-card')).toBe(4);
  });

  it("放送中のカード: 札、ひとこと、題、数。主な操作「共有する」だけがボタン、ほかは文字のリンク", () => {
    const html = draw({ kind: "games", games: [games[0] as MyGameRow] });
    const t = text(html);
    expect(t).toContain("放送中 エンドレスに入りました ゲーム1 プレイ 11 いいね 1");
    expect(html).toContain(`href="/g/${games[0]?.post_id}"`);
    // X のマークと「共有する」（run#A.11 と同じ部品）。黄色いボタンは「共有する」だけ
    expect(html).toMatch(/class="me-pill me-pill-main"[^>]*>共有する</);
    expect(count(html, "me-pill-main")).toBe(1);
    expect(html).toMatch(/<a class="me-text" href="\/draft\/[^"]+">遊び直す</);
    expect(html).toMatch(/<button type="button" class="me-text"[^>]*>非公開にする</);
  });

  it("未校正のカード: 「準備中（数分）」と、5 目盛りのメーター（点く数は 5 − 残り）", () => {
    const html = draw({ kind: "games", games: [games[1] as MyGameRow] });
    expect(text(html)).toContain(
      "放送中 準備中（数分） ゲーム2 プレイ 12 いいね 2 エンドレスに入るまで あと 3 回",
    );
    expect(count(html, 'class="me-pip me-pip-on"')).toBe(2);
    expect(count(html, 'class="me-pip"')).toBe(3);
    // 目盛りは飾り。数は文で読める
    expect(html).toContain('<span class="me-meter" aria-hidden="true">');
  });

  it("下書きのカード: 点線の枠。数は出さない。主な操作は「遊んで確かめる」（試遊ページ）、ほかに「削除」", () => {
    const html = draw({ kind: "games", games: [games[2] as MyGameRow] });
    expect(html).toContain('<li class="me-card me-card-draft"');
    const t = text(html);
    expect(t).toContain("下書き ゲーム3 遊んで確かめると公開できます");
    expect(t).not.toContain("プレイ");
    expect(html).toMatch(
      new RegExp(
        `<a class="me-pill me-pill-main" href="/draft/${games[2]?.post_id}">遊んで確かめる<`,
      ),
    );
    expect(html).toMatch(/class="me-text me-text-danger"[^>]*>削除</);
  });

  it("非公開のカード: 押せない。「n 回あそばれた」。操作は「再公開」だけ", () => {
    const html = draw({ kind: "games", games: [games[3] as MyGameRow] });
    expect(html).toContain('<li class="me-card me-card-off"');
    expect(html).not.toContain('href="/g/');
    expect(html).not.toContain('href="/draft/');
    expect(text(html)).toContain("非公開 ゲーム4 128 回あそばれた 再公開");
    expect(html).toMatch(/class="me-pill"[^>]*>再公開</);
  });

  it("制限中・削除済みのカード: 押せない。理由を出す。操作なし", () => {
    const html = draw({
      kind: "games",
      games: [
        game(5, { status: "restricted", trial_url: null, restricted_reason: { broken: 1 } }),
        game(6, { status: "removed", trial_url: null }),
      ],
    });
    const t = text(html);
    expect(t).toContain("制限中 ゲーム5 通報: 動作しない 1 件");
    expect(t).toContain("削除済み ゲーム6 運営が削除しました");
    expect(html).not.toContain('<a class="me-head"');
    expect(html).not.toContain("me-pill-main");
  });

  it("R-mc.A13-4 カードの左にサムネ。絵が無い行は「？」の枠", () => {
    const html = draw({ kind: "games", games });
    expect(html).toContain(
      `<img src="/api/posts/${games[0]?.post_id}/thumb" alt="" loading="lazy"`,
    );
    expect(count(html, "<img ")).toBe(1);
    expect((html.match(/aria-hidden="true"[^>]*>？</g) ?? []).length).toBe(3);
    expect(html.indexOf("<img ")).toBeLessThan(html.indexOf("ゲーム1"));
  });

  it("一覧の下に、赤い帯「もう 1 本つくる　つなぎ方を開く」と「ログアウト」。つなぎ方は畳んである", () => {
    const html = draw({ kind: "games", games });
    const t = text(html);
    expect(html).toMatch(/<button type="button" class="me-more" aria-expanded="false"/);
    expect(t).toContain("もう 1 本つくる つなぎ方を開く");
    expect(t).toContain("ログアウト");
    expect(t).not.toContain("STEP 1");
    expect(t).not.toContain(`${ORIGIN}/api/mcp`);
    expect(t.indexOf("ゲーム4")).toBeLessThan(t.indexOf("もう 1 本つくる"));
  });

  it("帯を押すと、その場でつなぎ方（STEP 1〜3）を開く", () => {
    const html = draw({ kind: "games", games }, { connectOpen: true });
    const t = text(html);
    expect(html).toMatch(/class="me-more" aria-expanded="true"/);
    expect(t).toContain("もう 1 本つくる つなぎ方を閉じる");
    expect(t).toContain("STEP 1 AI につなぐ");
    expect(t).toContain(`${ORIGIN}/api/mcp`);
    expect(t.indexOf("もう 1 本つくる")).toBeLessThan(t.indexOf("STEP 1"));
    // ログイン前の見出しとひとことは出さない
    expect(t).not.toContain("つくるのは、あなたの AI。");
  });

  it("投稿が 1 件も無い人には、一覧の代わりにログイン前の見出しとつなぎ方（開いたまま）", () => {
    const html = draw({ kind: "games", games: [] });
    const t = text(html);
    expect(t).not.toContain("あなたのゲーム");
    expect(t).toContain("ゲームを つくる");
    expect(t).toContain("STEP 1 AI につなぐ");
    expect(t).toContain(`${ORIGIN}/api/mcp`);
    expect(t).toContain("ログアウト");
    expect(html).not.toContain("me-more");
    expect(html).not.toMatch(/>ログイン</);
  });

  it("操作の途中のカードはボタンを押せない", () => {
    const g = game(1);
    const html = draw({ kind: "games", games: [g] }, { busy: g.post_id });
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>非公開にする</);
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
    const html = draw({ kind: "games", games: [game(1)] }, { message: failed });
    expect(count(html, failed)).toBe(1);
  });

  it("どの状態でも、帯の「GameFeed」で遊ぶ側（`/`）へ戻れる", () => {
    for (const state of [{ kind: "guest" }, { kind: "games", games: [] }] as MeState[]) {
      expect(draw(state)).toContain('<a href="/">GameFeed</a>');
    }
  });
});
