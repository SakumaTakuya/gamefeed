// この端末の、エンドレスのこれまでの最高（ホームに出す。host-design.md A.12、#301）。
// 遊ぶ側は匿名なので、端末が覚える（自分のランを覚えるのと同じ考え方。run#A.14、#344）。端末を替えると消える。

/** 最高の本数と、そのランの総合偏差値（無いランは null） */
export interface Best {
  reached: number;
  avg: number | null;
}

const KEY = "gf:best";

/** 保存が使えない・壊れている端末では、記録なしとして動く */
export function bestRun(store: {
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
}) {
  const read = (): Best | null => {
    try {
      const x: unknown = JSON.parse(store.getItem(KEY) ?? "null");
      if (!x || typeof x !== "object") return null;
      const { reached, avg } = x as { reached?: unknown; avg?: unknown };
      if (typeof reached !== "number" || !Number.isInteger(reached) || reached < 1) return null;
      return { reached, avg: typeof avg === "number" && Number.isFinite(avg) ? avg : null };
    } catch {
      return null;
    }
  };
  return {
    read,
    /**
     * 成績表を出したランを比べ、上なら覚える。比べるのは本数（エンドレスの記録は本数）。
     * 同じ本数なら、総合偏差値が高いほう。1 本も遊んでいないランは記録にしない
     */
    offer(run: { reached: number; avg_deviation: number | null }): void {
      if (run.reached < 1) return;
      const now = read();
      const better =
        !now ||
        run.reached > now.reached ||
        (run.reached === now.reached && (run.avg_deviation ?? -1) > (now.avg ?? -1));
      if (!better) return;
      try {
        store.setItem(KEY, JSON.stringify({ reached: run.reached, avg: run.avg_deviation }));
      } catch {
        // 覚えられない端末では、ホームに記録が出ないだけ
      }
    },
  };
}

/** ホームの 1 行（hd#A.12）。総合偏差値が無ければ本数だけ */
export const bestLine = (b: Best): string =>
  `これまでの最高 ${b.reached} 本${b.avg === null ? "" : ` ／ 総合偏差値 ${b.avg.toFixed(1)}`}`;
