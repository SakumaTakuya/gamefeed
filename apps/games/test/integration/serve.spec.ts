// R-se.A5-1 / R-se.A5-2: 配信可否と下書きの試遊トークン（se#A.5）。
import { createHmac } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  HASH_A,
  type Harness,
  HTML_A,
  nowSec,
  POST_A,
  POST_B,
  playToken,
  SECRET,
  SERVED_A,
  startWorker,
} from "./helpers.ts";

const OK = "01M782MV00TMYMTHTGG5C6KS40";
const NO = "01M782MV00TMYMTHTGG5C6KS41";
const DRAFT = "01M782MV00TMYMTHTGG5C6KS42";
const UNKNOWN = "01M782MV00TMYMTHTGG5C6KS43";
const BROKEN = "01M782MV00TMYMTHTGG5C6KS44";
const MISSING = "01M782MV00TMYMTHTGG5C6KS45";
const ODD = "01M782MV00TMYMTHTGG5C6KS46";

let w: Harness;
let notFoundBody: string;
beforeAll(async () => {
  w = await startWorker();
  await w.putGame(HASH_A, HTML_A);
  await w.putServe(OK, { hash: HASH_A, status: "ok" });
  await w.putServe(NO, { hash: HASH_A, status: "no" });
  await w.putServe(DRAFT, { hash: HASH_A, status: "draft" });
  await w.putServe(BROKEN, "{not json");
  await w.putServe(MISSING, { hash: "b".repeat(64), status: "ok" });
  await w.putServe(ODD, { hash: "../secrets", status: "ok" });
  notFoundBody = await (await w.get(`/p/${UNKNOWN}/`)).text();
});
afterAll(() => w.dispose());

async function expectNotFound(path: string): Promise<void> {
  const res = await w.get(path);
  expect(res.status, path).toBe(404);
  expect(await res.text(), path).toBe(notFoundBody);
  expect(res.headers.get("cache-control"), path).toBe("no-store");
  expect(res.headers.get("content-type"), path).toBe("text/plain; charset=utf-8");
}

describe("配信可否（se#A.5）", () => {
  it("R-se.A5-1: ok は配信し、Cache-Control は public, max-age=60", async () => {
    const res = await w.get(`/p/${OK}/`);
    expect(res.status).toBe(200);
    expect(await res.text()).toBe(SERVED_A);
    expect(res.headers.get("cache-control")).toBe("public, max-age=60");
  });

  it("R-se.A5-1: no / 未知 / トークンなしの draft は同じ文言の 404", async () => {
    for (const id of [NO, UNKNOWN, DRAFT]) await expectNotFound(`/p/${id}/`);
  });

  it("KV の値が壊れている・hash が形式外・R2 に本体がない場合も同じ 404", async () => {
    for (const id of [BROKEN, ODD, MISSING]) await expectNotFound(`/p/${id}/`);
  });
});

