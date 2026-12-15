// 「作る」ページの見本（開発サーバだけ。`/dev/me`）。ログインの前後と、状態ごとの行を並べて見る。
import { useEffect } from "react";
import { loadChannelFonts } from "../fonts.ts";
import { MeScreen, type MeState } from "../me/MeScreen.tsx";
import type { MyGameRow } from "../me/me.ts";

const base: MyGameRow = {
  post_id: "01M782MV00TMYMTHTGG5C6KS3T",
  title: "ほしキャッチ",
  status: "public",
  url: "",
  trial_url: "",
  calibration: "calibrated",
  plays: 128,
  likes: 9,
  author_score: 12,
  published_at: "2026-12-13T03:00:00.000Z",
  updated_at: "2026-12-13T03:00:00.000Z",
  thumb: true,
};
const g = (n: number, over: Partial<MyGameRow>): MyGameRow => ({
  ...base,
  post_id: `${base.post_id.slice(0, 24)}${String(n).padStart(2, "0")}`,
  ...over,
});
const games: MyGameRow[] = [
  g(1, {}),
  g(2, {
    title: "もぐらたたき",
    calibration: "uncalibrated",
    calibration_remaining: 3,
    thumb: false,
    plays: 2,
    likes: 0,
  }),
  g(3, {
    title: "スパッと",
    calibration: "uncalibrated",
    calibration_remaining: 1,
    plays: 4,
    likes: 1,
  }),
  g(4, {
    title: "ながおし",
    status: "draft",
    author_score: null,
    published_at: null,
    thumb: false,
    plays: 0,
    likes: 0,
  }),
  g(5, { title: "やじるしフリック", status: "unpublished", trial_url: null }),
  g(6, { title: "ハードル", calibration: "invalid", thumb: false, plays: 21, likes: 0 }),
  g(7, {
    title: "まるタップ",
    status: "restricted",
    trial_url: null,
    restricted_reason: { broken: 2, loud: 1 },
  }),
];

const STATES: Record<string, MeState> = {
  guest: { kind: "guest" },
  games: { kind: "games", games },
  empty: { kind: "games", games: [] },
  failed: { kind: "failed", detail: "500" },
};

export function MeSamples() {
  useEffect(loadChannelFonts, []);
  const name = new URLSearchParams(location.search).get("state") ?? "guest";
  const noop = () => {};
  return (
    <MeScreen
      state={STATES[name] ?? { kind: "guest" }}
      origin={location.origin}
      ai={new URLSearchParams(location.search).get("ai") === "claude" ? "claude" : "muse"}
      connectOpen={new URLSearchParams(location.search).has("open")}
      busy={null}
      message={null}
      onAi={noop}
      onToggleConnect={noop}
      onCopy={noop}
      onSignIn={noop}
      onSignOut={noop}
      onAction={noop}
    />
  );
}
