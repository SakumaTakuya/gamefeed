// Host の音のまとめ役（hd#A.13、#389）。出口（`output.ts`）・合成（`synth.ts`）・順番（`player.ts`）・入り切り（`setting.ts`）をつなぐ。
// ページの間に 1 つだけ作る。画面は、場面を渡す（`show`）か、入り切りを押す（`toggle`）だけ。
import type { SfxName } from "@gamefeed/domain";
import { createSoundOutput } from "./output.ts";
import { createSoundPlayer, type Synth } from "./player.ts";
import type { SoundScene } from "./scene.ts";
import { soundSetting } from "./setting.ts";
import { createSynth } from "./synth.ts";

export interface HostSound {
  readonly on: boolean;
  toggle(): void;
  /** 入り切りが変わったら呼ぶ。返り値でやめる */
  subscribe(changed: () => void): () => void;
  show(scene: SoundScene): void;
  /** ゲームが頼んだ効果音 */
  game(name: SfxName, pitch: number): void;
  /** 画面の操作と表示・非表示を見始める。返り値でやめる */
  listen(): () => void;
}

export function createHostSound(): HostSound {
  const setting = soundSetting({
    getItem: (k) => window.localStorage.getItem(k),
    setItem: (k, v) => window.localStorage.setItem(k, v),
  });
  let on = setting.read();
  /** 音を鳴らす画面にいるか（`listen` の間） */
  let listening = false;
  const out = createSoundOutput(() => new AudioContext({ latencyHint: "interactive" }), { on });
  let made: { ctx: AudioContext; synth: Synth } | null = null;
  const synth = (): Synth | null => {
    const ctx = out.device;
    if (!ctx) return null;
    if (made?.ctx !== ctx) made = { ctx, synth: createSynth(ctx) };
    return made.synth;
  };
  const player = createSoundPlayer({
    synth,
    running: () => out.state === "running",
    clock: () => performance.now(),
  });
  const listeners = new Set<() => void>();

  return {
    get on() {
      return on;
    },
    toggle() {
      on = !on;
      setting.write(on);
      out.setOn(on);
      // 押したことは `listen` が先に受け取っているが、そのときはまだ切り。入れた今、有効にし直す
      if (listening) out.unlock();
      for (const l of listeners) l();
    },
    subscribe(changed) {
      listeners.add(changed);
      return () => listeners.delete(changed);
    },
    show: player.show,
    game: player.game,
    listen() {
      // Host の画面のどこを押しても有効にする。ゲームの iframe の中のタップは、ここには届かない
      const onPress = () => out.unlock();
      const onVisibility = () => out.setHidden(document.hidden);
      window.addEventListener("click", onPress, true);
      document.addEventListener("visibilitychange", onVisibility);
      onVisibility();
      listening = true;
      const timer = window.setInterval(player.tick, 50);
      return () => {
        listening = false;
        window.clearInterval(timer);
        window.removeEventListener("click", onPress, true);
        document.removeEventListener("visibilitychange", onVisibility);
      };
    },
  };
}
