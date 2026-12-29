// パスから画面を決める。ルーターのライブラリは、画面が増えてから入れる。
import { parseThemeLink, type ThemeLink } from "@gamefeed/domain";

export type Route =
  /** ホーム（選ぶ場所。hd#A.12、#301）。知らないパスもここ */
  | { page: "home" }
  | { page: "draft"; postId: string }
  /** ゲームページ。公開済みのゲームを 1 本だけ遊ぶ（run#A.14） */
  | { page: "game"; postId: string }
  /** 運営の最小ページ。投稿の制限を解く（mo#A.7 の restore） */
  | { page: "restore"; postId: string }
  /** ハーネスのページ。公開直後のジョブが開く（sc#A.10） */
  | { page: "harness"; postId: string }
  /** 「作る」ページ。つなぎ方と、自分のゲーム一覧（mc#A.13） */
  | { page: "me" }
  /** エンドレスの表紙（`/endless`）。fromRun があれば（`/r/`）、そのランの山札で新しいランを作る（run#A.14） */
  | { page: "run"; fromRun: string | null }
  /** 特番（デイリー）の表紙（`/t/<theme>/<date>`。run#A.14） */
  | { page: "daily"; link: ThemeLink };

/**
 * 音を鳴らす画面（hd#A.13）。ほかの画面では、押しても音の準備をしない。
 * 端末によっては、準備をするだけで、流している音楽を止めるおそれがある
 */
export const playsSound = ({ page }: Route): boolean =>
  page !== "me" && page !== "restore" && page !== "harness";

/** 試遊 URL は `<app-origin>/draft/<post_id>`（mc#A.9）。 */
const DRAFT = /^\/draft\/([0-9A-HJKMNP-TV-Z]{26})\/?$/;
/** ゲームの共有リンクは `<app-origin>/g/<post_id>`（run#A.14、mc#A.9）。 */
const GAME = /^\/g\/([0-9A-HJKMNP-TV-Z]{26})\/?$/;
/** 運営の復帰ページは `<app-origin>/mod/restore/<post_id>`（mo#A.7）。 */
const RESTORE = /^\/mod\/restore\/([0-9A-HJKMNP-TV-Z]{26})\/?$/;
/** ランの共有リンクは `<app-origin>/r/<run_id>`（run#A.14）。 */
/** ハーネスのページは `<app-origin>/harness/<post_id>`（sc#A.10）。 */
const HARNESS = /^\/harness\/([0-9A-HJKMNP-TV-Z]{26})\/?$/;
const SHARED_RUN = /^\/r\/([0-9A-HJKMNP-TV-Z]{26})\/?$/;

export function routeOf(pathname: string): Route {
  const draft = DRAFT.exec(pathname);
  if (draft?.[1]) return { page: "draft", postId: draft[1] };
  const game = GAME.exec(pathname);
  if (game?.[1]) return { page: "game", postId: game[1] };
  const restore = RESTORE.exec(pathname);
  if (restore?.[1]) return { page: "restore", postId: restore[1] };
  const harness = HARNESS.exec(pathname);
  if (harness?.[1]) return { page: "harness", postId: harness[1] };
  if (pathname === "/me" || pathname === "/me/") return { page: "me" };
  if (pathname === "/endless" || pathname === "/endless/") return { page: "run", fromRun: null };
  const shared = SHARED_RUN.exec(pathname);
  if (shared?.[1]) return { page: "run", fromRun: shared[1] };
  const link = parseThemeLink(pathname);
  if (link) return { page: "daily", link };
  return { page: "home" };
}
