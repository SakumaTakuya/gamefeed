// ホームの見本（開発サーバだけ。`/dev/home`、`/dev/home?best=23`）。
// キャンバス「GameFeed 主な画面」の「ホーム /」と見比べる（#301）。
import { useEffect } from "react";
import { loadChannelFonts } from "../fonts.ts";
import { HomeScreen } from "../home/HomeScreen.tsx";

export function HomeSamples() {
  useEffect(loadChannelFonts, []);
  const best = Number(new URLSearchParams(location.search).get("best"));
  return (
    <HomeScreen slotName="ゴールデン" best={best >= 1 ? { reached: best, avg: 58.2 } : null} />
  );
}
