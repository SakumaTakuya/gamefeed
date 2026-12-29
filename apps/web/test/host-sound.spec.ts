// R-hd.A13-2 帯の音のボタン。音の無い画面で入れても、音の準備をしない（hd#A.13、#402）
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createHostSound } from "../src/sound/host-sound.ts";

let made = 0;
let press: (() => void) | null = null;
beforeEach(() => {
  made = 0;
  press = null;
  const kept = new Map<string, string>();
  vi.stubGlobal("window", {
    localStorage: {
      getItem: (k: string) => kept.get(k) ?? null,
      setItem: (k: string, v: string) => kept.set(k, v),
    },
    addEventListener: (_: string, run: () => void) => {
      press = run;
    },
    removeEventListener: () => {
      press = null;
    },
    setInterval: () => 0,
    clearInterval: () => {},
  });
  vi.stubGlobal("document", {
    hidden: false,
    addEventListener: () => {},
    removeEventListener: () => {},
  });
  vi.stubGlobal(
    "AudioContext",
    class {
      state = "suspended";
      constructor() {
        made++;
      }
      resume = async () => {};
      suspend = async () => {};
    },
  );
});
afterEach(() => vi.unstubAllGlobals());

describe("R-hd.A13-2 帯の音のボタンと、音の準備", () => {
  /** 本物と同じ順。画面全体が先に押されたことを知り、次にボタンが動く */
  const pressButton = (sound: { toggle(): void }) => {
    press?.();
    sound.toggle();
  };

  it("音を鳴らす画面では、切りから入れたときに準備する", () => {
    const sound = createHostSound();
    sound.toggle();
    sound.listen();
    expect(made).toBe(0);
    pressButton(sound);
    expect(sound.on).toBe(true);
    expect(made).toBe(1);
  });

  it("音の無い画面では、入れても準備しない。選んだことは残り、鳴らす画面で押したら準備する", () => {
    const sound = createHostSound();
    pressButton(sound);
    pressButton(sound);
    expect(sound.on).toBe(true);
    expect(made).toBe(0);
    sound.listen();
    press?.();
    expect(made).toBe(1);
  });
});
