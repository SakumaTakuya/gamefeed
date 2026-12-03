// 試遊ページが `play-token` の応答を読む（se#A.5、run#A.12、#276）。
import { describe, expect, it } from "vitest";
import { trialAccess } from "../src/draft/access.ts";

const GAMES = "https://games.example.test";
const POST = "01M782MV00TMYMTHTGG5C6KS3T";
const HASH = "a".repeat(64);

describe("R-run.A12-3 trialAccess（play-token の応答 → iframe の URL）", () => {
  it("draft: トークン付きの URL。公開後ではない", () => {
    expect(
      trialAccess(GAMES, POST, { status: "draft", token: "tok.sig", exp: 1, game_hash: HASH }),
    ).toEqual({ src: `${GAMES}/p/${POST}/?t=tok.sig`, gameHash: HASH, published: false });
  });

  it("limited / public: トークンなしの URL。公開後", () => {
    for (const status of ["limited", "public"] as const) {
      expect(
        trialAccess(GAMES, POST, { status, token: null, exp: null, game_hash: HASH }),
      ).toEqual({ src: `${GAMES}/p/${POST}/`, gameHash: HASH, published: true });
    }
  });

  it("status の無い応答（切り替えの間に、古い API が返す形）は draft として読む", () => {
    expect(trialAccess(GAMES, POST, { token: "tok.sig", exp: 1, game_hash: HASH })).toEqual({
      src: `${GAMES}/p/${POST}/?t=tok.sig`,
      gameHash: HASH,
      published: false,
    });
  });

  it("draft なのにトークンが無い・知らない status・game_hash が無い応答は null", () => {
    expect(
      trialAccess(GAMES, POST, { status: "draft", token: null, exp: null, game_hash: HASH }),
    ).toBeNull();
    expect(
      trialAccess(GAMES, POST, { status: "removed", token: null, exp: null, game_hash: HASH }),
    ).toBeNull();
    expect(trialAccess(GAMES, POST, { status: "public", token: null, exp: null })).toBeNull();
    expect(trialAccess(GAMES, POST, null)).toBeNull();
  });
});
