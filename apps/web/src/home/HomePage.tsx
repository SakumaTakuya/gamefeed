// ホームの配線（/。#301）。端末が覚えている最高の記録と、今の時間帯を読んで `HomeScreen` に渡す。
import { useEffect, useState } from "react";
import { loadChannelFonts } from "../fonts.ts";
import { bestRun } from "../run/best.ts";
import { SLOT_NAME, slotAt } from "../run/channel.ts";
import { fetchNewGames, type NewGame } from "./api.ts";
import { HomeScreen } from "./HomeScreen.tsx";

export function HomePage() {
  useEffect(loadChannelFonts, []);
  // localStorage に触るだけで例外になる端末がある。`bestRun` の中で受ける
  const [best] = useState(() =>
    bestRun({
      getItem: (k) => window.localStorage.getItem(k),
      setItem: (k, v) => window.localStorage.setItem(k, v),
    }).read(),
  );
  // 新しいゲームは後から届く。届くまで・読めなかったときは、見出しごと出さない（「はじめる」を待たせない）
  const [games, setGames] = useState<NewGame[]>([]);
  useEffect(() => {
    let alive = true;
    void fetchNewGames().then((g) => {
      if (alive) setGames(g);
    });
    return () => {
      alive = false;
    };
  }, []);
  return (
    <HomeScreen slotName={SLOT_NAME[slotAt(new Date().getHours())]} best={best} games={games} />
  );
}
