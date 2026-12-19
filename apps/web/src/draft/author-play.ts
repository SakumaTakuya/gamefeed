// 試遊ページが「作者の点」を記録する（run#A.12、sc#A.12）。DOM に触らない。描くのは `DraftPage.tsx`。
// 遊んだ結果が出るたびに、速度によらず `PUT /api/posts/{id}/author-play` へ送る。
// サーバは保存し、等速で 1 点以上なら投稿の作者の点を置き換えて、今の作者の点を返す。
import type { SessionResult, Speed } from "@gamefeed/domain";
import type { InputLogEntry } from "@gamefeed/sdk";
import { DEVICE_ID_HEADER } from "../run/device-id.ts";

/** 終わった 1 セッション */
export interface PlayedSession {
  /** 読み込んだ内容。`play-token` の応答の `game_hash`（se#A.5） */
  gameHash: string;
  speed: Speed;
  seed: number;
  result: SessionResult;
  inputs: readonly InputLogEntry[];
}

export interface AuthorPlayBody {
  game_hash: string;
  speed: number;
  seed: number;
  score: number;
  frames: number;
  inputs: readonly InputLogEntry[];
}

/** 送る本文。満了と error は送らない（null） */
export function authorPlayBody(s: PlayedSession): AuthorPlayBody | null {
  if (s.result.via !== "guest") return null;
  return {
    game_hash: s.gameHash,
    speed: s.speed,
    seed: s.seed,
    score: s.result.score,
    frames: s.result.frames,
    inputs: s.inputs,
  };
}

export type AuthorPlayReply =
  /** 保存された。`authorScore` はこの後の、その投稿の作者の点（無ければ null） */
  | { kind: "recorded"; authorScore: number | null }
  /** 内容が置き換わっていた。開いたままのページで古い内容を遊んだ */
  | { kind: "stale" }
  | { kind: "failed"; message: string };

type FetchFn = (url: string, init: RequestInit) => Promise<Response>;

export async function sendAuthorPlay(
  fetchFn: FetchFn,
  postId: string,
  deviceId: string,
  body: AuthorPlayBody,
): Promise<AuthorPlayReply> {
  let res: Response;
  try {
    res = await fetchFn(`/api/posts/${encodeURIComponent(postId)}/author-play`, {
      method: "PUT",
      headers: {
        accept: "application/json",
        "content-type": "application/json",
        [DEVICE_ID_HEADER]: deviceId,
      },
      body: JSON.stringify(body),
    });
  } catch (e) {
    return { kind: "failed", message: e instanceof Error ? e.message : String(e) };
  }
  const json = (await res.json().catch(() => null)) as {
    author_score?: unknown;
    error?: unknown;
    reason?: unknown;
  } | null;
  if (res.status === 409 && json?.error === "stale") return { kind: "stale" };
  if (!res.ok) {
    const error = typeof json?.error === "string" ? ` ${json.error}` : "";
    const reason = typeof json?.reason === "string" ? `（${json.reason}）` : "";
    return { kind: "failed", message: `${res.status}${error}${reason}` };
  }
  const score = json?.author_score;
  if (score !== null && !(typeof score === "number" && Number.isInteger(score) && score >= 1)) {
    return { kind: "failed", message: `${res.status} 応答の形が違います` };
  }
  return { kind: "recorded", authorScore: score };
}

export type AuthorPlayState = { kind: "sending" } | AuthorPlayReply;

/** 試遊ページに出す文面。`played` は今出ている結果のセッション */
export function authorScoreText(
  state: AuthorPlayState,
  played: PlayedSession,
  opts: { published?: boolean } = {},
): { main: string; hint: string | null } {
  // 公開後の自分の投稿では、公開の案内を出さない（run#A.12、#276）
  const draft = !opts.published;
  if (state.kind === "sending") return { main: "作者の点を確かめています…", hint: null };
  if (state.kind === "stale") {
    return {
      main: "内容が新しくなりました",
      hint: "この結果は古い内容のものなので記録していません。読み込み直してください",
    };
  }
  if (state.kind === "failed")
    return { main: "作者の点を記録できませんでした", hint: state.message };

  const has = state.authorScore !== null;
  const main = has ? `作者の点 ${state.authorScore}` : "作者の点はまだ記録がありません";
  const score = played.result.via === "guest" ? played.result.score : 0;
  if (played.speed !== 1) {
    return {
      main,
      hint:
        has || !draft
          ? "等速（×1）の結果だけが作者の点になります"
          : "等速（×1）の結果だけが作者の点になります。等速で最後まで遊ぶと公開できるようになります",
    };
  }
  if (score < 1) {
    return {
      main,
      hint:
        has || !draft
          ? "0 点は記録になりません"
          : "0 点は記録になりません。等速で 1 点以上を出すと記録され、公開できるようになります",
    };
  }
  return {
    main,
    hint: draft
      ? "この結果を記録しました。公開できます"
      : "この結果を記録しました。これから始まるエンドレスの基準になります",
  };
}
