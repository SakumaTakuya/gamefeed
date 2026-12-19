// ホーム（/。hd#A.12、#301）。絵は、キャンバス「GameFeed 主な画面」の「ホーム /」。
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { HomeScreen } from "../src/home/HomeScreen.tsx";

const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();

describe("R-hd.A12-1 ホーム", () => {
  it("上から、帯、エンドレスのカード（これまでの最高、「はじめる」）、赤い帯「ゲームをつくる」", () => {
    const html = renderToStaticMarkup(
      <HomeScreen slotName="ゴールデン" best={{ reached: 23, avg: 58.2 }} />,
    );
    expect(text(html)).toBe(
      "GameFeed ゴールデン ずっと続く エンドレス これまでの最高 23 本 ／ 総合偏差値 58.2 はじめる " +
        "ゲームをつくる AI に頼んで、数秒のゲームを出す ›",
    );
  });

  it("「はじめる」は `/endless` へ、「ゲームをつくる」は `/me` へ。開いたら 1 回押せば遊べる", () => {
    const html = renderToStaticMarkup(<HomeScreen slotName="朝の部" best={null} />);
    expect(html).toContain('<a class="hm-btn" href="/endless">はじめる</a>');
    expect(html).toContain('<a class="hm-make" href="/me">');
    // リンクはこの 2 本だけ（帯の「GameFeed」は、ここがホームなのでリンクにしない）
    expect(html.split("<a ").length - 1).toBe(2);
  });

  it("R-hd.A12-2 この端末に記録が無ければ、最高の行を出さない", () => {
    const html = renderToStaticMarkup(<HomeScreen slotName="深夜の部" best={null} />);
    expect(text(html)).toBe(
      "GameFeed 深夜の部 ずっと続く エンドレス はじめる ゲームをつくる AI に頼んで、数秒のゲームを出す ›",
    );
  });

  it("「今日の特番」と「新しいゲーム」は、まだ出さない（デイリーと、読む API ができてから）", () => {
    const html = renderToStaticMarkup(<HomeScreen slotName="ゴールデン" best={null} />);
    expect(html).not.toContain("今日の特番");
    expect(html).not.toContain("新しいゲーム");
  });
});
