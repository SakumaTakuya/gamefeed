// ボタンを押したときの振動（hd#A.14、#397）。効かない端末では何も起きない。飾りなので、進行も操作もこれに頼らない。
//
// iPhone に `navigator.vibrate` は無い。震えるのは、スイッチの部品（`<input switch>`）を指で切り替えたときだけ。
// そこで、ボタンの上に透明な `<label>` を重ねて指のタップを隠したスイッチに渡し、切り替わったらボタンを押す。
// 作り方は ios-haptics（MIT、https://github.com/tijnjh/ios-haptics）を参考にした。公式の機能ではないので、効かなくなることがある。
import "./haptic.css";
import { type ReactNode, useRef } from "react";

/** Android での長さ（ミリ秒） */
const VIBRATE_MS = 10;

export type HapticKind = "switch" | "vibrate";

/** この端末での震わせ方。震わせられなければ null */
export function hapticKind(): HapticKind | null {
  if (typeof document === "undefined" || !navigator.maxTouchPoints) return null;
  if (typeof navigator.vibrate === "function") return "vibrate";
  return "switch" in document.createElement("input") ? "switch" : null;
}

/** 中のボタンかリンクを 1 つ包み、押したときに震わせる */
export function Haptic(props: {
  children: ReactNode;
  /** 押せない間は付けない */
  off?: boolean;
  /** 置き場所の指定（余白など）は、ボタンではなくここに付ける */
  className?: string;
}) {
  const ref = useRef<HTMLSpanElement | null>(null);
  const kind = props.off ? null : hapticKind();
  const press = () => ref.current?.querySelector<HTMLElement>("button, a")?.click();
  return (
    <span
      ref={ref}
      className={props.className ? `hap ${props.className}` : "hap"}
      onClick={kind === "vibrate" ? () => navigator.vibrate(VIBRATE_MS) : undefined}
    >
      {props.children}
      {kind === "switch" && <TapSwitch onPress={press} />}
    </span>
  );
}

/** 透明なスイッチ。読み上げとキーボードからは見えず、下のボタンがそのまま使える */
function TapSwitch({ onPress }: { onPress: () => void }) {
  const act = useRef(onPress);
  act.current = onPress;
  // 切り替わった後に押す。先に押すと、画面が替わってスイッチが消え、震えないおそれがある
  const listen = (input: HTMLInputElement | null) => {
    if (!input) return;
    const onChange = () => act.current();
    input.addEventListener("change", onChange);
    return () => input.removeEventListener("change", onChange);
  };
  return (
    <label className="hap-tap" aria-hidden="true">
      <input type="checkbox" tabIndex={-1} ref={listen} {...{ switch: "" }} />
    </label>
  );
}
