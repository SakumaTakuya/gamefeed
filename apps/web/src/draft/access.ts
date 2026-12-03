// 試遊ページが `GET /api/posts/{id}/play-token` の応答を読む（se#A.5、run#A.12）。
import { gameUrl } from "../game-url.ts";

export interface TrialAccess {
  /** iframe に入れる URL。下書きは試遊トークン付き、公開後はトークンなし */
  src: string;
  /** 読み込む内容。作者の点の記録に添える（sc#A.12） */
  gameHash: string;
  /** 公開後（`limited` / `public`）の自分の投稿。公開の案内を出さない（run#A.12、#276） */
  published: boolean;
}

/**
 * 応答から iframe の URL を作る。読めない応答は null。
 * `status` の無い応答は `draft` として読む（#276 より前の API の形。デプロイの切り替えの間だけ届く）。
 */
export function trialAccess(
  gamesOrigin: string,
  postId: string,
  body: unknown,
): TrialAccess | null {
  if (typeof body !== "object" || body === null) return null;
  const { status = "draft", token, game_hash } = body as Record<string, unknown>;
  if (typeof game_hash !== "string") return null;
  if (status === "draft") {
    if (typeof token !== "string" || token === "") return null;
    return { src: gameUrl(gamesOrigin, postId, token), gameHash: game_hash, published: false };
  }
  if (status === "limited" || status === "public") {
    return { src: gameUrl(gamesOrigin, postId), gameHash: game_hash, published: true };
  }
  return null;
}
