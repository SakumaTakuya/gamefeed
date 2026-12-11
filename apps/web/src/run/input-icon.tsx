// 入力の種類のアイコン（run#A.5 の 4）。ドリルとチャンネルの幕間が使う。
import type { InputKind } from "@gamefeed/domain";
import type { ReactNode } from "react";

const ICON: Record<"tap" | "hold" | "swipe" | "drag", ReactNode> = {
  tap: (
    <>
      <circle cx="12" cy="12" r="3.5" fill="currentColor" />
      <circle cx="12" cy="12" r="8.5" />
    </>
  ),
  hold: (
    <>
      <circle cx="12" cy="12" r="6" fill="currentColor" />
      <path d="M12 2.5a9.5 9.5 0 1 1-9.5 9.5" />
    </>
  ),
  swipe: <path d="M3 12h17M14 6l6 6-6 6" />,
  drag: (
    <>
      <circle cx="18" cy="8" r="3.2" fill="currentColor" />
      <path d="M3 17c3-6 5 4 8-1s2-5 4-6" />
    </>
  ),
};

/** 入力の種類のアイコン（幕間に出す）。絵の無い種類は何も出さない */
export function InputIcon({ kind }: { kind: InputKind }) {
  const shape = kind in ICON ? ICON[kind as keyof typeof ICON] : null;
  if (!shape) return null;
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {shape}
    </svg>
  );
}
