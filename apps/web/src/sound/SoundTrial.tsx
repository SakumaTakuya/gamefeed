// 音の試しの札（#389 の 1 本目）。`/endless?sound=1` のときだけ出す。3 本目で消す。
import { useEffect, useState } from "react";
import { createSoundOutput } from "./output.ts";
import { createPulse } from "./trial.ts";

const LABEL: Record<string, string> = {
  none: "まだ（どこかを押すと鳴る）",
  running: "鳴っている",
  suspended: "止まっている",
  interrupted: "割り込みで止まった",
};

export function SoundTrial() {
  const [text, setText] = useState("");

  useEffect(() => {
    const out = createSoundOutput(() => new AudioContext());
    const pulse = createPulse();
    let was = "none";
    let stops = 0;
    // Host の画面のどこを押しても有効にする。ゲームの iframe の中のタップは、ここには届かない
    const onPress = () => out.unlock();
    const onVisibility = () => out.setHidden(document.hidden);
    window.addEventListener("click", onPress, true);
    document.addEventListener("visibilitychange", onVisibility);
    const timer = window.setInterval(() => {
      const { device, state } = out;
      if (device && state === "running") pulse(device);
      // 画面を隠して止めた分は数えない
      if (was === "running" && state !== "running" && !document.hidden) stops++;
      was = state;
      const seconds = Math.floor(device?.currentTime ?? 0);
      setText(`${LABEL[state] ?? state}・${seconds} 秒・途切れ ${stops} 回`);
    }, 100);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("click", onPress, true);
      document.removeEventListener("visibilitychange", onVisibility);
      void out.device?.close().catch(() => {});
    };
  }, []);

  return (
    <button type="button" style={style}>
      音の試し: {text}
    </button>
  );
}

const style: React.CSSProperties = {
  position: "fixed",
  left: 8,
  bottom: "calc(8px + env(safe-area-inset-bottom, 0px))",
  zIndex: 10,
  padding: "4px 10px",
  border: 0,
  borderRadius: 8,
  background: "rgba(0, 0, 0, 0.8)",
  color: "#fff",
  font: "12px/1.6 sans-serif",
};
