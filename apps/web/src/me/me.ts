// 「作る」ページ（mcp.md A.13、#300）。一覧の行に何を出すか、応答の読み方、つなぎ方の文面。DOM には触らない。
import { REPORT_OPTIONS } from "../game/report.ts";
import type { ShareTarget } from "../run/share.ts";

export type PostStatus = "draft" | "limited" | "public" | "unpublished" | "restricted" | "removed";
const STATUSES: readonly string[] = [
  "draft",
  "limited",
  "public",
  "unpublished",
  "restricted",
  "removed",
];
const CALIBRATIONS: readonly string[] = ["uncalibrated", "calibrated", "review", "invalid"];

/** `GET /api/me/games` の 1 件（`list_my_games` と同じ項目 + `thumb`） */
export interface MyGameRow {
  post_id: string;
  title: string;
  status: PostStatus;
  url: string;
  trial_url: string | null;
  calibration: "uncalibrated" | "calibrated" | "review" | "invalid";
  plays: number;
  likes: number;
  calibration_remaining?: number | undefined;
  restricted_reason?: Record<string, number> | undefined;
  author_score: number | null;
  published_at: string | null;
  updated_at: string;
  /** 静止サムネがあるか。公開の直後は無い（リンクの絵が「？」）。できたら、送ってよい合図 */
  thumb: boolean;
}

/* ---------- つなぎ方（接続プロンプト。文面は暫定） ---------- */

/** 流れの 3 行 */
export const FLOW = ["AI につなぐ", "AI に頼んで、遊んで確かめる", "公開する"] as const;

/** コネクタの URL（`<app-origin>/api/mcp`） */
export const connectorUrl = (origin: string): string => `${origin}/api/mcp`;

export type Ai = "muse" | "claude";
export const AI_NAME: Record<Ai, string> = { muse: "Muse", claude: "Claude" };

/** AI ごとの手順（`docs/manual-tests/muse-connect.md` の MC-1・MC-3 と同じ手順） */
export const AI_STEPS: Record<Ai, readonly string[]> = {
  muse: [
    "Muse の設定で「カスタムコネクタを追加」を選び、上の URL を貼る",
    "「接続」を押すとブラウザが開く。Google でログインして「許可する」",
    "Muse に戻って、下の文を貼る",
  ],
  claude: [
    "claude.ai の 設定 → コネクタ →「カスタムコネクタを追加」に、上の URL を貼る",
    "「接続」を押すとブラウザが開く。Google でログインして「許可する」",
    "Claude に戻って、下の文を貼る",
  ],
};

/** 最初に頼む文 */
export const FIRST_PROMPT =
  "GameFeed に投稿する、数秒で終わるミクロゲームを作って。まず下書きで投稿して、試遊の URL を教えて";

/** 同意の説明（mc#A.11 の許諾） */
export const LICENSE_NOTE =
  "投稿したゲームは、GameFeed の中で、ほかの人が改変して再投稿すること（リミックス）を許すことになります（CC BY 4.0 相当。元の作者として表示されます）。";

/* ---------- 一覧の行 ---------- */

export type RowAction = "share" | "replay" | "unpublish" | "republish" | "delete";
export const ACTION_LABEL: Record<Exclude<RowAction, "share" | "replay">, string> = {
  unpublish: "非公開にする",
  republish: "再公開",
  delete: "削除",
};

export interface RowView {
  postId: string;
  title: string;
  /** 状態の言葉。公開している行は「放送中」（mc#A.13）。ほかは暫定 */
  label: string;
  /** 放送中か（札の色を変える） */
  on: boolean;
  /** 「ランに入りました」の印 */
  inRun: boolean;
  /**
   * 静止サムネの URL。公開している行で `thumb` が true のときだけ（mc#A.13、#352）。ほかは null で、「？」の枠を出す。
   * 校正状態は見ない（絵ができた後で `invalid` になった行は、絵を出す）
   */
  thumb: string | null;
  plays: number;
  likes: number;
  /** 状態ごとに足す文 */
  notes: string[];
  /** 行を押した行き先。`draft` は試遊ページ、公開している行はゲームページ。ほかは押せない（null） */
  href: string | null;
  /** 「遊び直す」の行き先（試遊ページ） */
  replayHref: string | null;
  actions: RowAction[];
}

const LABEL: Record<PostStatus, string> = {
  draft: "下書き",
  limited: "放送中",
  public: "放送中",
  unpublished: "非公開",
  restricted: "制限中",
  removed: "削除済み",
};

const REPORT_LABEL = new Map<string, string>(REPORT_OPTIONS.map((o) => [o.category, o.label]));

