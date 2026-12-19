// ホームの見本（開発サーバだけ。`/dev/home`、`/dev/home?best=23&games`）。
// キャンバス「GameFeed 主な画面」の「ホーム /」と見比べる（#301）。
import { useEffect } from "react";
import { loadChannelFonts } from "../fonts.ts";
import { HomeScreen } from "../home/HomeScreen.tsx";

export function HomeSamples() {
  useEffect(loadChannelFonts, []);
  const best = Number(new URLSearchParams(location.search).get("best"));
  const id = (n: number) => `01M782MV00TMYMTHTGG5C6KS0${n}`;
  // サムネは見本では読めないので、色の地に動詞の形で出す
  const games = new URLSearchParams(location.search).has("games")
    ? [
        {
          postId: id(1),
          title: "ほしキャッチ",
          verb: "うけとめろ！",
          handle: "taku-sakuma",
          thumb: false,
        },
        {
          postId: id(2),
          title: "もぐらたたき",
          verb: "たたけ！",
          handle: "taku-sakuma",
          thumb: false,
        },
        { postId: id(3), title: "あめよけ", verb: "よけろ！", handle: "taku-sakuma", thumb: false },
      ]
    : [];
  return (
    <HomeScreen
      slotName="ゴールデン"
      best={best >= 1 ? { reached: best, avg: 58.2 } : null}
      games={games}
    />
  );
}
