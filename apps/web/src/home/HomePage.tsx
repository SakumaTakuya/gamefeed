// ホームの配線（/。#301）。端末が覚えている最高の記録・今日の特番の記録と、今の時間帯を読んで `HomeScreen` に渡す。
import { useEffect, useReducer, useState } from "react";
import { loadChannelFonts } from "../fonts.ts";
import { fetchToday, type Today } from "../run/api.ts";
import { bestRun } from "../run/best.ts";
import { SLOT_NAME, slotAt } from "../run/channel.ts";
import { dailyRecords, homeCard, keepToday } from "../run/daily.ts";
import { fetchNewGames, type NewGame } from "./api.ts";
import { HomeScreen } from "./HomeScreen.tsx";

// localStorage に触るだけで例外になる端末がある。`bestRun` と `dailyRecords` の中で受ける
const store = {
  getItem: (k: string) => window.localStorage.getItem(k),
  setItem: (k: string, v: string) => window.localStorage.setItem(k, v),
};
const best = bestRun(store);
const special = dailyRecords(store);

export function HomePage({ onStart }: { onStart: () => void }) {
  useEffect(loadChannelFonts, []);
  // 開いたままのホームに戻ってきた回数。「戻る」でそのまま復元された（bfcache）ときと、タブが表示に戻ったとき。
  // 遊んだ後の記録と、日が替わったかもしれない今日のお題を読み直す
  const [visit, comeBack] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    const onShow = (e: PageTransitionEvent) => e.persisted && comeBack();
    const onVisible = () => !document.hidden && comeBack();
    window.addEventListener("pageshow", onShow);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.removeEventListener("pageshow", onShow);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);
  // 今日の特番と新しいゲームは後から届く。届くまで・読めなかったときは出さない（「はじめる」を待たせない）
  const [today, setToday] = useState<Today | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: 戻ってくるたびに読み直す
  useEffect(() => {
    let alive = true;
    void fetchToday().then((t) => {
      if (alive) setToday((prev) => keepToday(prev, t, Date.now()));
    });
    return () => {
      alive = false;
    };
  }, [visit]);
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
  const played = today?.theme ? special.find({ theme: today.theme, date: today.date }) : null;
  return (
    <HomeScreen
      slotName={SLOT_NAME[slotAt(new Date().getHours())]}
      best={best.read()}
      special={homeCard(today, played)}
      games={games}
      onStart={onStart}
    />
  );
}
