// ラン API（run#A.3）の呼び出しと、応答の読み方。主体は `X-Device-Id`（#161 の 1）。
// 応答はサーバのものでも形を確かめてから使う（古いデプロイや途中のプロキシの応答で画面を壊さない）。
import { parseThemeLink, type ThemeLink, themeLink } from "@gamefeed/domain";
import type { InputLogEntry } from "@gamefeed/sdk";
import { DEVICE_ID_HEADER } from "./device-id.ts";

/** 計画の、山札の 1 位置（run#A.3） */
export interface PlanEntry {
  post_id: string;
  is_new: boolean;
  /** この点数未満ならミス。未校正のゲームは目標点の半分（sc#A.6）。null（デイリー）はミスにならない */
  miss_below: number | null;
  /** 論理フレーム数。`init.time_limit` に入れる */
  time_limit: number;
}

/** デイリーのランのお題・日付・記録になるか（run#A.3、#385） */
export interface DailyInfo {
  theme: { slug: string; title: string };
  /** ランの日付（JST の暦日、`YYYY-MM-DD`） */
  date: string;
  /** 計画では作成の時点、成績表では今の値 */
  recorded: boolean;
}

/** 凍結した計画（`POST /runs` の応答） */
export interface RunPlan {
  runId: string;
  /** ランの seed。32 bit 符号なし */
  seed: number;
  deck: PlanEntry[];
  /** デイリーだけ */
  daily?: DailyInfo;
}

/** 手番の結果の本文（sc#A.2 の 4 つの形） */
export type TurnBody =
  | { via: "guest"; score: number; frames: number; inputs: readonly InputLogEntry[] }
  | { via: "timeout" }
  | { via: "error" }
  | { via: "noload" };

/** `PUT /runs/{id}/turns/{t}` の応答を、Host が区別する 4 つに読んだもの */
export type TurnReply =
  | {
      kind: "settled";
      settled: number;
      /** 受理時の偏差値。未校正・新作扱い・skip は null */
      deviation: number | null;
      miss: boolean;
      /** 偏差値を出さない遊んだ結果の `min(1, score / target)` */
      ratio: number | null;
    }
  | { kind: "out_of_order"; settled: number }
  | { kind: "closed"; settled: number }
  /** 応答なし・ほかのステータス。送り直す */
  | { kind: "failed" };

export interface ReportTurn {
  turn: number;
  post_id: string;
  kind: "ok" | "miss" | "skip";
  deviation: number | null;
  ratio: number | null;
  is_new: boolean;
  speed: number;
}

/** 凍結した成績表（`finish` の応答。run#A.11）。Host は描くだけ */
export interface RunReport {
  run_id: string;
  mode: "endless" | "daily";
  ended: "lives" | "limit" | "abandoned" | "error";
  reached: number;
  avg_deviation: number | null;
  symbols: string | null;
  turns: ReportTurn[];
  /** デイリーだけ */
  daily?: DailyInfo;
}

const isObject = (x: unknown): x is Record<string, unknown> =>
  typeof x === "object" && x !== null && !Array.isArray(x);
const isCount = (x: unknown): x is number => typeof x === "number" && Number.isInteger(x) && x >= 0;
const isNumberOrNull = (x: unknown): x is number | null =>
  x === null || (typeof x === "number" && Number.isFinite(x));

/** `slug` と日付の形を確かめる。どちらもリンクに入れるので、リンクとして読めるものだけ通す */
function readLink(theme: unknown, date: unknown): ThemeLink | null {
  if (typeof theme !== "string" || typeof date !== "string") return null;
  return parseThemeLink(themeLink({ theme, date }));
}

/** デイリーの応答に付くお題・日付・記録。無い・形が違うときは null */
function readDaily(body: Record<string, unknown>): DailyInfo | null {
  const { theme, date, recorded } = body;
  if (!isObject(theme) || typeof theme.title !== "string" || typeof recorded !== "boolean") {
    return null;
  }
  const link = readLink(theme.slug, date);
  return link && { theme: { slug: link.theme, title: theme.title }, date: link.date, recorded };
}

export function readPlan(body: unknown): RunPlan | null {
  if (!isObject(body) || typeof body.run_id !== "string") return null;
  if (!isCount(body.seed) || body.seed > 0xffffffff) return null;
  if (!Array.isArray(body.deck) || body.deck.length === 0) return null;
  const deck: PlanEntry[] = [];
  for (const e of body.deck as unknown[]) {
    if (!isObject(e) || typeof e.post_id !== "string" || typeof e.is_new !== "boolean") return null;
    if (!isNumberOrNull(e.miss_below)) return null;
    if (!isCount(e.time_limit) || e.time_limit < 1) return null;
    deck.push({
      post_id: e.post_id,
      is_new: e.is_new,
      miss_below: e.miss_below,
      time_limit: e.time_limit,
    });
  }
  const daily = readDaily(body);
  return { runId: body.run_id, seed: body.seed, deck, ...(daily ? { daily } : {}) };
}

