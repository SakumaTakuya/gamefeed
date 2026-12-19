// ゲームページの結果の幕（run#A.14「結果の幕の並び」、#362）。
// 絵は、キャンバス「GameFeed 主な画面」の「ゲームページ 結果」。
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { GameResult, type ResultView } from "../src/game/GameResult.tsx";

const noop = () => {};
const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();

const calibrated: ResultView = {
  kind: "result",
  title: "ほしキャッチ",
  byline: "@taku-sakuma・1,204 回あそばれた",
  main: "42 点",
  sub: null,
  word: "好評！",
  like: { liked: false, count: 38 },
  canReport: true,
  deviation: "62.0",
  stats: { plays: 1204, likes: 38 },
  histogram: {
    from: 0,
    to: 80,
    bars: [
      { ratio: 0.5, mine: false },
      { ratio: 1, mine: true },
      { ratio: 0, mine: false },
      { ratio: 0.5, mine: false },
    ],
    mineAt: 0.375,
  },
  author: null,
  shareText: "ほしキャッチ で 42 点。→",
};
const render = (view: ResultView, reportNote: string | null = null) =>
  renderToStaticMarkup(
    <GameResult
      view={view}
      shareUrl="https://gamefeed.example/g/01M782MV00TMYMTHTGG5C6KS3T"
      reportNote={reportNote}
      onAgain={noop}
      onLike={noop}
      onReport={noop}
    />,
  );

describe("GameResult", () => {
  it("R-run.A14-12 上から、帯・題と作者・いいね・ひとこと・点数・図・もう一回・共有・ほかのゲーム・通報の順", () => {
    const html = render(calibrated);
    const order = [
      "GameFeed",
      "1 本だけ",
      "ほしキャッチ",
      "@taku-sakuma・1,204 回あそばれた",
      "♡ 38",
      "好評！",
      "42 点",
      "あなたはここ！ 62.0",
      "0 みんなの点数 80",
      "もう一回",
      "X",
      "共有する",
      "ほかのゲームを続けて遊ぶ",
      "通報",
    ];
    const t = text(html);
    let at = -1;
    for (const part of order) {
      const next = t.indexOf(part, at + 1);
      expect(next, `${part} が順に出る: ${t}`).toBeGreaterThan(at);
      at = next;
    }
  });

  it("R-run.A14-12 帯の「GameFeed」はホーム（`/`）へ、「ほかのゲームを続けて遊ぶ」はエンドレス（`/endless`）へ", () => {
    const html = render(calibrated);
    expect(html).toContain('<a href="/">GameFeed</a>');
    expect(html).toContain('<a href="/endless">ほかのゲームを続けて遊ぶ</a>');
  });

  it("R-run.A14-12 自分の棒に印。「あなたはここ！」は棒の位置に置く。偏差値がまだなら数字なし", () => {
    const html = render(calibrated);
    expect(html.split("data-mine").length - 1).toBe(1);
    expect(html).toContain("--at:0.375");
    // 図は絵として読まれる。自分の点数と偏差値を説明の文に入れる
    expect(html).toContain(
      'aria-label="みんなの点数の分布（0 点から 80 点）。あなたは 42 点、偏差値 62.0"',
    );
    const waiting = render({ ...calibrated, deviation: null, word: null });
    expect(text(waiting)).toContain("あなたはここ！ 0 みんなの点数");
    expect(waiting).toContain('aria-label="みんなの点数の分布（0 点から 80 点）。あなたは 42 点"');
    expect(text(waiting)).not.toContain("好評！");
  });

  it("R-run.A14-4 いいね済みは「♥」で、押せない。数が無い（校正前）ときは言葉で出す", () => {
    const liked = render({ ...calibrated, like: { liked: true, count: 39 } });
    expect(text(liked)).toContain("♥ 39");
    expect(liked).toMatch(/<button[^>]*disabled=""[^>]*aria-pressed="true"/);
    expect(text(render({ ...calibrated, like: { liked: false, count: null } }))).toContain(
      "♡ いいね",
    );
    expect(text(render({ ...calibrated, like: { liked: true, count: null } }))).toContain(
      "♥ いいね済み",
    );
    // 投稿が読めていなければ出さない
    expect(text(render({ ...calibrated, like: null }))).not.toMatch(/[♡♥]/);
  });

  it("R-run.A14-11 校正前の投稿は、図の代わりに「つくった人は n 点」。ひとこと・「あなたはここ！」は無い", () => {
    const t = text(
      render({
        ...calibrated,
        byline: "@taku-sakuma",
        word: null,
        deviation: null,
        stats: null,
        histogram: null,
        like: { liked: false, count: null },
        author: "つくった人は 38 点",
      }),
    );
    expect(t).toContain("42 点 つくった人は 38 点 もう一回");
    expect(t).not.toContain("あなたはここ！");
    expect(t).not.toContain("みんなの点数");
  });

  it("R-run.A14-1 時間切れ・エラーは点数の代わりに「—」と理由。共有は出さず、図に印は無い", () => {
    const html = render({
      ...calibrated,
      main: "—",
      sub: "時間切れ",
      word: null,
      deviation: null,
      shareText: null,
      histogram: {
        ...calibrated.histogram!,
        bars: calibrated.histogram!.bars.map((b) => ({ ...b, mine: false })),
        mineAt: null,
      },
    });
    const t = text(html);
    expect(t).toContain("— 時間切れ 0 みんなの点数 80 もう一回 ほかのゲームを続けて遊ぶ");
    expect(html).not.toContain("data-mine");
    expect(t).not.toContain("あなたはここ！");
  });

  it("R-run.A14-5 通報は、投稿が読めているときだけ。送ったあとは結果の文に替わる", () => {
    expect(text(render({ ...calibrated, canReport: false }))).not.toContain("通報");
    const done = text(render(calibrated, "通報しました"));
    expect(done).toContain("通報しました");
    expect(done.endsWith("通報しました")).toBe(true);
  });
});
