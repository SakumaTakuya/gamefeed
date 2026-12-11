// 書体の読み込み（hd#A.2）。
// @font-face の一覧（字の範囲ごとに 250 個ほど）は大きいので、最初の描画を待たせる CSS には入れず、
// 別のファイルとして後から読み込む。読み込めなくても、端末の書体のままランは進む。

type Load = () => Promise<unknown>;

/** 1 回だけ読み込み始める入口を作る。失敗は握りつぶす（端末の書体で出る） */
function once(defaultLoad: Load): { load: (load?: Load) => void; reset: () => void } {
  let started = false;
  return {
    load(load: Load = defaultLoad) {
      if (started) return;
      started = true;
      try {
        load().catch(() => {});
      } catch {
        // 端末の書体のまま
      }
    },
    reset() {
      started = false;
    },
  };
}

const drill = once(() => import("./fonts.css"));
// チャンネルの絵（#321）。本番のラン画面が使うのは切り替え（#328）から。それまでは見本ページだけ
const channel = once(() => import("./fonts-channel.css"));

/** ドリルの書体の CSS を読み込み始める。何度呼んでも 1 回だけ */
export function loadFonts(load?: Load): void {
  drill.load(load);
}

/** チャンネルの書体の CSS を読み込み始める。何度呼んでも 1 回だけ */
export function loadChannelFonts(load?: Load): void {
  channel.load(load);
}

/** テスト用 */
export function resetFontsForTest(): void {
  drill.reset();
}
/** テスト用 */
export function resetChannelFontsForTest(): void {
  channel.reset();
}
