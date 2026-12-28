// 画面は 4 種だけ（お題一覧、ラン、ラン結果、投稿の試遊）＋運営画面。CLAUDE.md 参照。
// ラン再生は domain の状態機械を呼ぶだけの薄い殻にする。
import { lazy, Suspense, useEffect, useReducer, useState } from "react";
import { DraftPage } from "./draft/DraftPage.tsx";
import { GamePage } from "./game/GamePage.tsx";
import { HarnessPage } from "./harness/HarnessPage.tsx";
import { HomePage } from "./home/HomePage.tsx";
import { MePage } from "./me/MePage.tsx";
import { RestorePage } from "./mod/RestorePage.tsx";
import { openedAt, placeStep } from "./place.ts";
import { routeOf } from "./route.ts";
import { RunPage } from "./run/RunPage.tsx";
import { createHostSound, isSoundPreview } from "./sound/host-sound.ts";
import { SoundContext } from "./sound/SoundButton.tsx";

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
  return <Pages />;
}

/** 本番の画面。ホームの「はじめる」だけは、ページを読み込み直さずに移る（`place.ts`） */
function Pages() {
  const [place, go] = useReducer(placeStep, location.pathname, openedAt);
  useEffect(() => {
    const onPop = () => go({ type: "pop", path: location.pathname });
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);
  // Host の音は、ページの間に 1 つ（hd#A.13）。曲と音量が決まるまでは、印つきで開いたページだけ（#402）。
  // 成績表で URL が替わっても続くように、開いたときの印を覚える
  const [sound] = useState(() => (isSoundPreview(location.search) ? createHostSound() : null));
  useEffect(() => sound?.listen(), [sound]);
  const start = () => {
    history.pushState(null, "", "/endless");
    go({ type: "start" });
  };
  return (
    <SoundContext value={sound}>
      <Page key={place.n} path={place.path} autoStart={place.autoStart} onStart={start} />
    </SoundContext>
  );
}

function Page(props: { path: string; autoStart: boolean; onStart: () => void }) {
  const route = routeOf(props.path);
  if (route.page === "draft") return <DraftPage postId={route.postId} />;
  if (route.page === "game") return <GamePage postId={route.postId} />;
  if (route.page === "restore") return <RestorePage postId={route.postId} />;
  if (route.page === "harness") return <HarnessPage postId={route.postId} />;
  if (route.page === "me") return <MePage />;
  if (route.page === "run") {
    return (
      <RunPage source={{ kind: "endless", fromRun: route.fromRun }} autoStart={props.autoStart} />
    );
  }
  if (route.page === "daily") return <RunPage source={{ kind: "daily", link: route.link }} />;
  return <HomePage onStart={props.onStart} />;
}
