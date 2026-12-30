// 帯の右端の、音の入り切り（hd#A.3、A.13、#389）。絵はキャンバス「GameFeed 主な画面」の「案 #389」。
import "./sound.css";
import { createContext, useContext, useSyncExternalStore } from "react";
import { Haptic } from "../haptic/Haptic.tsx";
import type { HostSound } from "./host-sound.ts";

/** Host の音。渡さない画面（開発の見本）では null で、ボタンも出ない */
export const SoundContext = createContext<HostSound | null>(null);

const never = () => () => {};

export function SoundButton() {
  const sound = useContext(SoundContext);
  const read = () => sound?.on ?? false;
  const on = useSyncExternalStore(sound?.subscribe ?? never, read, read);
  if (!sound) return null;
  return (
    <Haptic className="snd-hap">
      <button
        type="button"
        className="snd"
        aria-pressed={on}
        aria-label="音"
        onClick={() => sound.toggle()}
      >
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M3 9h4l6-5v16l-6-5H3z" fill="currentColor" />
          <path className="snd-line" d={on ? WAVES : CROSS} />
        </svg>
      </button>
    </Haptic>
  );
}

const WAVES = "M16 8.5a5 5 0 0 1 0 7M18.6 5.5a9 9 0 0 1 0 13";
const CROSS = "M16.5 9l6 6M22.5 9l-6 6";
