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

/** 流れの 3 つ。そのまま STEP 1〜3 のカードの見出しにする（mc#A.13、#356） */
export const FLOW = ["AI につなぐ", "AI に頼んで、遊んで確かめる", "公開する"] as const;

/** ログイン前の見出しの下のひとこと */
export const LEAD = [
  "つくるのは、あなたの AI。",
  "つなぐと、頼むだけで数秒のゲームが放送できます。",
] as const;

/** STEP 3 のカードの文 */
export const STEP3_NOTE = "遊んでよければ、AI に「公開して」と頼む。数分で「放送中」になります。";

/** コネクタの URL（`<app-origin>/api/mcp`） */
export const connectorUrl = (origin: string): string => `${origin}/api/mcp`;

export type Ai = "muse" | "claude";
export const AI_NAME: Record<Ai, string> = { muse: "Muse", claude: "Claude" };

/**
 * Muse に頼む文（STEP 1）。Muse は会話でコネクタを作る。コネクタを足す設定は無い（mc#A.13、#373）
 */
export const connectPrompt = (origin: string): string =>
  `${connectorUrl(origin)} の MCP サーバー（GameFeed）につなぐカスタムコネクタを作って。`;

/** Muse の STEP 1 のひとこと */
export const MUSE_CONNECT_NOTE =
  "文が入った Muse が開きます。送ると、Muse がコネクタを作ります。ブラウザが開いたら、Google でログインして「許可する」";

/** Claude の STEP 1 の手順（`docs/manual-tests/muse-connect.md` の MC-3 と同じ） */
export const CLAUDE_STEPS = [
  "claude.ai の 設定 → コネクタ →「カスタムコネクタを追加」に、上の URL を貼る",
  "「接続」を押すとブラウザが開く。Google でログインして「許可する」",
] as const;

/** 「<AI> で開く」の行き先の元。文は `encodeURIComponent` して後ろに付ける */
const OPEN_IN_AI: Record<Ai, string> = {
  muse: "https://muse.ai/?prompt=",
  claude: "https://claude.ai/new?q=",
};

/**
 * 「<AI> で開く」のリンク（mc#A.13、#373）。文が入力欄に入った AI が開く。送信はされない。
 * どちらの形も AI の側の公式の約束ではない（2026-12-20 に iPhone の Safari でオーナーが確かめた）。
 * 変わると AI のトップが開くだけで文が消えるので、画面には「文をコピー」を必ず残す
 */
export const openInAiUrl = (ai: Ai, say: string): string =>
  `${OPEN_IN_AI[ai]}${encodeURIComponent(say)}`;

/** STEP 2 のひとこと */
export const firstPromptNote = (ai: Ai): string =>
  `文が入った ${AI_NAME[ai]} が開きます。送ると、AI が試遊のリンクをくれます`;

/** 最初に頼む文 */
export const FIRST_PROMPT =
  "GameFeed に投稿する、数秒で終わるミクロゲームを作って。まず下書きで投稿して、試遊の URL を教えて";

/** 同意の説明（mc#A.11 の許諾） */
export const LICENSE_NOTE =
  "投稿したゲームは、GameFeed の中で、ほかの人が改変して再投稿すること（リミックス）を許すことになります（CC BY 4.0 相当。元の作者として表示されます）。";

/* ---------- 一覧の行 ---------- */

