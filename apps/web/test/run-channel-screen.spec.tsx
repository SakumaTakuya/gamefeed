// ラン画面の組み立て（hd#A.1〜A.9）。進行（`RunView`）から、どの画面を出し、帯・色の組・熱・声に何を渡すかを決める。
// 進行は読むだけで、変えない（H3）。
import type { RunHostState } from "@gamefeed/domain";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { RunReport } from "../src/run/api.ts";
import { Cover, Notice } from "../src/run/Channel.tsx";
import { chromeOf, screenOf, voicesFeed, voicesStep } from "../src/run/channel.ts";
import type { FlashView, RunView } from "../src/run/controller.ts";
import { OwnReportScreen, RunScreen } from "../src/run/RunScreen.tsx";

const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();

type Outcome = RunHostState["outcomes"][number];
/** 進行の状態のうち、画面が読むものだけを書く */
function run(over: {
  phase: RunHostState["phase"];
  outcomes?: Outcome[];
  lives?: number | null;
  ended?: RunHostState["ended"];
  current?: { turn: number; lap?: number } | null;
  next?: { turn: number; lap?: number } | null;
  loadSkips?: number;
}): RunHostState {
  const slot = (t: { turn: number; lap?: number }) => ({
    iframe: t.turn + 1,
    frame: "INITED",
    turn: { turn: t.turn, index: t.turn, lap: t.lap ?? 0, speed: 1 },
  });
  return {
    phase: over.phase,
    outcomes: over.outcomes ?? [],
    lives: over.lives === undefined ? 3 : over.lives,
    ended: over.ended ?? null,
    loadSkips: over.loadSkips ?? 0,
    current: over.current ? slot(over.current) : null,
    pending: over.next ? [slot(over.next)] : [],
  } as unknown as RunHostState;
}
const meta = { title: "ほしキャッチ", verb: "うけとめろ！", input: "drag", duration: 300 } as const;
function view(r: RunHostState, over: Partial<RunView> = {}): RunView {
  const head = r.pending[0];
  return {
    run: r,
    frames: [],
    startable: false,
    next: head ? { meta, lap: head.turn.lap, turn: head.turn.turn } : null,
    current: meta,
    flash: null,
    report: { kind: "none" },
    finale: false,
    deviations: [],
    unsettled: 0,
    titles: {},
    ...over,
  } as RunView;
}
const flash = (over: Partial<FlashView>): FlashView => ({
  via: "guest",
  score: 12,
  miss: false,
  replied: false,
  deviation: null,
  ...over,
});
const report: RunReport = {
  run_id: "01M782MV00TMYMTHTGG5C6KS3A",
  mode: "endless",
  ended: "lives",
  reached: 3,
  avg_deviation: 52.1,
  symbols: null,
  turns: [],
};
const noop = () => {};
const draw = (v: RunView, more: { busy?: boolean } = {}) =>
  renderToStaticMarkup(
    <RunScreen
      view={v}
      startSlot="asa"
      shareUrl={`https://gamefeed.example/r/${report.run_id}`}
      busy={more.busy ?? false}
      onBegin={noop}
      onAgain={noop}
      onRetryFinish={noop}
      onSkipFinale={noop}
    />,
  );

describe("R-hd.A7-2 screenOf（どの画面を出すか。hd#A.1）", () => {
  const s = (phase: string, ended: string | null = null, report = false, finale = false) =>
    screenOf({ phase, ended, report, finale });
  it("ランの中は、進行の段階で決まる", () => {
    expect(s("idle")).toBe("cover");
    expect(s("swap")).toBe("swap");
    expect(s("interlude")).toBe("interlude");
    expect(s("resuming")).toBe("interlude");
    expect(s("running")).toBe("game");
    expect(s("flash")).toBe("result");
  });
  it("終わった後は、放送終了 → 結果発表 → 成績表。通信エラーは成績表を出さない（run#A.6）", () => {
    expect(s("closing", "lives")).toBe("offair");
    expect(s("finished", "lives")).toBe("offair");
    expect(s("finished", "lives", true, true)).toBe("finale");
    expect(s("finished", "lives", true, false)).toBe("report");
    expect(s("finished", "error")).toBe("notice");
    expect(s("finished", "error", true, true)).toBe("notice");
  });
});