describe("下書きの試遊トークン（se#A.5）", () => {
  it("R-se.A5-2: 正しいトークンなら draft を配信し、Cache-Control は no-store", async () => {
    const res = await w.get(`/p/${DRAFT}/?t=${playToken(DRAFT, nowSec() + 600)}`);
    expect(res.status).toBe(200);
    expect(await res.text()).toBe(SERVED_A);
    expect(res.headers.get("cache-control")).toBe("no-store");
  });

  it("API が発行する形の固定値を受理する（apps/api/test/integration/play-token.spec.ts と同じ値）", async () => {
    // post_id 01M782MV00TMYMTHTGG5C6KS3T、exp 4102444800（2100-01-01）、game_hash は "a" × 64、秘密は SECRET
    const fixed =
      "MDFNNzgyTVYwMFRNWU1USFRHRzVDNktTM1QuNDEwMjQ0NDgwMC5hYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFh.LdbUUeLY5qkmz4_l04JqM8QFA1d36Haeg9SQ_s-n-Ps";
    await w.putServe(POST_A, { hash: HASH_A, status: "draft" });
    expect((await w.get(`/p/${POST_A}/?t=${fixed}`)).status).toBe(200);
  });

  it("R-se.A5-2: 期限内なら同じトークンを何度でも使える", async () => {
    const t = playToken(DRAFT, nowSec() + 600);
    for (let i = 0; i < 3; i++) expect((await w.get(`/p/${DRAFT}/?t=${t}`)).status).toBe(200);
  });

  it("R-se.A5-2: 期限切れは 404", async () => {
    await expectNotFound(`/p/${DRAFT}/?t=${playToken(DRAFT, nowSec() - 1)}`);
  });

  it("R-se.A5-2: トークンが名指しした内容が KV の内容と違えば 404（#254）", async () => {
    const HASH_OLD = "c".repeat(64);
    const REPLACED = "01M782MV00TMYMTHTGG5C6KS47";
    await w.putGame(HASH_OLD, HTML_A);
    // 置き換えの直後: DB（トークン）は新しい内容、KV はまだ古い内容 → 新しいトークンでは配信しない
    await w.putServe(REPLACED, { hash: HASH_OLD, status: "draft" });
    const fresh = playToken(REPLACED, nowSec() + 600, SECRET, HASH_A);
    const stale = playToken(REPLACED, nowSec() + 600, SECRET, HASH_OLD);
    await expectNotFound(`/p/${REPLACED}/?t=${fresh}`);
    expect((await w.get(`/p/${REPLACED}/?t=${stale}`)).status).toBe(200);
    // KV に新しい内容が届いた後: 新しいトークンで配信し、古いトークンでは配信しない
    await w.putServe(REPLACED, { hash: HASH_A, status: "draft" });
    expect((await w.get(`/p/${REPLACED}/?t=${fresh}`)).status).toBe(200);
    await expectNotFound(`/p/${REPLACED}/?t=${stale}`);
  });

  it("R-se.A5-2: 内容を名指ししないトークン（#254 より前の形）は 404", async () => {
    const payload = `${DRAFT}.${nowSec() + 600}`;
    const old = `${Buffer.from(payload).toString("base64url")}.${createHmac("sha256", SECRET).update(payload).digest("base64url")}`;
    await expectNotFound(`/p/${DRAFT}/?t=${old}`);
  });

  it("R-se.A5-2: 別の post_id 向けのトークンは 404", async () => {
    await expectNotFound(`/p/${DRAFT}/?t=${playToken(POST_B, nowSec() + 600)}`);
  });

  it("R-se.A5-2: 署名を 1 バイト変える・別の秘密で署名する・形が違うトークンは 404", async () => {
    const good = playToken(DRAFT, nowSec() + 600);
    const [payload = "", sig = ""] = good.split(".");
    const flipped = `${payload}.${sig[0] === "A" ? "B" : "A"}${sig.slice(1)}`;
    const bad = [
      flipped,
      playToken(DRAFT, nowSec() + 600, "other-secret"),
      payload,
      `${payload}.`,
      `.${sig}`,
      `${good}.x`,
      "",
      "%%%",
      // exp を伸ばして元の署名を付ける（ペイロードの改ざん）
      `${Buffer.from(`${DRAFT}.${nowSec() + 99999}.${HASH_A}`).toString("base64url")}.${sig}`,
      // exp が数字でない
      playToken(DRAFT, Number.NaN),
    ];
    for (const t of bad) await expectNotFound(`/p/${DRAFT}/?t=${encodeURIComponent(t)}`);
  });

  it("R-se.A5-2: 公開後の投稿は ?t= を無視して配信する（壊れたトークンでも）", async () => {
    for (const t of ["garbage", playToken(POST_A, nowSec() - 1)]) {
      const res = await w.get(`/p/${OK}/?t=${t}`);
      expect(res.status).toBe(200);
      expect(res.headers.get("cache-control")).toBe("public, max-age=60");
    }
  });

  it("no の投稿は有効な形のトークンがあっても 404", async () => {
    await expectNotFound(`/p/${NO}/?t=${playToken(NO, nowSec() + 600)}`);
  });
});
