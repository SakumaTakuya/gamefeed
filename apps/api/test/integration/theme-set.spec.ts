/**
 * デイリーのお題を入れる運用の道具（#383）のテスト。R-dm.A3-2。Postgres は本物。
 * run#B.3 の後ろ（#223）、dm#A.3（themes / theme_posts）。
 */
import { asc, eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import * as s from "../../src/db/schema.ts";
import {
  parseThemeSet,
  setTheme,
  type ThemeSetInput,
  themeCandidates,
} from "../../src/theme-set.ts";
import { type Plan, useRunHarness } from "../helpers/run-harness.ts";

const url = process.env.DATABASE_URL;
if (!url) console.warn("DATABASE_URL が未設定なので theme-set の integration テストを skip します");
const dbSuite = url ? describe : describe.skip;

/** 本番と同じ ULID の形の ID を n 個。from で別の組にする */
const ids = (n: number, from = 0): string[] =>
  Array.from(
    { length: n },
    (_, i) => `01M782MV00TMYMTHTGG5C6K${String(from + i).padStart(3, "0")}`,
  );
const TEN = ids(10);

describe("theme-set の入力を読む（R-dm.A3-2）", () => {
  const raw = (over: Partial<Parameters<typeof parseThemeSet>[0]> = {}) =>
    parseThemeSet({
      slug: "reflex",
      status: "open",
      title: "反射神経",
      postIds: TEN.join(","),
      ...over,
    });

  it("カンマ区切りの 10 個を順に読む。空白・改行・読点が混ざってもよい", () => {
    const input = { slug: "reflex", status: "open", title: "反射神経", postIds: TEN };
    expect(raw()).toEqual({ ok: true, input });
    expect(raw({ postIds: `\n ${TEN.join(" ,\n")}、 ` })).toEqual({ ok: true, input });
  });

  it("title と post_ids の空は「今のまま」", () => {
    expect(raw({ title: " ", postIds: "" })).toEqual({
      ok: true,
      input: { slug: "reflex", status: "open", title: null, postIds: null },
    });
  });

  it("slug は英小文字・数字・ハイフンで 64 文字まで", () => {
    for (const slug of ["a", "2026-winter", "a".repeat(64)]) {
      expect(raw({ slug }).ok, slug).toBe(true);
    }
    for (const slug of ["", "Reflex", "反射", "a/b", "-a", "a-", "a--b", "a b", "a".repeat(65)]) {
      expect(raw({ slug }), slug).toEqual({ ok: false, error: "bad_slug" });
    }
  });

  it("知らない status、41 文字の題、改行の入った題は受けない", () => {
    expect(raw({ status: "public" })).toEqual({ ok: false, error: "bad_status" });
    expect(raw({ title: "あ".repeat(40) }).ok).toBe(true);
    expect(raw({ title: "あ".repeat(41) })).toEqual({ ok: false, error: "bad_title" });
    expect(raw({ title: "あ\nい" })).toEqual({ ok: false, error: "bad_title" });
  });

  it("9 個・11 個・重複・形の違う ID は受けず、どれが悪いかを返す", () => {
    const bad = { ok: false, error: "bad_post_ids", malformed: [], repeated: [] };
    expect(raw({ postIds: TEN.slice(1).join(",") })).toEqual({ ...bad, count: 9 });
    expect(raw({ postIds: ids(11).join(",") })).toEqual({ ...bad, count: 11 });
    const twice = [...TEN.slice(0, 9), TEN[0]];
    expect(raw({ postIds: twice.join(",") })).toEqual({ ...bad, count: 10, repeated: [TEN[0]] });
    const typo = [...TEN.slice(0, 9), "abc"];
    expect(raw({ postIds: typo.join(",") })).toEqual({ ...bad, count: 10, malformed: ["abc"] });
  });
});

dbSuite("setTheme（R-dm.A3-2）", () => {
  const h = useRunHarness(url as string);
  const set = (over: Partial<ThemeSetInput> = {}) =>
    setTheme(
      { db: h.db, now: () => new Date(h.nowMs) },
      { slug: "reflex", status: "open", title: "反射神経", postIds: TEN, ...over },
    );
  const seedAll = async (list: string[]) => {
    for (const id of list) await h.seedPost({ id });
  };
  const themeRows = () => h.db.select().from(s.themes);
  const postRows = async () =>
    (await h.db.select().from(s.themePosts).orderBy(asc(s.themePosts.position))).map(
      (r) => r.postId,
    );
  const restrict = (id: string) =>
    h.db.update(s.posts).set({ indivRestricted: true }).where(eq(s.posts.id, id));

  it("新しいお題を作ると、そのままの順でデイリーが遊べ、今日のお題になる", async () => {
    await seedAll(TEN);
    const order = [...TEN].reverse();
    const r = await set({ postIds: order });
    expect(r).toMatchObject({ ok: true, created: true, title: "反射神経" });
    expect(r.ok && r.posts.map((p) => p.postId)).toEqual(order);
    const today = await h.app.request("/api/themes/today");
    expect(await today.json()).toMatchObject({
      theme: { slug: "reflex", title: "反射神経", games: 10 },
    });
    const res = await h.postRun({}, { mode: "daily", theme: "reflex" });
    expect(((await res.json()) as Plan).deck.map((d) => d.post_id)).toEqual(order);
  });

  it("同じ slug は置き換える。id と created_at は変わらず、入れ替えた投稿だけが残る", async () => {
    const next = ids(10, 5);
    await seedAll(ids(15));
    await set();
    const [before] = await themeRows();
    h.nowMs += 86_400_000;
    expect(await set({ title: "新しい題", postIds: next, status: "draft" })).toMatchObject({
      ok: true,
      created: false,
    });
    expect(await themeRows()).toEqual([{ ...before, title: "新しい題", status: "draft" }]);
    expect(await postRows()).toEqual(next);
  });

  it("並べ替えだけの置き換えも通る（同じ 10 本）", async () => {
    await seedAll(TEN);
    await set();
    const order = [...TEN.slice(5), ...TEN.slice(0, 5)];
    expect((await set({ postIds: order })).ok).toBe(true);
    expect(await postRows()).toEqual(order);
  });

  it("題と 10 本を省くと今のまま、status だけ変わる", async () => {
    await seedAll(TEN);
    await set({ status: "draft" });
    expect(await set({ title: null, postIds: null })).toMatchObject({
      ok: true,
      title: "反射神経",
    });
    expect(await themeRows()).toMatchObject([{ title: "反射神経", status: "open" }]);
    expect(await postRows()).toEqual(TEN);
  });

  it("新しいお題で題か 10 本が無ければ、何も書かない", async () => {
    await seedAll(TEN);
    expect(await set({ title: null })).toEqual({ ok: false, error: "title_required" });
    expect(await set({ postIds: null })).toEqual({ ok: false, error: "posts_required" });
    expect(await themeRows()).toEqual([]);
  });

  it("無い投稿・ランに出せない投稿があれば、どれかを返して何も書かない", async () => {
    await seedAll(TEN.slice(0, 9));
    expect(await set()).toEqual({ ok: false, error: "posts_not_found", postIds: [TEN[9]] });
    await seedAll(TEN.slice(9));
    await set();
    const [bad] = TEN;
    await restrict(bad as string);
    expect(await set({ title: "変わらない" })).toMatchObject({
      ok: false,
      error: "not_playable",
      posts: [{ postId: bad, status: "restricted", eligibility: "none" }],
    });
    expect(await themeRows()).toMatchObject([{ title: "反射神経", status: "open" }]);
  });

  it("出せなくなった投稿があっても、閉じることはできる。もう一度開くときは断る", async () => {
    await seedAll(TEN);
    await set();
    await restrict(TEN[3] as string);
    const only = { title: null, postIds: null };
    expect((await set({ ...only, status: "closed" })).ok).toBe(true);
    expect(await themeRows()).toMatchObject([{ status: "closed" }]);
    expect(await set({ ...only, status: "open" })).toMatchObject({ error: "not_playable" });
    expect(await themeRows()).toMatchObject([{ status: "closed" }]);
  });

  it("未校正の投稿は新作扱いで入れられる。候補には出せる投稿だけが出る", async () => {
    await seedAll(TEN.slice(0, 9));
    await h.seedPost({ id: TEN[9] as string, calibration: "uncalibrated" });
    const r = await set();
    expect(r.ok && r.posts.filter((p) => p.eligibility === "new").map((p) => p.postId)).toEqual([
      TEN[9],
    ]);
    await restrict(TEN[0] as string);
    const found = await themeCandidates(h.db);
    expect(found.map((c) => c.postId).sort()).toEqual(TEN.slice(1));
  });
});
