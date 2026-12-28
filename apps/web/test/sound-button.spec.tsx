// 帯の音の入り切り（hd#A.3、A.13、#389）
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { HomeScreen } from "../src/home/HomeScreen.tsx";
import { Band } from "../src/run/Channel.tsx";
import { type HostSound, isSoundPreview } from "../src/sound/host-sound.ts";
import { SoundContext } from "../src/sound/SoundButton.tsx";
import { soundSetting } from "../src/sound/setting.ts";

const store = (init: Record<string, string> = {}) => {
  const data = { ...init };
  return {
    data,
    getItem: (k: string) => data[k] ?? null,
    setItem: (k: string, v: string) => {
      data[k] = v;
    },
  };
};

describe("R-hd.A13-2 音の入り切りを端末が覚える", () => {
  it("初めては「入り」", () => {
    expect(soundSetting(store()).read()).toBe(true);
  });
  it("切ったら、開き直しても切り。入れ直せば入り", () => {
    const s = store();
    soundSetting(s).write(false);
    expect(soundSetting(s).read()).toBe(false);
    soundSetting(s).write(true);
    expect(soundSetting(s).read()).toBe(true);
  });
  it("壊れた値・読み書きできない端末では「入り」で、例外を出さない", () => {
    expect(soundSetting(store({ "gf:sound": "x" })).read()).toBe(true);
    const broken = {
      getItem: () => {
        throw new Error("SecurityError");
      },
      setItem: () => {
        throw new Error("QuotaExceededError");
      },
    };
    expect(soundSetting(broken).read()).toBe(true);
    expect(() => soundSetting(broken).write(false)).not.toThrow();
  });
});

describe("R-hd.A13-2 帯の右端のボタン", () => {
  const sound = (on: boolean) =>
    ({ on, subscribe: () => () => {}, toggle: () => {} }) as unknown as HostSound;
  const run = <Band turn={4} lives={2} deviations={[]} />;
  const outside = <Band turn={null} lives={null} deviations={[]} />;
  const home = <HomeScreen slotName="朝の部" best={null} games={[]} special={null} />;
  const draw = (s: HostSound | null, el: React.ReactNode) =>
    renderToStaticMarkup(<SoundContext value={s}>{el}</SoundContext>);

  it("ホーム、ランの外の帯、ランの最中の帯の、いちばん右にある", () => {
    for (const el of [home, outside, run]) {
      const band = draw(sound(true), el).split("</header>")[0] ?? "";
      expect(band.split("<button").length - 1).toBe(1);
      // ボタンの後ろに文字やハートが無い
      expect((band.split("</button>")[1] ?? "").replace(/<[^>]+>/g, "")).toBe("");
      expect(band.split("</button>")[1]).not.toContain("ch-life");
    }
  });
  it("入りと切りが、読み上げでも分かる", () => {
    expect(draw(sound(true), run)).toMatch(/<button[^>]*aria-pressed="true"[^>]*aria-label="音"/);
    expect(draw(sound(false), run)).toMatch(/<button[^>]*aria-pressed="false"[^>]*aria-label="音"/);
  });
  it("音がまだ出ない間（印なし）は、ボタンも出さない", () => {
    for (const el of [home, outside, run]) {
      expect(draw(null, el).split("</header>")[0]).not.toContain("<button");
    }
  });
});

describe("音を先に聴く印（?sound=1）", () => {
  it("`sound=1` のときだけ", () => {
    expect(isSoundPreview("?sound=1")).toBe(true);
    expect(isSoundPreview("?a=b&sound=1")).toBe(true);
    for (const s of ["", "?", "?sound=0", "?sound", "?sounds=1"]) {
      expect(isSoundPreview(s), s).toBe(false);
    }
  });
});
