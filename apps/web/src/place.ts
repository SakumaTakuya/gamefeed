// どの画面にいるか。画面の移り方は、ふつうのリンク（ページごと読み込む）が基本。
// ホームの「はじめる」だけは、ページを読み込み直さずに `/endless` へ移る（hd#A.13、#389）。
// ブラウザは、その文書を押す前の音を止める。読み込み直すと「押した」が引き継がれず、ランの間ずっと無音になる。

export interface Place {
  path: string;
  /** ホームの「はじめる」から来た。最初のゲームの準備ができたら自動で始める（hd#A.4） */
  autoStart: boolean;
  /** 移るたびに増える番号。同じ画面に来ても作り直す */
  n: number;
}

/** ページを開いたとき。直接開いた・読み込み直したランは、「スタート」を待つ */
export const openedAt = (path: string): Place => ({ path, autoStart: false, n: 0 });

export type PlaceEvent =
  /** ホームの「はじめる」 */
  | { type: "start" }
  /** ブラウザの「戻る」「進む」 */
  | { type: "pop"; path: string };

export function placeStep(p: Place, e: PlaceEvent): Place {
  return e.type === "start"
    ? { path: "/endless", autoStart: true, n: p.n + 1 }
    : { path: e.path, autoStart: false, n: p.n + 1 };
}

/** ふつうに押した（新しいタブで開く操作などではない） */
export const isPlainClick = (e: {
  button: number;
  metaKey: boolean;
  ctrlKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
}): boolean => e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey;