describe("R-hd.A3-1 chromeOf（帯・色の組・熱・舞台の動き。hd#A.2、A.3、A.5、A.6）", () => {
  it("ランの外（表紙、終わった後）は、帯に手番も残機も出さない", () => {
    expect(chromeOf(view(run({ phase: "idle", next: { turn: 0 } })), "asa")).toMatchObject({
      turn: null,
      lives: null,
      slot: "asa",
      heat: 0,
      punch: null,
      lost: false,
    });
    const done = view(
      run({ phase: "finished", ended: "lives", outcomes: ["ok", "miss"], lives: 0 }),
    );
    expect(chromeOf(done, "asa")).toMatchObject({ turn: null, lives: null, heat: 0, lost: false });
  });

  it("帯の手番は、結果の間は終わった手番、番組替わりと幕間は次の手番", () => {
    const outcomes: Outcome[] = ["ok", "ok"];
    const during = (phase: RunHostState["phase"], more: Partial<Parameters<typeof run>[0]> = {}) =>
      chromeOf(view(run({ phase, outcomes, ...more })), "asa").turn;
    expect(during("flash", { current: { turn: 1 } })).toBe(2);
    expect(during("swap", { next: { turn: 2 } })).toBe(3);
    expect(during("interlude", { next: { turn: 2 } })).toBe(3);
    expect(during("running", { current: { turn: 2 } })).toBe(3);
    expect(during("resuming", { current: { turn: 2 } })).toBe(3);
  });

  it("色の組は、始めの組と、番組替わりの回数で決まる。番組替わりを出した時点で次の組へ移る（H8）", () => {
    const at = (
      phase: RunHostState["phase"],
      n: number,
      more: Partial<Parameters<typeof run>[0]>,
    ) => chromeOf(view(run({ phase, outcomes: Array(n).fill("ok"), ...more })), "asa").slot;
    // 10 本目の結果までは始めの組
    expect(at("running", 9, { current: { turn: 9 } })).toBe("asa");
    expect(at("flash", 10, { current: { turn: 9 }, next: { turn: 10 } })).toBe("asa");
    // 番組替わりから次の組
    expect(at("swap", 10, { next: { turn: 10 } })).toBe("gold");
    expect(at("interlude", 10, { next: { turn: 10 } })).toBe("gold");
    expect(at("running", 10, { current: { turn: 10 } })).toBe("gold");
    expect(at("running", 20, { current: { turn: 20 } })).toBe("yoru");
    expect(at("running", 30, { current: { turn: 30 } })).toBe("asa");
    // 終わった後は、最後の手番の組のまま
    expect(at("finished", 12, { ended: "lives" })).toBe("gold");
  });

  it("熱は連続から。ミスで 0 に戻る", () => {
    const heat = (outcomes: Outcome[]) =>
      chromeOf(view(run({ phase: "interlude", outcomes, next: { turn: outcomes.length } })), "asa")
        .heat;
    expect(heat(["ok", "ok", "ok", "ok"])).toBe(2);
    expect(heat(["ok", "ok", "ok", "miss"])).toBe(0);
    expect(heat(["miss", "ok", "skip", "ok"])).toBe(1);
  });

  it("舞台の動きは結果の間だけ。失ったハートの印は、結果から次の幕間まで", () => {
    const miss = run({ phase: "flash", outcomes: ["ok", "miss"], lives: 2, current: { turn: 1 } });
    expect(chromeOf(view(miss, { flash: flash({ miss: true }) }), "asa")).toMatchObject({
      punch: "quake",
      lost: true,
      streak: 0,
    });
    const after = run({
      phase: "interlude",
      outcomes: ["ok", "miss"],
      lives: 2,
      next: { turn: 2 },
    });
    expect(chromeOf(view(after, { flash: flash({ miss: true }) }), "asa")).toMatchObject({
      punch: null,
      lost: true,
    });
    const ok = run({ phase: "flash", outcomes: ["ok", "ok"], current: { turn: 1 } });
    expect(chromeOf(view(ok, { flash: flash({}) }), "asa")).toMatchObject({
      punch: "bump",
      lost: false,
      streak: 2,
    });
  });
});