export function rowView(g: MyGameRow): RowView {
  const id = encodeURIComponent(g.post_id);
  const published = g.status === "limited" || g.status === "public";
  const notes: string[] = [];
  if (g.status === "draft") {
    if (g.author_score === null) notes.push("遊んで確かめると公開できます");
  } else if (published) {
    if (g.calibration === "invalid") {
      // サムネはずっと無いので、「準備中」を出し続けない
      notes.push("ランには出ません（ゲームページでは遊べます）。直すなら新しい下書きで");
    } else if (g.calibration === "review") {
      notes.push("運営が確認しています");
    } else if (g.calibration === "uncalibrated") {
      // 公開の直後はリンクの絵が「？」なので、送ってよい合図にする（#307 の d）
      notes.push(g.thumb ? "共有できます" : "準備中（数分）");
      if (g.calibration_remaining !== undefined) {
        notes.push(`ランに入るまで あと ${g.calibration_remaining} 回`);
      }
    }
  } else if (g.status === "restricted") {
    const reasons = Object.entries(g.restricted_reason ?? {})
      .filter(([, n]) => n > 0)
      .map(([category, n]) => `${REPORT_LABEL.get(category) ?? category} ${n} 件`);
    notes.push(reasons.length > 0 ? `通報: ${reasons.join("、")}` : "運営が制限しています");
  } else if (g.status === "removed") {
    notes.push("運営が削除しました");
  }
  return {
    postId: g.post_id,
    title: g.title,
    label: LABEL[g.status],
    on: published,
    inRun: published && g.calibration === "calibrated",
    thumb: published && g.thumb ? `/api/posts/${id}/thumb` : null,
    plays: g.plays,
    likes: g.likes,
    notes,
    href: g.status === "draft" ? `/draft/${id}` : published ? `/g/${id}` : null,
    replayHref: published ? `/draft/${id}` : null,
    actions: published
      ? ["share", "replay", "unpublish"]
      : g.status === "unpublished"
        ? ["republish"]
        : g.status === "draft"
          ? ["delete"]
          : [],
  };
}

/** 「共有する」の文面とリンク（mc#A.13。動きは run#A.11 と同じ） */
export const shareTargetOf = (
  g: { post_id: string; title: string },
  origin: string,
): ShareTarget => ({
  text: `${g.title} をつくりました。→`,
  url: `${origin}/g/${encodeURIComponent(g.post_id)}`,
});

/* ---------- 応答の読み方 ---------- */

const isObject = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null;
const errorOf = (body: unknown): unknown => (isObject(body) ? body.error : undefined);

export type GamesReply =
  | { kind: "games"; games: MyGameRow[] }
  /** ログインしていない */
  | { kind: "signed_out" }
  | { kind: "banned" }
  | { kind: "failed"; detail: string };

function isGame(x: unknown): x is MyGameRow {
  if (!isObject(x)) return false;
  return (
    typeof x.post_id === "string" &&
    typeof x.title === "string" &&
    typeof x.status === "string" &&
    STATUSES.includes(x.status) &&
    typeof x.calibration === "string" &&
    CALIBRATIONS.includes(x.calibration) &&
    typeof x.plays === "number" &&
    typeof x.likes === "number" &&
    (x.author_score === null || typeof x.author_score === "number") &&
    typeof x.thumb === "boolean" &&
    (x.calibration_remaining === undefined || typeof x.calibration_remaining === "number") &&
    (x.restricted_reason === undefined || isObject(x.restricted_reason))
  );
}

/** `GET /api/me/games` の応答を読む。別のもの（プロキシ）が返した同じ状態は、API の答えとして読まない */
export function readGames(status: number, body: unknown): GamesReply {
  if (status === 200 && isObject(body) && Array.isArray(body.games) && body.games.every(isGame)) {
    return { kind: "games", games: body.games };
  }
  if (status === 401 && errorOf(body) === "unauthorized") return { kind: "signed_out" };
  if (status === 403 && errorOf(body) === "banned") return { kind: "banned" };
  return { kind: "failed", detail: String(status) };
}

export type ActionReply =
  | { kind: "ok" }
  | { kind: "signed_out" }
  | { kind: "not_found" }
  | { kind: "invalid_state" }
  | { kind: "storage_failed" }
  | { kind: "failed"; detail: string };

const ACTION_ERRORS = {
  401: ["unauthorized", "signed_out"],
  404: ["not_found", "not_found"],
  409: ["invalid_state", "invalid_state"],
  503: ["storage_failed", "storage_failed"],
} as const;

/** 非公開・再公開・削除の応答を読む */
export function readActionReply(status: number, body: unknown): ActionReply {
  if (status === 200 || status === 204) return { kind: "ok" };
  const known = ACTION_ERRORS[status as keyof typeof ACTION_ERRORS];
  if (known && errorOf(body) === known[0]) return { kind: known[1] };
  return { kind: "failed", detail: String(status) };
}

/** 操作の結果の文。うまくいったときは何も言わない（一覧が変わる） */
export function actionText(reply: ActionReply): string | null {
  switch (reply.kind) {
    case "ok":
      return null;
    case "signed_out":
      return "ログインが切れました。ログインし直してください。";
    case "not_found":
      return "そのゲームは見つかりません。";
    case "invalid_state":
      return "ゲームの状態が変わっていました。一覧を読み直しました。";
    case "storage_failed":
      return "反映できませんでした。もう一度試してください。";
    case "failed":
      return `うまくいきませんでした（${reply.detail}）。`;
  }
}
