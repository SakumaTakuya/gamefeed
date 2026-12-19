// ゲームページの結果の幕の見本（開発サーバだけ。`/dev/game?state=calibrated|waiting|new|timeout|liked`）。
// キャンバス「GameFeed 主な画面」の「ゲームページ 結果」と見比べる（#362）。
import { useEffect } from "react";
import { loadChannelFonts } from "../fonts.ts";
import { GameResult, type ResultView } from "../game/GameResult.tsx";

const RATIOS = [4, 7, 10, 16, 24, 35, 49, 66, 82, 96, 100, 90, 76, 58, 44, 31, 20, 13, 8, 5];
const MINE = 13;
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
    bars: RATIOS.map((r, i) => ({ ratio: r / 100, mine: i === MINE })),
    mineAt: (MINE + 0.5) / RATIOS.length,
  },
  author: null,
  shareText: "ほしキャッチ で 42 点。→",
};
const states: Record<string, ResultView> = {
  calibrated,
  liked: { ...calibrated, like: { liked: true, count: 39 } },
  // 今の偏差値がまだ届いていない
  waiting: { ...calibrated, word: null, deviation: null },
  // 校正前
  new: {
    ...calibrated,
    title: "もぐらたたき",
    byline: "@taku-sakuma",
    word: null,
    deviation: null,
    stats: null,
    histogram: null,
    like: { liked: false, count: null },
    author: "つくった人は 38 点",
  },
  timeout: {
    ...calibrated,
    main: "—",
    sub: "時間切れ",
    word: null,
    deviation: null,
    shareText: null,
    histogram: {
      from: 0,
      to: 80,
      bars: RATIOS.map((r) => ({ ratio: r / 100, mine: false })),
      mineAt: null,
    },
  },
};

export function GameSamples() {
  useEffect(loadChannelFonts, []);
  const state = new URLSearchParams(location.search).get("state") ?? "calibrated";
  const noop = () => {};
  return (
    // 本番と同じ、縦長 9:16 の枠
    <main
      style={{
        position: "fixed",
        inset: 0,
        display: "grid",
        placeItems: "center",
        background: "#000",
      }}
    >
      <div
        style={{
          position: "relative",
          height: "min(100dvh, calc(100vw * 16 / 9))",
          aspectRatio: "9 / 16",
          overflow: "hidden",
        }}
      >
        <GameResult
          view={states[state] ?? calibrated}
          shareUrl={`${location.origin}/g/01M782MV00TMYMTHTGG5C6KS3T`}
          reportNote={state === "reported" ? "通報しました" : null}
          onAgain={noop}
          onLike={noop}
          onReport={noop}
        />
      </div>
    </main>
  );
}
