// ボタンの振動（hd#A.14、#397）
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GameResult } from "../src/game/GameResult.tsx";
import { Haptic, hapticKind } from "../src/haptic/Haptic.tsx";
import { HomeScreen } from "../src/home/HomeScreen.tsx";
import { Band, Cover } from "../src/run/Channel.tsx";
import type { HostSound } from "../src/sound/host-sound.ts";
import { SoundContext } from "../src/sound/SoundButton.tsx";

afterEach(() => vi.unstubAllGlobals());

/** 端末のふりをする。`isSwitch` は `<input switch>` があるか（iOS 17.4 以降の Safari） */
const on = (d: { isSwitch?: boolean; touch?: number; vibrate?: boolean }) => {
  vi.stubGlobal("document", { createElement: () => (d.isSwitch ? { switch: false } : {}) });
  vi.stubGlobal("navigator", {
    maxTouchPoints: d.touch ?? 0,
    ...(d.vibrate ? { vibrate: () => true } : {}),
  });
};
const iphone = () => on({ isSwitch: true, touch: 5 });
const count = (html: string, tag: string) => html.split(tag).length - 1;

describe("R-hd.A14-1 端末ごとの震わせ方", () => {
  it("iPhone はスイッチ、Android は `navigator.vibrate`、ほかは何もしない", () => {
    iphone();
    expect(hapticKind()).toBe("switch");
    on({ touch: 5, vibrate: true });
    expect(hapticKind()).toBe("vibrate");
    // スイッチの部品が無い古い iOS
    on({ touch: 5 });
    expect(hapticKind()).toBeNull();
    // Mac の Safari。スイッチはあるが、指で触らない
    on({ isSwitch: true });
    expect(hapticKind()).toBeNull();
    vi.unstubAllGlobals();
    vi.stubGlobal("document", undefined);
    expect(hapticKind()).toBeNull();
  });

  const button = <button type="button">スタート</button>;

  it("iPhone では、ボタンの上に透明なスイッチを重ねる。読み上げとキーボードからは見えない", () => {
    iphone();
    const html = renderToStaticMarkup(<Haptic>{button}</Haptic>);
    expect(html).toContain('<button type="button">スタート</button><label');
    expect(html).toMatch(/<label[^>]*aria-hidden="true"/);
    expect(html).toMatch(/<input[^>]*type="checkbox"/);
    expect(html).toMatch(/<input[^>]*switch=""/);
    expect(html).toMatch(/<input[^>]*tabindex="-1"/i);
  });

  it("ほかの端末では重ねない。押せない間も重ねない", () => {
    on({ touch: 5, vibrate: true });
    expect(renderToStaticMarkup(<Haptic>{button}</Haptic>)).not.toContain("<label");
    iphone();
    expect(renderToStaticMarkup(<Haptic off>{button}</Haptic>)).not.toContain("<label");
  });
});

describe("R-hd.A14-2 付けるのは、進む操作と音の入り切りだけ", () => {
  const sound = { on: true, subscribe: () => () => {}, toggle: () => {} } as unknown as HostSound;
  const draw = (el: React.ReactNode) =>
    renderToStaticMarkup(<SoundContext value={sound}>{el}</SoundContext>);

  it("ホーム: 音、「はじめる」、「あそぶ」。新しいゲーム・ゲームをつくる・成績表には付けない", () => {
    iphone();
    const game = { postId: "p1", title: "t", verb: "v", handle: "h", thumb: false };
    const home = (special: React.ComponentProps<typeof HomeScreen>["special"]) =>
      draw(<HomeScreen slotName="朝の部" best={null} games={[game as never]} special={special} />);
    expect(count(home(null), "<label")).toBe(2);
    const card = { title: "はやく押せ", href: "/t/reflex/2026-12-30" };
    expect(count(home({ state: "new", sub: "10 本", button: "あそぶ", ...card }), "<label")).toBe(
      3,
    );
    expect(count(home({ state: "done", avg: "52.2", symbols: null, ...card }), "<label")).toBe(2);
  });

  it("表紙: 押せるようになったら付ける", () => {
    iphone();
    expect(count(draw(<Cover onStart={null} waiting="読み込んでいます…" />), "<label")).toBe(0);
    expect(count(draw(<Cover onStart={() => {}} waiting={null} />), "<label")).toBe(1);
  });

  it("ゲームページの結果: 音と「もう一回」。いいね・共有・通報には付けない", () => {
    iphone();
    const html = draw(
      <GameResult
        view={{
          kind: "result",
          title: "t",
          byline: "@h",
          main: "42 点",
          sub: null,
          word: null,
          like: { liked: false, count: null },
          canReport: true,
          deviation: null,
          stats: null,
          histogram: null,
          author: null,
          shareText: "t",
        }}
        shareUrl="https://gamefeed.example/g/x"
        reportNote={null}
        onAgain={() => {}}
        onLike={() => {}}
        onReport={() => {}}
      />,
    );
    expect(count(html, "<label")).toBe(2);
    expect(html).toContain("もう一回</button><label");
  });

  it("ランの最中の帯: 音のボタンだけ", () => {
    iphone();
    expect(count(draw(<Band turn={4} lives={2} deviations={[]} />), "<label")).toBe(1);
  });
});
