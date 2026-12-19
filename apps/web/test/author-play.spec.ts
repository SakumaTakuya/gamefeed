// 試遊ページが「作者の点」を記録する（run#A.12、sc#A.12）。本文の組み立て、送信、応答の読み方、文面。
import { describe, expect, it } from "vitest";
import {
  authorPlayBody,
  authorScoreText,
  type PlayedSession,
  sendAuthorPlay,
} from "../src/draft/author-play.ts";
import { DEVICE_ID_HEADER } from "../src/run/device-id.ts";

const POST = "01M782MV00TMYMTHTGG5C6KS3T";
const HASH = "a".repeat(64);
const DEVICE = "0123456789abcdef0123456789abcdef";

const session = (over: Partial<PlayedSession> = {}): PlayedSession => ({
  gameHash: HASH,
  speed: 1,
  seed: 2891734521,
  result: { via: "guest", score: 12, frames: 300, scoreable: true },
  inputs: [[30, "tap", 0.5, 0.5]],
  ...over,
});

describe("R-run.A12-1 authorPlayBody（送る本文。sc#A.12）", () => {
  it("遊んだ結果を {game_hash, speed, seed, score, frames, inputs} にする。速度によらず送る", () => {
    expect(authorPlayBody(session())).toEqual({
      game_hash: HASH,
      speed: 1,
      seed: 2891734521,
      score: 12,
      frames: 300,
      inputs: [[30, "tap", 0.5, 0.5]],
    });
    expect(authorPlayBody(session({ speed: 1.5 }))?.speed).toBe(1.5);
  });

  it("満了と error は送らない", () => {
    expect(authorPlayBody(session({ result: { via: "timeout", scoreable: false } }))).toBeNull();
    expect(authorPlayBody(session({ result: { via: "error", scoreable: false } }))).toBeNull();
  });
});

describe("R-run.A12-1 sendAuthorPlay（PUT /api/posts/{id}/author-play）", () => {
  const body = authorPlayBody(session());
  if (!body) throw new Error("本文が作れない");

  function fake(status: number, json: unknown) {
    const calls: { url: string; init: RequestInit }[] = [];
    const fetchFn = async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return new Response(JSON.stringify(json), { status });
    };
    return { calls, fetchFn };
  }

  it("X-Device-Id と本文を付けて PUT し、応答の作者の点を返す", async () => {
    const { calls, fetchFn } = fake(200, { author_score: 12 });
    expect(await sendAuthorPlay(fetchFn, POST, DEVICE, body)).toEqual({
      kind: "recorded",
      authorScore: 12,
    });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe(`/api/posts/${POST}/author-play`);
    expect(calls[0]?.init.method).toBe("PUT");
    expect(new Headers(calls[0]?.init.headers).get(DEVICE_ID_HEADER)).toBe(DEVICE);
    expect(JSON.parse(String(calls[0]?.init.body))).toEqual(body);
  });

  it("作者の点がまだ無ければ null（0 点や、等速でない結果だけを送ったとき）", async () => {
    const { fetchFn } = fake(200, { author_score: null });
    expect(await sendAuthorPlay(fetchFn, POST, DEVICE, body)).toEqual({
      kind: "recorded",
      authorScore: null,
    });
  });

  it("409 stale は「内容が新しくなった」。ほかの失敗は理由を付けて返す", async () => {
    expect(await sendAuthorPlay(fake(409, { error: "stale" }).fetchFn, POST, DEVICE, body)).toEqual(
      {
        kind: "stale",
      },
    );
    expect(
      await sendAuthorPlay(fake(404, { error: "not_found" }).fetchFn, POST, DEVICE, body),
    ).toEqual({ kind: "failed", message: "404 not_found" });
    expect(
      await sendAuthorPlay(
        fake(422, { error: "invalid_result", reason: "frames" }).fetchFn,
        POST,
        DEVICE,
        body,
      ),
    ).toEqual({ kind: "failed", message: "422 invalid_result（frames）" });
    // 形の違う応答
    expect(await sendAuthorPlay(fake(200, { nope: 1 }).fetchFn, POST, DEVICE, body)).toEqual({
      kind: "failed",
      message: "200 応答の形が違います",
    });
  });

  it("通信できなければ failed（例外にしない）", async () => {
    const fetchFn = async () => {
      throw new Error("offline");
    };
    expect(await sendAuthorPlay(fetchFn, POST, DEVICE, body)).toEqual({
      kind: "failed",
      message: "offline",
    });
  });
});

describe("R-run.A12-1 authorScoreText（試遊ページの文面）", () => {
  it("送っている間・記録できた・記録が無い", () => {
    expect(authorScoreText({ kind: "sending" }, session())).toEqual({
      main: "作者の点を確かめています…",
      hint: null,
    });
    expect(authorScoreText({ kind: "recorded", authorScore: 12 }, session())).toEqual({
      main: "作者の点 12",
      hint: "この結果を記録しました。公開できます",
    });
    expect(
      authorScoreText(
        { kind: "recorded", authorScore: null },
        session({ result: { via: "guest", score: 0, frames: 300, scoreable: true } }),
      ),
    ).toEqual({
      main: "作者の点はまだ記録がありません",
      hint: "0 点は記録になりません。等速で 1 点以上を出すと記録され、公開できるようになります",
    });
  });

  it("記録にならなかった結果には理由を添える（等速でない、0 点）", () => {
    expect(
      authorScoreText({ kind: "recorded", authorScore: 12 }, session({ speed: 1.25 })),
    ).toEqual({ main: "作者の点 12", hint: "等速（×1）の結果だけが作者の点になります" });
    expect(
      authorScoreText({ kind: "recorded", authorScore: null }, session({ speed: 1.5 })),
    ).toEqual({
      main: "作者の点はまだ記録がありません",
      hint: "等速（×1）の結果だけが作者の点になります。等速で最後まで遊ぶと公開できるようになります",
    });
    expect(
      authorScoreText(
        { kind: "recorded", authorScore: 12 },
        session({ result: { via: "guest", score: 0, frames: 300, scoreable: true } }),
      ),
    ).toEqual({ main: "作者の点 12", hint: "0 点は記録になりません" });
  });

  it("公開後の投稿では、公開の案内を出さない（run#A.12、#276）", () => {
    const pub = { published: true };
    expect(authorScoreText({ kind: "recorded", authorScore: 12 }, session(), pub)).toEqual({
      main: "作者の点 12",
      hint: "この結果を記録しました。これから始まるエンドレスの基準になります",
    });
    expect(
      authorScoreText({ kind: "recorded", authorScore: null }, session({ speed: 1.5 }), pub),
    ).toEqual({
      main: "作者の点はまだ記録がありません",
      hint: "等速（×1）の結果だけが作者の点になります",
    });
    expect(
      authorScoreText(
        { kind: "recorded", authorScore: null },
        session({ result: { via: "guest", score: 0, frames: 300, scoreable: true } }),
        pub,
      ),
    ).toEqual({ main: "作者の点はまだ記録がありません", hint: "0 点は記録になりません" });
  });

  it("stale と失敗", () => {
    expect(authorScoreText({ kind: "stale" }, session())).toEqual({
      main: "内容が新しくなりました",
      hint: "この結果は古い内容のものなので記録していません。読み込み直してください",
    });
    expect(authorScoreText({ kind: "failed", message: "offline" }, session())).toEqual({
      main: "作者の点を記録できませんでした",
      hint: "offline",
    });
  });
});
