// ホームの「新しいゲーム」を読む（`GET /api/posts?order=new`。hd#A.12）。
// 読めない・形が違うときは、空の一覧として扱う（ホームのほかの部分はそのまま出す）。

/** 一覧の 1 本。`thumb` があれば `/api/posts/{id}/thumb` の絵、無ければ色の地に動詞 */
export interface NewGame {
  postId: string;
  title: string;
  verb: string;
  handle: string;
  thumb: boolean;
}

/** 投稿 ID は ULID（dm#A.1）。リンクと絵の URL に入れるので、形を確かめる */
const POST_ID = /^[0-9A-HJKMNP-TV-Z]{26}$/;
/** ホームに並べる本数（hd#A.12） */
export const NEW_GAMES = 3;

const isObject = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null;

/** 応答を読む。形の違う 1 本は捨て、残りを出す。全体の形が違えば空 */
export function readNewGames(status: number, body: unknown): NewGame[] {
  if (status !== 200 || !isObject(body) || !Array.isArray(body.posts)) return [];
  const out: NewGame[] = [];
  for (const p of body.posts) {
    if (!isObject(p)) continue;
    const { post_id, title, verb, author } = p;
    if (typeof post_id !== "string" || !POST_ID.test(post_id)) continue;
    if (typeof title !== "string" || !isObject(author) || typeof author.handle !== "string") {
      continue;
    }
    out.push({
      postId: post_id,
      title,
      verb: typeof verb === "string" ? verb : "",
      handle: author.handle,
      thumb: p.thumb === true,
    });
  }
  return out.slice(0, NEW_GAMES);
}

export async function fetchNewGames(): Promise<NewGame[]> {
  try {
    const res = await fetch(`/api/posts?order=new&limit=${NEW_GAMES}`, {
      headers: { accept: "application/json" },
    });
    return readNewGames(res.status, await res.json());
  } catch {
    return [];
  }
}
