// ゲームページが遊んだ結果を送る（run#A.14「ゲームページの結果」、sc#A.13）。R-run.A14-11。
import type { SessionResult } from "@gamefeed/domain";
import type { InputLogEntry } from "@gamefeed/sdk";
import { describe, expect, it, vi } from "vitest";
import { gameShareText, sendSinglePlay, singlePlayBody } from "../src/game/single-play.ts";
import { DEVICE_ID_HEADER } from "../src/run/device-id.ts";

const POST = "01M782MV00TMYMTHTGG5C6KS3T";
const DEVICE = "0123456789abcdef0123456789abcdef";
const inputs: InputLogEntry[] = [
  [30, "tap", 0.5, 0.5],
  [120, "tap", 0.25, 0.75],
];
const guest: SessionResult = { via: "guest", score: 7, frames: 180, scoreable: true };

describe("R-run.A14-11 送る本文（sc#A.13）", () => {
  it("遊んだ結果は seed・点数・フレーム数・入力ログを送る", () => {
    expect(singlePlayBody({ seed: 2891734521, result: guest, inputs })).toEqual({
      seed: 2891734521,
      score: 7,
      frames: 180,
      inputs,
    });
  });

  it("満了と error は送らない", () => {
    for (const via of ["timeout", "error"] as const) {
      expect(singlePlayBody({ seed: 1, result: { via, scoreable: true }, inputs })).toBeNull();
    }
  });
});

describe("R-run.A14-11 送信", () => {
  const body = { seed: 1, score: 7, frames: 180, inputs };

  it("POST /api/posts/{id}/plays に、端末の主体を付けて JSON で送る", async () => {
    const fetchFn = vi.fn(async () => Response.json({ counted: true }));
    expect(await sendSinglePlay(fetchFn, POST, DEVICE, body)).toBe("counted");
    expect(fetchFn).toHaveBeenCalledTimes(1);
    const [url, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(`/api/posts/${POST}/plays`);
    expect(init.method).toBe("POST");
    expect(init.headers).toMatchObject({
      "content-type": "application/json",
      [DEVICE_ID_HEADER]: DEVICE,
    });
    expect(JSON.parse(init.body as string)).toEqual(body);
    // ページを離れても送り切る（結果の幕から「ほかのゲームを続けて遊ぶ」へ行く人がいる）
    expect(init.keepalive).toBe(true);
  });

  it("分布に入らなかった結果（4 件目以降など）は uncounted", async () => {
    const fetchFn = vi.fn(async () => Response.json({ counted: false }));
    expect(await sendSinglePlay(fetchFn, POST, DEVICE, body)).toBe("uncounted");
  });

  it("届かない・断られた・例外・形の違う応答のどれでも failed を返すだけ（結果の幕は止めない）", async () => {
    for (const fetchFn of [
      vi.fn(async () => Response.json({ error: "not_found" }, { status: 404 })),
      vi.fn(async () => Response.json({ error: "invalid_result" }, { status: 422 })),
      vi.fn(async () => new Response("oops", { status: 500 })),
      vi.fn(async () => new Response("<html>", { status: 200 })),
      vi.fn(async () => Response.json({ counted: "yes" })),
      vi.fn(async () => {
        throw new TypeError("network");
      }),
    ]) {
      expect(await sendSinglePlay(fetchFn, POST, DEVICE, body)).toBe("failed");
    }
  });
});

describe("R-run.A14-11 共有の文面（run#A.14）", () => {
  it("「<題> で n 点。→」。リンクは後ろに付く", () => {
    expect(gameShareText("まるタップ", 7)).toBe("まるタップ で 7 点。→");
    expect(gameShareText("まるタップ", 0)).toBe("まるタップ で 0 点。→");
  });
});
