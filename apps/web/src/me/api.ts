// 「作る」ページの通信（mcp.md A.13 の「操作」）。どれも Cookie のセッション。通信の失敗も値で返す（例外にしない）。
import {
  type ActionReply,
  type GamesReply,
  type RowAction,
  readActionReply,
  readGames,
} from "./me.ts";

export async function fetchMyGames(): Promise<GamesReply> {
  try {
    const res = await fetch("/api/me/games", { headers: { accept: "application/json" } });
    return readGames(res.status, await res.json().catch(() => null));
  } catch {
    return { kind: "failed", detail: "通信" };
  }
}

const REQUEST: Record<
  Exclude<RowAction, "share" | "replay">,
  (id: string) => [string, { method: string }]
> = {
  unpublish: (id) => [`/api/posts/${id}/unpublish`, { method: "POST" }],
  republish: (id) => [`/api/posts/${id}/republish`, { method: "POST" }],
  delete: (id) => [`/api/posts/${id}`, { method: "DELETE" }],
};

/** 非公開にする・再公開・下書きの削除 */
export async function sendAction(
  action: Exclude<RowAction, "share" | "replay">,
  postId: string,
): Promise<ActionReply> {
  try {
    const [path, init] = REQUEST[action](encodeURIComponent(postId));
    const res = await fetch(path, init);
    return readActionReply(res.status, await res.json().catch(() => null));
  } catch {
    return { kind: "failed", detail: "通信" };
  }
}

/** ログアウト（Better Auth）。失敗したら false */
export async function signOut(): Promise<boolean> {
  try {
    const res = await fetch("/api/auth/sign-out", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{}",
    });
    return res.ok;
  } catch {
    return false;
  }
}