describe("R-hd.A6-3 視聴者の声の層に渡す値（hd#A.6、A.9、H7）", () => {
  it("結果の間は、いまの結果の声を、手番とひとことの鍵で渡す。応答の前は渡さない", () => {
    const r = run({ phase: "flash", outcomes: ["ok", "ok"], current: { turn: 1 } });
    expect(voicesFeed(view(r, { flash: flash({}) }))).toEqual({
      burst: null,
      key: "",
      front: false,
      playing: false,
    });
    expect(voicesFeed(view(r, { flash: flash({ replied: true, deviation: 55 }) }))).toEqual({
      burst: { word: "kouhyou", count: 12, confetti: 0 },
      key: "1:kouhyou",
      front: false,
      playing: false,
    });
  });

  it("幕間と番組替わりでは手前を通す。鍵は結果のときのまま（もう一度は流さない）", () => {
    const r = run({ phase: "interlude", outcomes: ["ok", "ok"], next: { turn: 2 } });
    const feed = voicesFeed(view(r, { flash: flash({ replied: true, deviation: 55 }) }));
    expect(feed).toMatchObject({ key: "1:kouhyou", front: true, playing: false });
  });

  it("ゲームが動いている間（と「続きから」の間）は playing。声を流さず、残りも消す", () => {
    for (const phase of ["running", "resuming"] as const) {
      const r = run({ phase, outcomes: ["ok"], current: { turn: 1 } });
      expect(voicesFeed(view(r, { flash: flash({ replied: true, deviation: 70 }) }))).toMatchObject(
        {
          burst: null,
          playing: true,
        },
      );
    }
  });

  it("voicesStep: 流す・流れ終わる・消す", () => {
    let pieces: { id: number }[] = [];
    pieces = voicesStep(pieces, { type: "burst", pieces: [{ id: 1 }, { id: 2 }] });
    pieces = voicesStep(pieces, { type: "burst", pieces: [{ id: 3 }] });
    expect(pieces.map((p) => p.id)).toEqual([1, 2, 3]);
    pieces = voicesStep(pieces, { type: "done", id: 2 });
    expect(pieces.map((p) => p.id)).toEqual([1, 3]);
    expect(voicesStep(pieces, { type: "clear" })).toEqual([]);
  });
});

describe("R-hd.A3-1 表紙と知らせ（hd#A.4、A.9）", () => {
  it("表紙: 題字、ランの種類の札、「スタート」。ルールを説明しない（B.6）", () => {
    const html = renderToStaticMarkup(<Cover onStart={noop} waiting={null} />);
    expect(text(html)).toBe("GameFeed エンドレス スタート");
    expect(html).not.toContain("ch-cover-record");
    expect(html).toMatch(
      /^<span class="hap ch-cover-hap"><button type="button" class="ch-page ch-rays ch-cover"/,
    );
    expect(html).not.toMatch(/偏差値|残機|ミス|ドリル/);
  });
  it("表紙: 元のランの記録が読めたら、札の下の箱に「この山札の記録」「n 本に挑戦」の 2 行。札は替えない（run#A.14、#366）", () => {
    const html = renderToStaticMarkup(<Cover onStart={noop} waiting={null} record="23 本に挑戦" />);
    expect(text(html)).toBe("GameFeed エンドレス この山札の記録 23 本に挑戦 スタート");
    expect(html).toContain(
      '<span class="ch-cover-record"><small>この山札の記録</small><b>23 本に挑戦</b></span>',
    );
  });
  it("表紙: 最初のゲームを読み込むまでは押せない", () => {
    const html = renderToStaticMarkup(<Cover onStart={null} waiting="読み込んでいます…" />);
    expect(text(html)).toBe("GameFeed エンドレス 読み込んでいます…");
    expect(html).toContain("disabled");
  });
  it("知らせ: 暗い地を持つ", () => {
    const html = renderToStaticMarkup(
      <Notice>
        <p>遊べるゲームがまだありません。</p>
      </Notice>,
    );
    expect(html).toMatch(/^<div class="ch-page ch-dark"/);
  });
});