export function readTurnReply(status: number, body: unknown): TurnReply {
  if (!isObject(body) || !isCount(body.settled)) return { kind: "failed" };
  const settled = body.settled;
  if (status === 200) {
    return {
      kind: "settled",
      settled,
      deviation: isNumberOrNull(body.deviation) ? body.deviation : null,
      miss: body.miss === true,
      ratio: isNumberOrNull(body.ratio) ? body.ratio : null,
    };
  }
  if (status === 409 && body.error === "out_of_order") return { kind: "out_of_order", settled };
  if (status === 409 && body.error === "run_closed") return { kind: "closed", settled };
  return { kind: "failed" };
}

const ENDED = ["lives", "limit", "abandoned", "error"] as const;
const KINDS = ["ok", "miss", "skip"] as const;

export function readReport(body: unknown): RunReport | null {
  if (!isObject(body) || typeof body.run_id !== "string") return null;
  if (body.mode !== "endless" && body.mode !== "daily") return null;
  const ended = ENDED.find((e) => e === body.ended);
  if (!ended || !isCount(body.reached) || !isNumberOrNull(body.avg_deviation)) return null;
  if (body.symbols !== null && typeof body.symbols !== "string") return null;
  if (!Array.isArray(body.turns)) return null;
  const turns: ReportTurn[] = [];
  for (const t of body.turns as unknown[]) {
    if (!isObject(t) || !isCount(t.turn) || typeof t.post_id !== "string") return null;
    const kind = KINDS.find((k) => k === t.kind);
    if (!kind || !isNumberOrNull(t.deviation) || !isNumberOrNull(t.ratio)) return null;
    if (typeof t.is_new !== "boolean" || typeof t.speed !== "number") return null;
    turns.push({
      turn: t.turn,
      post_id: t.post_id,
      kind,
      deviation: t.deviation,
      ratio: t.ratio,
      is_new: t.is_new,
      speed: t.speed,
    });
  }
  const daily = body.mode === "daily" ? readDaily(body) : null;
  if (body.mode === "daily" && !daily) return null;
  return {
    run_id: body.run_id,
    mode: body.mode,
    ended,
    reached: body.reached,
    avg_deviation: body.avg_deviation,
    symbols: body.symbols,
    turns,
    ...(daily ? { daily } : {}),
  };
}

export type CreateRunResult =
  | { ok: true; plan: RunPlan }
  /** 出せるゲームが 0 本（409 `no_games`） */
  | { ok: false; error: "no_games" }
  /** 共有リンクのランが無い（404 `run_not_found`） */
  | { ok: false; error: "run_not_found" }
  /** 特番のリンクのお題が無い（404）・終わった（409） */
  | { ok: false; error: "theme_not_found" | "theme_closed" }
  | { ok: false; error: "failed"; status: number };

const jsonHeaders = (device: string): Record<string, string> => ({
  "content-type": "application/json",
  accept: "application/json",
  [DEVICE_ID_HEADER]: device,
});

/** エンドレスのランを作る。fromRun があれば、そのランの山札を写す（run#A.3） */
export const createRun = (device: string, fromRun: string | null): Promise<CreateRunResult> =>
  postRun(device, fromRun ? { mode: "endless", from_run: fromRun } : { mode: "endless" });

/** デイリーのランを作る。theme はお題の `slug`。日付はサーバが決める（run#A.3） */
export const createDailyRun = (device: string, theme: string): Promise<CreateRunResult> =>
  postRun(device, { mode: "daily", theme });

async function postRun(
  device: string,
  input: { mode: "endless"; from_run?: string } | { mode: "daily"; theme: string },
): Promise<CreateRunResult> {
  const res = await fetch("/api/runs", {
    method: "POST",
    headers: jsonHeaders(device),
    body: JSON.stringify(input),
  });
  const body: unknown = await res.json().catch(() => null);
  if (res.status === 201) {
    const plan = readPlan(body);
    // デイリーなのにお題と日付が読めない計画で進めると、エンドレスとして遊ばせてしまう（`controller.ts` の mode）
    const usable = plan && (input.mode === "endless" || plan.daily);
    return usable ? { ok: true, plan } : { ok: false, error: "failed", status: res.status };
  }
  const error = isObject(body) ? body.error : undefined;
  if (res.status === 409 && error === "no_games") return { ok: false, error: "no_games" };
  if (res.status === 404 && (error === "run_not_found" || error === "theme_not_found")) {
    return { ok: false, error };
  }
  if (res.status === 409 && error === "theme_closed") return { ok: false, error };
  return { ok: false, error: "failed", status: res.status };
}

