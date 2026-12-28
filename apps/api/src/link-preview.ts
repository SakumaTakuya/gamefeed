// 共有リンクのプレビュー（run#A.14）。`/r/<run_id>`・`/g/<post_id>`・`/t/<theme>/<date>` を X などに貼ったときに出る
// 題・説明・絵を、SPA の HTML（apps/web の index.html）の <head> に入れて返す。
//
// - 値が決まらないとき（閉じていないラン、無いラン、見えない投稿、遊べないお題）は、理由を区別せず `/` と同じ値（DEFAULT_PREVIEW）
// - 題と作者名は投稿者が決めた文字列。属性値と本文のどちらに入れても HTML として解釈されないようにする
// - ページは必ず開く。DB が読めなくても、ひな形に目印が無くても、SPA の HTML は返す

import { parseThemeLink } from "@gamefeed/domain";
import { and, eq, sql } from "drizzle-orm";
import type { Db } from "./db/client.ts";
import { posts, runs, themes, users } from "./db/schema.ts";
import { MANUAL_THUMB_KEY } from "./manual-thumb.ts";
import { themeDeck } from "./themes.ts";

/** apps/web/index.html の、差し替える範囲の目印。Vite のビルドは HTML のコメントを残す */
export const HEAD_OPEN = "<!--gf:head-->";
export const HEAD_CLOSE = "<!--/gf:head-->";

const SITE = "GameFeed";
/** 固定の 1 枚（表紙の絵）。apps/web/public/og.png。1200 × 630 */
const FIXED_IMAGE = "/og.png";

export interface LinkPreview {
  title: string;
  description: string;
  /** アプリのオリジンからのパス */
  image: string;
  /** 横長の絵は大きいカード。縦長の静止サムネは小さいカード（正方形に切り抜かれる） */
  card: "summary" | "summary_large_image";
}

/** `/` と、値が決まらないリンクの値。apps/web/index.html の既定と同じ文言にする（テストで確かめる） */
export const DEFAULT_PREVIEW: LinkPreview = {
  title: SITE,
  description: "数秒のミニゲームを続けて遊んで、偏差値で成績がつく",
  image: FIXED_IMAGE,
  card: "summary_large_image",
};

const ESCAPES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};
const escapeHtml = (s: string): string => s.replace(/[&<>"']/g, (ch) => ESCAPES[ch] ?? ch);

/** 目印の間に入れるタグ。`path` はこのリンクのパス（`og:url`） */
export function headTags(p: LinkPreview, at: { origin: string; path: string }): string {
  const title = escapeHtml(p.title);
  const description = escapeHtml(p.description);
  const image = escapeHtml(`${at.origin}${p.image}`);
  const url = escapeHtml(`${at.origin}${at.path}`);
  return [
    `<title>${p.title === SITE ? SITE : `${title} - ${SITE}`}</title>`,
    `<meta name="description" content="${description}">`,
    `<meta property="og:site_name" content="${SITE}">`,
    `<meta property="og:type" content="website">`,
    `<meta property="og:title" content="${title}">`,
    `<meta property="og:description" content="${description}">`,
    `<meta property="og:url" content="${url}">`,
    `<meta property="og:image" content="${image}">`,
    `<meta name="twitter:card" content="${p.card}">`,
  ].join("\n    ");
}

/** ひな形の目印の間を `tags` に差し替える。目印が無ければ、ひな形をそのまま返す */
export function renderIndex(template: string, tags: string): string {
  const open = template.indexOf(HEAD_OPEN);
  const close = template.indexOf(HEAD_CLOSE);
  if (open < 0 || close < open) return template;
  return `${template.slice(0, open + HEAD_OPEN.length)}${tags}${template.slice(close)}`;
}

/** ULID（dm#A.1）。形の違う ID は DB を引かずに「無い」 */
const ULID = /^[0-9A-HJKMNP-TV-Z]{26}$/;

/**
 * `/r/<run_id>`。閉じたエンドレスのランだけ。通信エラーで終わったランは成績表を出さない（run#A.6）ので出さない。
 * 総合偏差値が出ないランは括弧ごと出さない
 */
export async function runPreview(db: Db, runId: string): Promise<LinkPreview | null> {
  if (!ULID.test(runId)) return null;
  const [row] = await db
    .select({ reached: runs.reached, avg: runs.avgDeviation, ended: runs.ended })
    .from(runs)
    .where(and(eq(runs.id, runId), eq(runs.mode, "endless")));
  if (!row || row.ended === null || row.ended === "error" || row.reached === null) return null;
  const avg = row.avg === null ? "" : `（総合 偏差値 ${Number(row.avg).toFixed(1)}）`;
  return {
    title: `エンドレス ${row.reached} 本${avg}`,
    description: "同じ山札で挑戦する",
    image: FIXED_IMAGE,
    card: "summary_large_image",
  };
}

/**
 * `/g/<post_id>`。見える投稿（limited / public）だけ。絵は静止サムネ、無ければ固定の 1 枚。
 * @param thumbsServed `GET /api/posts/{id}/thumb` が画像を返せるか（R2 の設定があるか）。
 *   無ければ、キーが入っていても固定の 1 枚にする（届かない URL を絵にしない）
 */
export async function postPreview(
  db: Db,
  postId: string,
  thumbsServed: boolean,
): Promise<LinkPreview | null> {
  if (!ULID.test(postId)) return null;
  const [row] = await db
    .select({ title: posts.title, handle: users.handle, thumbKey: posts.thumbKey })
    .from(posts)
    .innerJoin(users, eq(users.id, posts.userId))
    .where(
      and(
        eq(posts.id, postId),
        sql`(select status from post_status where id = ${posts.id}) in ('limited', 'public')`,
      ),
    );
  if (!row) return null;
  const thumb = thumbsServed && row.thumbKey !== null && row.thumbKey !== MANUAL_THUMB_KEY;
  return {
    title: row.title,
    description: `つくった人: ${row.handle}`,
    image: thumb ? `/api/posts/${postId}/thumb` : FIXED_IMAGE,
    card: thumb ? "summary" : "summary_large_image",
  };
}

/**
 * `/t/<theme>/<date>`。遊べるお題（`open` で、今出せる投稿が 1 本以上ある）だけ。
 * 題は「今日の特番」としない。プレビューは貼った先に残り、翌日には今日でなくなる（#385）
 */
export async function themePreview(db: Db, path: string): Promise<LinkPreview | null> {
  const link = parseThemeLink(path);
  if (!link) return null;
  const [theme] = await db
    .select({ id: themes.id, title: themes.title })
    .from(themes)
    .where(and(eq(themes.slug, link.theme), eq(themes.status, "open")));
  if (!theme) return null;
  const games = (await themeDeck(db, theme.id)).deck.length;
  if (games === 0) return null;
  const [, month, day] = link.date.split("-").map(Number);
  return {
    title: `${month}月${day}日の特番「${theme.title}」`,
    description: `同じ ${games} 本で挑戦する`,
    image: FIXED_IMAGE,
    card: "summary_large_image",
  };
}
