// 画面は 4 種だけ（お題一覧、ラン、ラン結果、投稿の試遊）＋運営画面。CLAUDE.md 参照。
// ラン再生は domain の状態機械を呼ぶだけの薄い殻にする。
import { lazy, Suspense } from "react";
import { DraftPage } from "./draft/DraftPage.tsx";
import { GamePage } from "./game/GamePage.tsx";
import { HarnessPage } from "./harness/HarnessPage.tsx";
import { HomePage } from "./home/HomePage.tsx";
import { MePage } from "./me/MePage.tsx";
import { RestorePage } from "./mod/RestorePage.tsx";
import { routeOf } from "./route.ts";
import { RunPage } from "./run/RunPage.tsx";
import { SoundTrial } from "./sound/SoundTrial.tsx";
import { isSoundTrial } from "./sound/trial.ts";

// チャンネルの絵の見本（#321。開発サーバだけ）
const ChannelSamples = import.meta.env.DEV
  ? lazy(() => import("./dev/ChannelSamples.tsx").then((m) => ({ default: m.ChannelSamples })))
  : null;

// 「作る」ページの見本（#347。開発サーバだけ）
const MeSamples = import.meta.env.DEV
  ? lazy(() => import("./dev/MeSamples.tsx").then((m) => ({ default: m.MeSamples })))
  : null;

// ゲームページの結果の幕の見本（#362。開発サーバだけ）
const GameSamples = import.meta.env.DEV
  ? lazy(() => import("./dev/GameSamples.tsx").then((m) => ({ default: m.GameSamples })))
  : null;

// ホームの見本（#301。開発サーバだけ。`/dev/home?best=23`）
const HomeSamples = import.meta.env.DEV
  ? lazy(() => import("./dev/HomeSamples.tsx").then((m) => ({ default: m.HomeSamples })))
  : null;

export function App() {
  if (HomeSamples && location.pathname === "/dev/home") {
    return (
      <Suspense fallback={null}>
        <HomeSamples />
      </Suspense>
    );
  }
  if (GameSamples && location.pathname === "/dev/game") {
    return (
      <Suspense fallback={null}>
        <GameSamples />
      </Suspense>
    );
  }
  if (ChannelSamples && location.pathname === "/dev/channel") {
    return (
      <Suspense fallback={null}>
        <ChannelSamples />
      </Suspense>
    );
  }
  if (MeSamples && location.pathname === "/dev/me") {
    return (
      <Suspense fallback={null}>
        <MeSamples />
      </Suspense>
    );
  }
  const route = routeOf(location.pathname);
  if (route.page === "draft") return <DraftPage postId={route.postId} />;
  if (route.page === "game") return <GamePage postId={route.postId} />;
  if (route.page === "restore") return <RestorePage postId={route.postId} />;
  if (route.page === "harness") return <HarnessPage postId={route.postId} />;
  if (route.page === "me") return <MePage />;
  if (route.page === "run") {
    // 音の試し（#389 の 1 本目。3 本目で消す）。押す前は鳴らせないので、自動で始めずに「スタート」を待つ
    const trial = isSoundTrial(location.search);
    return (
      <>
        <RunPage source={{ kind: "endless", fromRun: route.fromRun }} waitStart={trial} />
        {trial && <SoundTrial />}
      </>
    );
  }
  if (route.page === "daily") return <RunPage source={{ kind: "daily", link: route.link }} />;
  return <HomePage />;
}