/** `GET /runs/{id}` の結果（run#A.3） */
export type RunLookup =
  /** ランを作った主体: `finish` と同じ成績表 */
  | { kind: "report"; report: RunReport }
  /** ほかの主体: 本数と総合偏差値だけ。デイリーなら、その特番のリンクも */
  | { kind: "brief"; reached: number; avg: number | null; link?: ThemeLink }
  /** 開いているラン・通信エラーで終わったラン・無いラン・読めない応答 */
  | { kind: "none" };

/** `GET /runs/{id}` の応答を読む。形の違う応答は「読めない」 */
export function readRunLookup(status: number, body: unknown): RunLookup {
  if (status !== 200 || !isObject(body)) return { kind: "none" };
  const report = readReport(body);
  if (report) return { kind: "report", report };
  const { reached, avg_deviation: avg } = body;
  if (typeof reached !== "number" || !Number.isInteger(reached) || reached < 0) {
    return { kind: "none" };
  }
  if (avg !== null && typeof avg !== "number") return { kind: "none" };
  const link =
    body.mode === "daily" && isObject(body.theme) ? readLink(body.theme.slug, body.date) : null;
  return { kind: "brief", reached, avg, ...(link ? { link } : {}) };
}

/** 閉じたランの成績表を読む（run#A.3）。通信の失敗も「読めない」として返す（例外にしない） */
export async function fetchRun(device: string, runId: string): Promise<RunLookup> {
  try {
    const res = await fetch(`/api/runs/${encodeURIComponent(runId)}`, {
      headers: { [DEVICE_ID_HEADER]: device },
    });
    return readRunLookup(res.status, await res.json().catch(() => null));
  } catch {
    return { kind: "none" };
  }
}

/** 手番 t の結果を送る。通信の失敗も `failed` として返す（例外にしない） */
export async function putTurn(
  device: string,
  runId: string,
  turn: number,
  body: TurnBody,
): Promise<TurnReply> {
  try {
    const res = await fetch(`/api/runs/${encodeURIComponent(runId)}/turns/${turn}`, {
      method: "PUT",
      headers: jsonHeaders(device),
      // keepalive は付けない。本文の上限（64 KiB）を超えると、ページが開いていても通信エラーになる。
      // 入力ログには大きさの上限が無いので、超えた手番は何度送り直しても記録に入らなくなる
      body: JSON.stringify(body),
    });
    return readTurnReply(res.status, await res.json().catch(() => null));
  } catch {
    return { kind: "failed" };
  }
}

/** ランを閉じて成績表を受け取る。何度呼んでも同じ（run#A.3）。取れなければ null */
export async function finishRun(device: string, runId: string): Promise<RunReport | null> {
  try {
    const res = await fetch(`/api/runs/${encodeURIComponent(runId)}/finish`, {
      method: "POST",
      headers: jsonHeaders(device),
      keepalive: true,
    });
    if (res.status !== 200) return null;
    return readReport(await res.json().catch(() => null));
  } catch {
    return null;
  }
}

/** 今日のお題（`GET /themes/today`。run#A.3） */
export interface Today {
  /** JST の暦日 */
  date: string;
  /** 今日のお題。無い日は null。`games` は今ランに出せる本数 */
  theme: { slug: string; title: string; games: number } | null;
}

export function readToday(status: number, body: unknown): Today | null {
  if (status !== 200 || !isObject(body)) return null;
  const { date, theme } = body;
  if (theme === null) {
    // 日付だけを確かめる（お題の側は仮の値）
    const ok = readLink("x", date);
    return ok && { date: ok.date, theme: null };
  }
  if (!isObject(theme) || typeof theme.title !== "string") return null;
  if (!isCount(theme.games) || theme.games < 1) return null;
  const link = readLink(theme.slug, date);
  return (
    link && {
      date: link.date,
      theme: { slug: link.theme, title: theme.title, games: theme.games },
    }
  );
}

/** 今日のお題を待つ上限（ms。暫定）。表紙はこれを待つので、遅ければ「読めなかった」として進む */
const TODAY_TIMEOUT_MS = 1500;

/** 今日のお題を読む。読めない・遅いときは null（出さないだけで、ほかは止めない） */
export async function fetchToday(): Promise<Today | null> {
  const read = async (): Promise<Today | null> => {
    const res = await fetch("/api/themes/today", { headers: { accept: "application/json" } });
    return readToday(res.status, await res.json());
  };
  const late = new Promise<null>((resolve) => setTimeout(() => resolve(null), TODAY_TIMEOUT_MS));
  return Promise.race([read().catch(() => null), late]);
}
