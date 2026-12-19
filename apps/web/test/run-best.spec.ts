// この端末の、エンドレスのこれまでの最高（hd#A.12、#301）。
import { describe, expect, it } from "vitest";
import { bestLine, bestRun } from "../src/run/best.ts";

function memory(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
  };
}

describe("R-hd.A12-2 これまでの最高は端末が覚える", () => {
  it("何も覚えていなければ無い。成績表を出したランを覚える", () => {
    const best = bestRun(memory());
    expect(best.read()).toBeNull();
    best.offer({ reached: 12, avg_deviation: 52.04 });
    expect(best.read()).toEqual({ reached: 12, avg: 52.04 });
  });

  it("比べるのは本数。多ければ替え、少なければ替えない。同じ本数なら総合偏差値が高いほう", () => {
    const best = bestRun(memory());
    best.offer({ reached: 12, avg_deviation: 52 });
    best.offer({ reached: 11, avg_deviation: 70 });
    expect(best.read()).toEqual({ reached: 12, avg: 52 });
    best.offer({ reached: 12, avg_deviation: 51 });
    expect(best.read()).toEqual({ reached: 12, avg: 52 });
    best.offer({ reached: 12, avg_deviation: 55.5 });
    expect(best.read()).toEqual({ reached: 12, avg: 55.5 });
    // 総合偏差値の無いランでも、本数が多ければ替える
    best.offer({ reached: 13, avg_deviation: null });
    expect(best.read()).toEqual({ reached: 13, avg: null });
    best.offer({ reached: 13, avg_deviation: 40 });
    expect(best.read()).toEqual({ reached: 13, avg: 40 });
  });

  it("1 本も遊んでいないランは記録にしない", () => {
    const best = bestRun(memory());
    best.offer({ reached: 0, avg_deviation: null });
    expect(best.read()).toBeNull();
  });

  it("保存が壊れている・使えない端末では、記録なしとして動く（例外にしない）", () => {
    for (const raw of ["{", "[]", '"x"', '{"reached":"12"}', '{"reached":0}', '{"reached":1.5}']) {
      expect(bestRun(memory({ "gf:best": raw })).read(), raw).toBeNull();
    }
    expect(bestRun(memory({ "gf:best": '{"reached":3,"avg":"x"}' })).read()).toEqual({
      reached: 3,
      avg: null,
    });
    const broken = bestRun({
      getItem: () => {
        throw new Error("denied");
      },
      setItem: () => {
        throw new Error("denied");
      },
    });
    expect(broken.read()).toBeNull();
    expect(() => broken.offer({ reached: 5, avg_deviation: 50 })).not.toThrow();
  });

  it("ホームの 1 行。総合偏差値が無ければ本数だけ", () => {
    expect(bestLine({ reached: 23, avg: 58.24 })).toBe("これまでの最高 23 本 ／ 総合偏差値 58.2");
    expect(bestLine({ reached: 4, avg: null })).toBe("これまでの最高 4 本");
  });
});
