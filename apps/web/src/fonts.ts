// 書体の読み込み（hd#A.2）。
// @font-face の一覧（字の範囲ごとに 250 個ほど）は大きいので、最初の描画を待たせる CSS には入れず、
// 別のファイルとして後から読み込む。読み込めなくても、端末の書体のままランは進む。

let started = false;

/** 書体の CSS を読み込み始める。何度呼んでも 1 回だけ。失敗は握りつぶす（端末の書体で出る） */
export function loadFonts(load: () => Promise<unknown> = () => import("./fonts.css")): void {
  if (started) return;
  started = true;
  try {
    load().catch(() => {});
  } catch {
    // 端末の書体のまま
  }
}

/** テスト用 */
export function resetFontsForTest(): void {
  started = false;
}