export type RowAction = "share" | "replay" | "trial" | "unpublish" | "republish" | "delete";
/** サーバを呼ぶ操作（ほかはリンクと共有） */
export type SendAction = "unpublish" | "republish" | "delete";
export const ACTION_LABEL: Record<SendAction, string> = {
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
  /** 「エンドレスに入りました」の印 */
  inRun: boolean;
  /**
   * 静止サムネの URL。公開している行で `thumb` が true のときだけ（mc#A.13、#352）。ほかは null で、「？」の枠を出す。
   * 校正状態は見ない（絵ができた後で `invalid` になった行は、絵を出す）
   */
  thumb: string | null;
  plays: number;
  likes: number;
  /** カードの形。放送中 / 下書き（点線の枠）/ そのほか（地を抜く） */
  card: "on" | "draft" | "off";
  /** 数の出し方。公開している行は印と数、非公開は「n 回あそばれた」、ほかは出さない */
  counts: "stats" | "played" | "none";
  /** 札の隣のひとこと（「エンドレスに入りました」「準備中（数分）」「共有できます」） */
  badge: { text: string; tone: "run" | "dim" } | null;
  /** 校正までの残り。5 目盛りのうち点く数と、文 */
  meter: { lit: number; text: string } | null;
  /** 状態ごとに足す文 */
  notes: string[];
  /** 行を押した行き先。`draft` は試遊ページ、公開している行はゲームページ。ほかは押せない（null） */
  href: string | null;
  /** 「遊び直す」の行き先（試遊ページ） */
  replayHref: string | null;
  /** 「遊んで確かめる」の行き先（下書きの試遊ページ） */
  trialHref: string | null;
  actions: RowAction[];
  /** 主な操作。これだけ黄色いボタンにし、ほかは文字のリンクに下げる（#356） */
  primary: RowAction | null;
}

const LABEL: Record<PostStatus, string> = {
  draft: "下書き",
  limited: "放送中",
  public: "放送中",
  unpublished: "非公開",
  restricted: "制限中",
  removed: "削除済み",
};

/** 校正に要る件数（`calibration_remaining` は 5 − n。mc#A.3）。メーターの目盛りの数 */
export const METER_PIPS = 5;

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
      notes.push("エンドレスには出ません（ゲームページでは遊べます）。直すなら新しい下書きで");
    } else if (g.calibration === "review") {
      notes.push("運営が確認しています");
    }
  } else if (g.status === "restricted") {
    const reasons = Object.entries(g.restricted_reason ?? {})
      .filter(([, n]) => n > 0)
      .map(([category, n]) => `${REPORT_LABEL.get(category) ?? category} ${n} 件`);
    notes.push(reasons.length > 0 ? `通報: ${reasons.join("、")}` : "運営が制限しています");
  } else if (g.status === "removed") {
    notes.push("運営が削除しました");
  }
  const uncalibrated = published && g.calibration === "uncalibrated";
  const inRun = published && g.calibration === "calibrated";
  const actions: RowAction[] = published
    ? ["share", "replay", "unpublish"]
    : g.status === "unpublished"
      ? ["republish"]
      : g.status === "draft"
        ? ["trial", "delete"]
        : [];
  return {
    postId: g.post_id,
    title: g.title,
    label: LABEL[g.status],
    on: published,
    inRun,
    card: published ? "on" : g.status === "draft" ? "draft" : "off",
    counts: published ? "stats" : g.status === "unpublished" ? "played" : "none",
    badge: inRun
      ? { text: "エンドレスに入りました", tone: "run" }
      : uncalibrated
        ? // 公開の直後はリンクの絵が「？」なので、送ってよい合図にする（#307 の d）
          { text: g.thumb ? "共有できます" : "準備中（数分）", tone: "dim" }
        : null,
    meter:
      uncalibrated && g.calibration_remaining !== undefined
        ? {
            lit: Math.min(METER_PIPS, Math.max(0, METER_PIPS - g.calibration_remaining)),
            // 残り 0 は、件数は足りたが分布の検査にまだ通っていない。「あと 0 回」とは書かない
            text:
              g.calibration_remaining > 0
                ? `エンドレスに入るまで あと ${g.calibration_remaining} 回`
                : "もう少し遊ばれるとエンドレスに入ります",
          }
        : null,
    thumb: published && g.thumb ? `/api/posts/${id}/thumb` : null,
    plays: g.plays,
    likes: g.likes,
    notes,
    href: g.status === "draft" ? `/draft/${id}` : published ? `/g/${id}` : null,
    replayHref: published ? `/draft/${id}` : null,
    trialHref: g.status === "draft" ? `/draft/${id}` : null,
    actions,
    primary: actions[0] ?? null,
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
