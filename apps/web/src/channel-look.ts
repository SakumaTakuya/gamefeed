// チャンネルの絵（host-design.md A.2）の色と書体を、スタイルを直接書く画面（ゲームページ、試遊ページ）に渡す。
// ラン画面は `run/channel.css` の変数を使う。値は同じ（`test/channel-look.spec.ts` が確かめる）。
// 時間帯の色の組は、ここでは使わない（ゴールデンの組に固定）。
import type { CSSProperties } from "react";

export const LOOK = {
  /** 画面表示（小さな案内の文字） */
  osd: "#3dff7f",
  /** テロップ（題字、動詞、点数） */
  tel: "#ffe600",
  /** 赤い帯 */
  hot: "#e6002d",
  ink: "#000000",
  dark: "#0d0d1d",
  /** ミス、エラー、下がった */
  down: "#ff5a78",
  telopFont:
    '"Dela Gothic One", "Zen Kaku Gothic New", "Hiragino Sans", "Yu Gothic UI", sans-serif',
  osdFont: '"DotGothic16", ui-monospace, "Hiragino Sans", monospace',
  bodyFont: '"Zen Kaku Gothic New", "Hiragino Sans", "Yu Gothic UI", "Noto Sans JP", sans-serif',
} as const;

/** テロップの文字。黒い縁取りと、右下に赤い帯の色の影 */
export function telop(fontSize: string): CSSProperties {
  return {
    fontFamily: LOOK.telopFont,
    fontWeight: 400,
    fontSize,
    lineHeight: 1.2,
    color: LOOK.tel,
    WebkitTextStroke: `0.14em ${LOOK.ink}`,
    paintOrder: "stroke fill",
    textShadow: `0.07em 0.07em 0 ${LOOK.hot}`,
    margin: 0,
  };
}

const pill: CSSProperties = {
  font: "inherit",
  fontWeight: 900,
  borderRadius: "999px",
  cursor: "pointer",
};

/** 主のボタン（「もう一回」など）。テロップの色の地に黒い文字 */
export const primaryButton: CSSProperties = {
  ...pill,
  padding: "0.7rem 1.8rem",
  border: 0,
  background: LOOK.tel,
  color: LOOK.ink,
};

/** 従のボタン（いいね、共有、やめる）。白い縁 */
export const quietButton: CSSProperties = {
  ...pill,
  padding: "0.6rem 1.2rem",
  border: "2px solid #ffffff",
  background: "transparent",
  color: "#ffffff",
};