describe("R-hd.A3-1 RunScreen（帯と舞台を、進行から描く）", () => {
  it("表紙", () => {
    const html = draw(view(run({ phase: "idle", next: { turn: 0 } }), { startable: true }));
    expect(text(html)).toBe("GameFeed エンドレス GameFeed エンドレス スタート");
    expect(html).toContain('class="ch-col" data-slot="asa" data-heat="0"');
  });

  it("幕間: 帯に次の手番、舞台に CH・動詞・入力", () => {
    const html = draw(view(run({ phase: "interlude", next: { turn: 0 } })));
    expect(text(html)).toBe("CH 01 偏差値 --.- CH 01 うけとめろ！ ドラッグ");
  });

  it("ゲームの間は、舞台に Host の層を出さない（帯と、空の声の層だけ）", () => {
    const html = draw(
      view(run({ phase: "running", outcomes: ["ok"], current: { turn: 1 } }), { deviations: [55] }),
    );
    expect(text(html)).toBe("CH 02 偏差値 55.0");
    expect(html).not.toContain("ch-page");
    expect(html).not.toContain("ch-veil");
  });

  it("結果: ひとこと・点数・連続・山。舞台を弾ませる", () => {
    const r = run({ phase: "flash", outcomes: ["ok", "ok"], current: { turn: 1 } });
    const html = draw(
      view(r, { flash: flash({ replied: true, deviation: 61 }), deviations: [50, 61] }),
    );
    expect(text(html)).toBe("CH 02 偏差値 55.5 ▲ 神回！ 12 点 2 連続！ あなたはここ！ 61");
    expect(html).toContain('data-heat="1" data-punch="bump"');
  });

  it("番組替わり: 次の組の名前を出し、色の組はもう次に移っている", () => {
    const r = run({ phase: "swap", outcomes: Array(10).fill("ok"), next: { turn: 10 } });
    const html = draw(view(r));
    expect(text(html)).toContain("番組が替わります このあとは ゴールデン");
    expect(html).toContain('data-slot="gold"');
  });

  it("放送終了: 記録を送る間と、成績表を受け取れなかったとき", () => {
    const closing = run({ phase: "closing", ended: "lives", outcomes: ["miss"], lives: 0 });
    expect(text(draw(view(closing)))).toBe("GameFeed エンドレス 放送終了 記録を送っています…");
    const failed = run({ phase: "finished", ended: "lives", outcomes: ["miss"], lives: 0 });
    expect(text(draw(view(failed, { report: { kind: "failed" } })))).toBe(
      "GameFeed エンドレス 放送終了 成績表を受け取れませんでした。 もう一度受け取る もう一回",
    );
    const abandoned = run({ phase: "finished", ended: "abandoned" });
    expect(text(draw(view(abandoned, { report: { kind: "loading" } })))).toBe(
      "GameFeed エンドレス 中断 成績表を読み込んでいます…",
    );
  });

  it("R-run.A14-10 自分のランを開いたときの成績表。結果発表は挟まず、遊び終えたときと同じ成績表を出す", () => {
    const own = (busy: boolean) =>
      renderToStaticMarkup(
        <OwnReportScreen
          report={report}
          titles={{}}
          slot="asa"
          shareUrl={`https://gamefeed.example/r/${report.run_id}`}
          busy={busy}
          onAgain={noop}
        />,
      );
    // 遊び終えたときの成績表と、帯も中身も同じ
    const r = run({
      phase: "finished",
      ended: "lives",
      outcomes: ["ok", "miss", "miss"],
      lives: 0,
    });
    // （遊び終えたときの画面には、流し終えた声を置く空の層が残る。それ以外は同じ）
    const played = draw(view(r, { report: { kind: "ready", report } }));
    expect(text(own(false))).toBe(text(played));
    expect(played.startsWith(own(false).replace(/<\/div><\/div>$/, ""))).toBe(true);
    expect(text(own(true))).toContain("読み込んでいます…");
  });

  it("結果発表 → 成績表。成績表には「もう一回」と共有の 2 つ", () => {
    const r = run({
      phase: "finished",
      ended: "lives",
      outcomes: ["ok", "miss", "miss"],
      lives: 0,
    });
    const ready = { report: { kind: "ready", report } } as const;
    expect(text(draw(view(r, { ...ready, finale: true })))).toBe(
      "GameFeed エンドレス 結果発表 3 本 放送 総合 偏差値 --.-",
    );
    const html = draw(view(r, ready));
    expect(text(html)).toBe(
      "GameFeed 結果 エンドレス・終了 3 本 総合偏差値 52.1（参考） 大好評 もう一回 X 共有する ゲームをつくる ›",
    );
    expect(text(draw(view(r, ready), { busy: true }))).toContain("読み込んでいます…");
    // `/r/` から来たランは、見出しの下に元のランの記録を 1 行
    const withRecord = renderToStaticMarkup(
      <RunScreen
        view={view(r, ready)}
        startSlot="asa"
        shareUrl="https://gamefeed.example/r/x"
        busy={false}
        record={{ reached: 23, avg: 52.04 }}
        onBegin={noop}
        onAgain={noop}
        onRetryFinish={noop}
        onSkipFinale={noop}
      />,
    );
    expect(text(withRecord)).toBe(
      "GameFeed 結果 エンドレス・終了 3 本 総合偏差値 52.1（参考） 大好評 この山札の記録 23 本まで、あと 20 本 もう一回 X 共有する ゲームをつくる ›",
    );
    const cover = renderToStaticMarkup(
      <RunScreen
        view={view(run({ phase: "idle", next: { turn: 0 } }), { startable: true })}
        startSlot="asa"
        shareUrl="https://gamefeed.example/r/x"
        busy={false}
        record={{ reached: 23, avg: null }}
        onBegin={noop}
        onAgain={noop}
        onRetryFinish={noop}
        onSkipFinale={noop}
      />,
    );
    expect(text(cover)).toContain("この山札の記録 23 本に挑戦");
  });

  it("通信エラーで終わったランは、成績表を出さずに知らせる（run#A.6）", () => {
    const r = run({ phase: "finished", ended: "error", loadSkips: 3 });
    expect(text(draw(view(r, { report: { kind: "ready", report } })))).toBe(
      "GameFeed エンドレス 通信エラー ゲームを読み込めませんでした。通信の状態を確かめて、もう一度試してください。 もう一回",
    );
  });
});
