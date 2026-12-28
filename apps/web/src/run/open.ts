// `/r/<run_id>` の開き方（run#A.14。#296、#299）。
// - ほかの人のラン: その山札で新しいランを作る。並べて元のランの記録（本数と総合偏差値）を読み、表紙と成績表に出す
// - ほかの人のデイリーのラン: その特番のリンク（`/t/<theme>/<date>`）へ移す（#385。アドレス欄の URL を写して送った人のため）
// - 自分のラン: 成績表を読み直して出す。新しいランは作らない（ゲームページから戻る、読み込み直す、自分の共有リンクを開く）
// 通信と保存は渡してもらう（テストで差し替える）。進行（`controller.ts`）には関わらない。
import type { ThemeLink } from "@gamefeed/domain";
import type { CreateRunResult, RunLookup, RunReport } from "./api.ts";

/** 元のランの記録。表紙の札と、成績表の 1 行に出す */
export interface RunRecord {
  reached: number;
  avg: number | null;
}

export interface OpenDeps {
  fetchRun: (runId: string) => Promise<RunLookup>;
  createRun: (fromRun: string | null) => Promise<CreateRunResult>;
  /** この端末が、自分の閉じたランとして覚えているか */
  isOwn: (runId: string) => boolean;
}

export type Opened =
  /** 自分のランの成績表を出す。新しいランは作っていない */
  | { kind: "report"; report: RunReport }
  /** ほかの人のデイリーのラン。デイリーは `from_run` で写せないので、特番のリンクへ移す */
  | { kind: "moved"; link: ThemeLink }
  /**
   * ランを作った（か、作れなかった）。`record` は元のランの記録で、後から届く。読めなければ null。
   * `own` は、端末が覚えていなかったのに自分のランだったときの成績表（覚えるのは 10 本まで）。
   * 表紙のまま（まだ始めていない）なら、成績表に替える。作ったランは使わずに期限で閉じる
   */
  | {
      kind: "play";
      created: CreateRunResult;
      record: Promise<RunRecord | null>;
      own: Promise<RunReport | null>;
    };

const recordOf = (found: RunLookup): RunRecord | null =>
  found.kind === "brief" ? { reached: found.reached, avg: found.avg } : null;
const NONE = Promise.resolve(null);

/**
 * ページを開く。
 * 自分のランかどうかは、サーバに聞く前には分からない。聞いてから決めると、ほかの人のリンクを開いた人の表紙まで
 * 待たせることになる。そこで、この端末が覚えている自分のランのときだけ、先に成績表を読む（`isOwn`）。
 * それ以外は、記録の応答を待たずにランを作る（読み取りは表紙を出すのを待たせない）
 */
export async function openRun(fromRun: string | null, deps: OpenDeps): Promise<Opened> {
  if (fromRun === null) {
    return { kind: "play", created: await deps.createRun(null), record: NONE, own: NONE };
  }
  const lookup = (): Promise<RunLookup> =>
    deps.fetchRun(fromRun).catch((): RunLookup => ({ kind: "none" }));
  if (deps.isOwn(fromRun)) {
    const found = await lookup();
    if (found.kind === "report") return { kind: "report", report: found.report };
    // 覚えていたが読めなかった（閉じていない、期限切れ、通信の失敗）。ふつうに遊ぶ。記録は、いま読めなかったので出さない
    return { kind: "play", created: await deps.createRun(fromRun), record: NONE, own: NONE };
  }
  const found = lookup();
  const own = found.then((f) => (f.kind === "report" ? f.report : null));
  const created = await deps.createRun(fromRun);
  if (!created.ok) {
    // ランを作れなかった。自分のランなら、読めた成績表を出す（エラーの画面にしない）
    const report = await own;
    if (report) return { kind: "report", report };
    const f = await found;
    if (f.kind === "brief" && f.link) return { kind: "moved", link: f.link };
  }
  return { kind: "play", created, record: found.then(recordOf), own };
}

/** 表紙の記録の箱の 2 行目（hd#A.4）。1 行目は「この山札の記録」 */
export const recordTag = (r: RunRecord): string => `${r.reached} 本に挑戦`;

/** 成績表の 1 行（hd#A.8）。元のランの本数と、今のランの本数を比べる。比べるのは本数だけ */
export function recordLine(r: RunRecord, reached: number): string {
  const head = `この山札の記録 ${r.reached} 本`;
  if (reached < r.reached) return `${head}まで、あと ${r.reached - reached} 本`;
  return reached === r.reached ? `${head}に並んだ` : `${head}を更新！`;
}

/* ---------- この端末の、自分の閉じたラン ---------- */

type Titles = Readonly<Record<string, { title: string }>>;
const KEY = "gf:own-runs";
const KEEP = 10;

/**
 * この端末で閉じたラン（成績表を出したラン）を覚える。新しい順に 10 本まで。
 * 題名も一緒に覚える: 成績表の科目欄の題名は、遊んだときにゲームから受け取ったもので、サーバの成績表には無い。
 * 保存が使えない・壊れている端末では、何も覚えていないものとして動く
 */
export function ownRuns(store: {
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
}) {
  const read = (): { id: string; titles: Titles }[] => {
    try {
      const parsed: unknown = JSON.parse(store.getItem(KEY) ?? "[]");
      if (!Array.isArray(parsed)) return [];
      return parsed.flatMap((x) =>
        x && typeof x === "object" && typeof (x as { id?: unknown }).id === "string"
          ? [
              {
                id: (x as { id: string }).id,
                titles: readTitles((x as { titles?: unknown }).titles),
              },
            ]
          : [],
      );
    } catch {
      return [];
    }
  };
  return {
    has: (runId: string): boolean => read().some((r) => r.id === runId),
    titles: (runId: string): Titles => read().find((r) => r.id === runId)?.titles ?? {},
    remember(runId: string, titles: Titles): void {
      try {
        const rest = read().filter((r) => r.id !== runId);
        store.setItem(KEY, JSON.stringify([{ id: runId, titles }, ...rest].slice(0, KEEP)));
      } catch {
        // 覚えられない端末では、読み込み直すと新しいランになる
      }
    },
  };
}

function readTitles(x: unknown): Titles {
  if (!x || typeof x !== "object") return {};
  const out: Record<string, { title: string }> = {};
  for (const [id, v] of Object.entries(x)) {
    const title = (v as { title?: unknown } | null)?.title;
    if (typeof title === "string") out[id] = { title };
  }
  return out;
}
