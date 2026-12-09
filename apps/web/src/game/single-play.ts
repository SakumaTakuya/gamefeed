// ゲームページの結果を送る（run#A.14「ゲームページの結果」、sc#A.13）。DOM に触らない。
// 遊んだ結果が出るたびに `POST /api/posts/{id}/plays` へ送る。「もう一回」の結果も送る。満了と error は送らない。
// サーバはプレイ数に全部数え、主体ごとに最初の 3 件を分布に入れる。
// 送れなくても結果の幕は出す（遊ぶ側を待たせない）。応答の `counted`（分布に入ったか）は、
// 校正前の投稿を読み直すきっかけにだけ使う（この 1 件で校正済みになったかもしれない）。
import type { SessionResult } from "@gamefeed/domain";
import type { InputLogEntry } from "@gamefeed/sdk";
import { DEVICE_ID_HEADER } from "../run/device-id.ts";

export interface SinglePlayBody {
  seed: number;
  score: number;
  frames: number;
  inputs: readonly InputLogEntry[];
}

/** 送る本文。満了と error は送らない（null）。ゲームページは常に等速なので、速度は送らない */
export function singlePlayBody(s: {
  seed: number;
  result: SessionResult;
  inputs: readonly InputLogEntry[];
}): SinglePlayBody | null {
  if (s.result.via !== "guest") return null;
  return { seed: s.seed, score: s.result.score, frames: s.result.frames, inputs: s.inputs };
}

type FetchFn = (url: string, init: RequestInit) => Promise<Response>;

/** 受理された結果が分布に入ったか（`counted`）。届かない・断られた・例外・形の違う応答は `failed` */
export type SinglePlayReply = "counted" | "uncounted" | "failed";

/** 失敗しても呼ぶ側は何もしなくてよい（結果の幕は止めない） */
export async function sendSinglePlay(
  fetchFn: FetchFn,
  postId: string,
  deviceId: string,
  body: SinglePlayBody,
): Promise<SinglePlayReply> {
  try {
    const res = await fetchFn(`/api/posts/${encodeURIComponent(postId)}/plays`, {
      method: "POST",
      headers: {
        accept: "application/json",
        "content-type": "application/json",
        [DEVICE_ID_HEADER]: deviceId,
      },
      body: JSON.stringify(body),
      // 結果の幕からすぐ別のページへ行っても送り切る
      keepalive: true,
    });
    if (!res.ok) return "failed";
    const json = (await res.json().catch(() => null)) as { counted?: unknown } | null;
    if (typeof json?.counted !== "boolean") return "failed";
    return json.counted ? "counted" : "uncounted";
  } catch {
    return "failed";
  }
}

/** 結果の幕の共有の文面（run#A.14）。リンク（`/g/<post_id>`）は後ろに付く */
export function gameShareText(title: string, score: number): string {
  return `${title} で ${score} 点。→`;
}
