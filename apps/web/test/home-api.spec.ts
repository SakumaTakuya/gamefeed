// ホームの「新しいゲーム」の応答の読み方（hd#A.12）。
import { describe, expect, it } from "vitest";
import { readNewGames } from "../src/home/api.ts";

const id = (n: number) => `01M782MV00TMYMTHTGG5C6KS0${n}`;
const post = (n: number, over: Record<string, unknown> = {}) => ({
  post_id: id(n),
  title: `ゲーム${n}`,
  verb: "タップ！",
  author: { handle: "taku-sakuma" },
  thumb: true,
  ...over,
});

describe("R-hd.A12-3 readNewGames", () => {
  it("題・動詞・作者の handle・サムネの有無を読む", () => {
    expect(readNewGames(200, { posts: [post(1), post(2, { thumb: false })] })).toEqual([
      { postId: id(1), title: "ゲーム1", verb: "タップ！", handle: "taku-sakuma", thumb: true },
      { postId: id(2), title: "ゲーム2", verb: "タップ！", handle: "taku-sakuma", thumb: false },
    ]);
  });

  it("読めなかった・全体の形が違うときは空（ホームは一覧なしで出る）", () => {
    for (const [status, body] of [
      [500, { posts: [post(1)] }],
      [400, { error: "invalid_request" }],
      [200, null],
      [200, []],
      [200, { posts: "x" }],
    ] as const) {
      expect(readNewGames(status, body), JSON.stringify(body)).toEqual([]);
    }
  });

  it("形の違う 1 本は捨て、残りを出す。ID が ULID でないものはリンクにしない", () => {
    const got = readNewGames(200, {
      posts: [
        post(1, { post_id: "../x" }),
        post(2, { title: 3 }),
        post(3, { author: null }),
        null,
        post(4, { verb: undefined, thumb: "yes" }),
      ],
    });
    expect(got).toEqual([
      { postId: id(4), title: "ゲーム4", verb: "", handle: "taku-sakuma", thumb: false },
    ]);
  });

  it("多く返っても 3 本まで", () => {
    const got = readNewGames(200, { posts: [post(1), post(2), post(3), post(4)] });
    expect(got.map((g) => g.postId)).toEqual([id(1), id(2), id(3)]);
  });
});
