// 音の出口（hd#A.13、#389）。端末の AudioContext は境界の外なので、状態だけを真似たもので確かめる。
import { describe, expect, it } from "vitest";
import { type AudioDevice, createSoundOutput } from "../src/sound/output.ts";

/** `resume` / `suspend` を呼んだ順に覚え、`allow` のときだけ状態を変える */
function device(opts: { allow?: boolean; fail?: "throw" | "reject" } = {}) {
  const calls: string[] = [];
  const d = {
    state: "suspended" as string,
    calls,
    async resume() {
      calls.push("resume");
      if (opts.fail === "reject") throw new Error("NotAllowedError");
      if (opts.allow !== false) d.state = "running";
    },
    async suspend() {
      calls.push("suspend");
      d.state = "suspended";
    },
  };
  return d;
}

describe("音の出口（hd#A.13）", () => {
  it("R-hd.A13-1 押すまでは作らず、押したときに作って有効にする", () => {
    const d = device();
    let made = 0;
    const out = createSoundOutput(() => {
      made++;
      return d;
    });
    expect(out.state).toBe("none");
    expect(out.device).toBeNull();
    expect(made).toBe(0);
    out.unlock();
    expect(out.state).toBe("running");
    expect(out.device).toBe(d);
    out.unlock();
    // 2 回目からは作り直さない。動いていれば何もしない
    expect(made).toBe(1);
    expect(d.calls).toEqual(["resume"]);
  });

  it("R-hd.A13-1 端末に止められていたら、次に押したときに有効にし直す", () => {
    const d = device();
    const out = createSoundOutput(() => d);
    out.unlock();
    // iOS は電話などで "interrupted" にする
    d.state = "interrupted";
    expect(out.state).toBe("interrupted");
    out.unlock();
    expect(out.state).toBe("running");
    expect(d.calls).toEqual(["resume", "resume"]);
  });

  it("R-hd.A13-1 画面が隠れたら止め、戻ったら続ける（H10）", () => {
    const d = device();
    const out = createSoundOutput(() => d);
    out.unlock();
    out.setHidden(true);
    expect(out.state).toBe("suspended");
    out.setHidden(false);
    expect(out.state).toBe("running");
  });

  it("R-hd.A13-1 隠れている間に押されても鳴らさず、戻ったときに鳴らす（H10）", () => {
    const d = device();
    const out = createSoundOutput(() => d);
    out.setHidden(true);
    out.unlock();
    expect(out.state).toBe("suspended");
    out.setHidden(false);
    expect(out.state).toBe("running");
  });

  it("R-hd.A13-1 押す前に隠れて戻っても、作らない", () => {
    let made = 0;
    const out = createSoundOutput(() => {
      made++;
      return device();
    });
    out.setHidden(true);
    out.setHidden(false);
    expect(made).toBe(0);
    expect(out.state).toBe("none");
  });

  it("R-hd.A13-1 作れない・有効にできない端末でも例外を出さない（H9）", async () => {
    let made = 0;
    const none = createSoundOutput((): AudioDevice => {
      made++;
      throw new Error("AudioContext がない");
    });
    expect(() => none.unlock()).not.toThrow();
    none.unlock();
    // 作れなかったら、押すたびに試さない
    expect(made).toBe(1);
    expect(none.state).toBe("none");

    const rejected = createSoundOutput(() => device({ fail: "reject" }));
    expect(() => rejected.unlock()).not.toThrow();
    // 拒否が「処理されない例外」にならないこと（なれば vitest が落とす）
    await new Promise((r) => setTimeout(r, 0));
    expect(rejected.state).toBe("suspended");
  });
});

describe("音の切り（H10）", () => {
  it("R-hd.A13-1 切りの間は、押されても作らない。入れて押されたら作って鳴らす", () => {
    let made = 0;
    const d = device();
    const out = createSoundOutput(
      () => {
        made++;
        return d;
      },
      { on: false },
    );
    out.unlock();
    out.setHidden(true);
    out.setHidden(false);
    expect(made).toBe(0);
    out.setOn(true);
    expect(made).toBe(0);
    out.unlock();
    expect(out.state).toBe("running");
  });

  it("R-hd.A13-1 途中で切ったら止め、隠れて戻っても、押されても鳴らさない", () => {
    const d = device();
    const out = createSoundOutput(() => d);
    out.unlock();
    out.setOn(false);
    expect(out.state).toBe("suspended");
    out.setHidden(true);
    out.setHidden(false);
    out.unlock();
    expect(out.state).toBe("suspended");
    out.setOn(true);
    expect(out.state).toBe("running");
  });
});
