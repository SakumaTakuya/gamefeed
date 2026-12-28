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
      <HomeScreen
        slotName="ゴールデン"
        best={{ reached: 23, avg: 58.2 }}
        games={[]}
        special={null}
      />,
    );
    expect(text(html)).toBe(
      "GameFeed ゴールデン ずっと続く エンドレス これまでの最高 23 本 ／ 総合偏差値 58.2 はじめる " +
        "ゲームをつくる AI に頼んで、数秒のゲームを出す ›",
    );
  });

  it("「はじめる」は `/endless` へ、「ゲームをつくる」は `/me` へ。開いたら 1 回押せば遊べる", () => {
    const html = renderToStaticMarkup(
      <HomeScreen slotName="朝の部" best={null} games={[]} special={null} />,
    );
    expect(html).toContain('<a class="hm-btn" href="/endless">はじめる</a>');
    expect(html).toContain('<a class="hm-make" href="/me">');
    // リンクはこの 2 本だけ（帯の「GameFeed」は、ここがホームなのでリンクにしない）
    expect(html.split("<a ").length - 1).toBe(2);
  });

  it("R-hd.A12-2 この端末に記録が無ければ、最高の行を出さない", () => {
    const html = renderToStaticMarkup(
      <HomeScreen slotName="深夜の部" best={null} games={[]} special={null} />,
    );
    expect(text(html)).toBe(
      "GameFeed 深夜の部 ずっと続く エンドレス はじめる ゲームをつくる AI に頼んで、数秒のゲームを出す ›",
    );
  });

  it("R-hd.A12-4 今日の特番（まだ）: エンドレスのカードの下に、札・題・本数・「あそぶ」", () => {
    const html = renderToStaticMarkup(
      <HomeScreen
        slotName="ゴールデン"
        best={null}
        games={[]}
        special={{
          state: "new",
          title: "はやく押せ",
          sub: "10 本・まだ遊んでいません",
          button: "あそぶ",
          href: "/t/reflex/2026-12-27",
        }}
      />,
    );
    expect(text(html)).toContain(
      "はじめる 今日の特番 はやく押せ 10 本・まだ遊んでいません あそぶ ゲームをつくる",
    );
    expect(html).toContain('href="/t/reflex/2026-12-27"');
  });

  it("R-hd.A12-4 今日の特番（遊んだ後）: 平均偏差値、記号列、「次の特番は 0 時から」、成績表へのリンク", () => {
    const html = renderToStaticMarkup(
      <HomeScreen
        slotName="ゴールデン"
        best={null}
        games={[]}
        special={{
          state: "done",
          title: "はやく押せ",
          avg: "52.2",
          symbols: "◎×—",
          href: "/r/01M782MV00TMYMTHTGG5C6KS3A",
        }}
      />,
    );
    expect(text(html)).toContain(
      "今日の特番 はやく押せ 52.2 ◎ × — 次の特番は 0 時から 成績表を見る › ゲームをつくる",
    );
    expect(html).toContain('href="/r/01M782MV00TMYMTHTGG5C6KS3A"');
    expect(html).not.toContain("あそぶ");
  });

  it("お題が無い・読めないときは「今日の特番」を出さない。新しいゲームが 1 本も無ければ、見出しごと出さない", () => {
    const html = renderToStaticMarkup(
      <HomeScreen slotName="ゴールデン" best={null} games={[]} special={null} />,
    );
    expect(html).not.toContain("今日の特番");
    expect(html).not.toContain("新しいゲーム");
  });

  it("R-hd.A12-3 新しいゲーム: エンドレスのカードと赤い帯の間に、題と作者。押すとゲームページ", () => {
    const A = "01M782MV00TMYMTHTGG5C6KS01";
    const B = "01M782MV00TMYMTHTGG5C6KS02";
    const html = renderToStaticMarkup(
      <HomeScreen
        slotName="ゴールデン"
        best={null}
        special={null}
        games={[
          {
            postId: A,
            title: "ほしキャッチ",
            verb: "うけとめろ！",
            handle: "taku-sakuma",
            thumb: true,
          },
          { postId: B, title: "もぐらたたき", verb: "たたけ！", handle: "newbie", thumb: false },
        ]}
      />,
    );
    expect(text(html)).toBe(
      "GameFeed ゴールデン ずっと続く エンドレス はじめる 新しいゲーム " +
        "ほしキャッチ @taku-sakuma たたけ！ もぐらたたき @newbie " +
        "ゲームをつくる AI に頼んで、数秒のゲームを出す ›",
    );
    expect(html).toContain(`<a href="/g/${A}">`);
    expect(html).toContain(`<a href="/g/${B}">`);
    // サムネがあれば絵（飾り。題は隣に文字で出ている）、無ければ色の地に動詞
    expect(html).toContain(
      `<img class="hm-thumb" src="/api/posts/${A}/thumb" alt="" loading="lazy"/>`,
    );
    expect(html).not.toContain(`/api/posts/${B}/thumb`);
  });
});
