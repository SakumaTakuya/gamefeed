/**
 * 共有リンクのプレビュー（`/r/<run_id>`、`/g/<post_id>`、`/t/<theme>/<date>` が返す HTML の `<head>`）の integration テスト。
 * run#A.14、R-run.A14-8、R-run.A14-14。Postgres は本物。ランは API で本当に作って閉じる。
 */
import { sql } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { DEFAULT_PREVIEW } from "../../src/link-preview.ts";
import { BASE, DIST, guest, SPA_INDEX, useRunHarness } from "../helpers/run-harness.ts";

const url = process.env.DATABASE_URL;
if (!url)
  console.warn("DATABASE_URL が未設定なので link-preview の integration テストを skip します");
const dbSuite = url ? describe : describe.skip;

const ULID_NONE = "01JZZZZZZZZZZZZZZZZZZZZZZZ";
const content = (html: string, key: string): string | null =>
  new RegExp(`<meta (?:property|name)="${key}" content="([^"]*)">`).exec(html)?.[1] ?? null;

dbSuite("共有リンクのプレビュー（run#A.14、R-run.A14-8）", () => {
  const h = useRunHarness(url as string);
  const get = async (path: string) => {
    const res = await h.app.request(`${BASE}${path}`);
    return { res, html: await res.text() };
  };
  const expectDefault = (html: string) => {
    expect(content(html, "og:title")).toBe(DEFAULT_PREVIEW.title);
    expect(content(html, "og:description")).toBe(DEFAULT_PREVIEW.description);
    expect(content(html, "og:image")).toBe(`${BASE}/og.png`);
  };

  describe("/r/<run_id>", () => {
    it("閉じたラン: 題に本数と総合偏差値、絵は固定の 1 枚。SPA の HTML のまま返す", async () => {
      await h.seedCalibrated(4);
      const run = await h.createRun();
      await h.settle(run.run_id, 0, guest({ score: DIST[2] }));
      await h.settle(run.run_id, 1, guest({ score: DIST[3] }));
      const report = await h.finish(run.run_id);
      expect(report.avg_deviation).not.toBeNull();

      const { res, html } = await get(`/r/${run.run_id}`);
      expect(res.status).toBe(200);
      expect(res.headers.get("content-type")).toMatch(/^text\/html/);
      expect(res.headers.get("x-content-type-options")).toBe("nosniff");
      expect(content(html, "og:title")).toBe(
        `エンドレス 2 本（総合 偏差値 ${(report.avg_deviation as number).toFixed(1)}）`,
      );
      expect(content(html, "og:description")).toBe("同じ山札で挑戦する");
      expect(content(html, "og:image")).toBe(`${BASE}/og.png`);
      expect(content(html, "twitter:card")).toBe("summary_large_image");
      expect(content(html, "og:url")).toBe(`${BASE}/r/${run.run_id}`);
      // ひな形のほかの部分はそのまま
      expect(html).toContain('<div id="root"></div>');
      expect(html).toContain("/assets/index-test.js");
    });

    it("総合偏差値が出ないラン: 括弧ごと出さない", async () => {
      await h.seedPost({ calibration: "uncalibrated" });
      const run = await h.createRun();
      await h.settle(run.run_id, 0, guest({ score: 10 }));
      const report = await h.finish(run.run_id);
      expect(report.avg_deviation).toBeNull();

      const { html } = await get(`/r/${run.run_id}`);
      expect(content(html, "og:title")).toBe("エンドレス 1 本");
    });

    it("閉じていないラン・無いラン・形の違う ID: `/` と同じ値で、200 で開く", async () => {
      await h.seedCalibrated(4);
      const run = await h.createRun();
      for (const path of [`/r/${run.run_id}`, `/r/${ULID_NONE}`, "/r/not-a-ulid", "/r/"]) {
        const { res, html } = await get(path);
        expect(res.status, path).toBe(200);
        expectDefault(html);
      }
    });

    it("通信エラーで終わったラン（成績表を出さない）: `/` と同じ値", async () => {
      await h.seedCalibrated(4);
      const run = await h.createRun();
      await h.settle(run.run_id, 0, guest({ score: DIST[2] }));
      await h.finish(run.run_id);
      // 凍結の後は変えられない（I13）ので、トリガーを切って「通信エラーで終わった」形にする
      await h.db.execute(sql`alter table runs disable trigger user`);
      await h.db.execute(sql`update runs set ended = 'error' where id = ${run.run_id}`);
      await h.db.execute(sql`alter table runs enable trigger user`);
      const { html } = await get(`/r/${run.run_id}`);
      expectDefault(html);
    });
  });

  describe("/g/<post_id>", () => {
    const POST = "01JAAAAAAAAAAAAAAAAAAAAAAA";

    it("公開の投稿: 題はゲームの題、説明は作者、絵は静止サムネ（小さいカード）", async () => {
      await h.seedPost({ id: POST });
      const { res, html } = await get(`/g/${POST}`);
      expect(res.status).toBe(200);
      expect(content(html, "og:title")).toBe(POST);
      expect(content(html, "og:description")).toBe("つくった人: author");
      expect(content(html, "og:image")).toBe(`${BASE}/api/posts/${POST}/thumb`);
      expect(content(html, "twitter:card")).toBe("summary");
    });

    it("静止サムネがまだ無い投稿: 絵は固定の 1 枚", async () => {
      await h.seedPost({ id: POST });
      await h.db.execute(sql`update posts set thumb_key = null where id = ${POST}`);
      const { html } = await get(`/g/${POST}`);
      expect(content(html, "og:title")).toBe(POST);
      expect(content(html, "og:image")).toBe(`${BASE}/og.png`);
      expect(content(html, "twitter:card")).toBe("summary_large_image");
    });

    it("静止サムネの置き場（R2）が無い環境: キーが入っていても固定の 1 枚（届かない URL を絵にしない）", async () => {
      await h.seedPost({ id: POST });
      const res = await h.bareApp().request(`${BASE}/g/${POST}`);
      const html = await res.text();
      expect(content(html, "og:title")).toBe(POST);
      expect(content(html, "og:image")).toBe(`${BASE}/og.png`);
      expect(content(html, "twitter:card")).toBe("summary_large_image");
    });

    it('題に " と < を含む投稿: 文字として出て、タグは増えない', async () => {
      // 題は公開後に変えられない（I10）ので、この題で置く
      await h.seedPost({ id: POST, title: '"><script>alert(1)</script>' });
      const { html } = await get(`/g/${POST}`);
      expect(html).not.toContain("<script>alert(1)</script>");
      expect(content(html, "og:title")).toBe("&quot;&gt;&lt;script&gt;alert(1)&lt;/script&gt;");
    });

    it("見えない投稿（非公開）・無い投稿: 理由を区別せず `/` と同じ値で、200 で開く", async () => {
      await h.seedPost({ id: POST });
      await h.db.execute(sql`update posts set base_status = 'unpublished' where id = ${POST}`);
      for (const path of [`/g/${POST}`, `/g/${ULID_NONE}`, "/g/x"]) {
        const { res, html } = await get(path);
        expect(res.status, path).toBe(200);
        expectDefault(html);
      }
    });
  });

  describe("/t/<theme>/<date>", () => {
    const seedTheme = async (status = "open", title = "はやく押せ") => {
      await h.seedCalibrated(3);
      await h.db.execute(
        sql`insert into themes (id, slug, title, status) values ('t-1', 'reflex', ${title}, ${status})`,
      );
      await h.db.execute(
        sql`insert into theme_posts (theme_id, position, post_id) values ('t-1', 0, 'c0'), ('t-1', 1, 'c1'), ('t-1', 2, 'c2')`,
      );
    };

    it("R-run.A14-14 題はリンクの日付とお題の題、説明は今出せる本数、絵は固定の 1 枚", async () => {
      await seedTheme();
      const { res, html } = await get("/t/reflex/2026-12-07");
      expect(res.status).toBe(200);
      expect(content(html, "og:title")).toBe("12月7日の特番「はやく押せ」");
      expect(content(html, "og:description")).toBe("同じ 3 本で挑戦する");
      expect(content(html, "og:image")).toBe(`${BASE}/og.png`);
      expect(content(html, "twitter:card")).toBe("summary_large_image");
      expect(content(html, "og:url")).toBe(`${BASE}/t/reflex/2026-12-07`);
      expect(html).toContain('<div id="root"></div>');

      await h.db.execute(sql`update posts set indiv_restricted = true where id = 'c1'`);
      const less = await get("/t/reflex/2026-12-07");
      expect(content(less.html, "og:description")).toBe("同じ 2 本で挑戦する");
    });

    it("R-run.A14-14 無いお題・形の違うリンクは `/` と同じ値で、200 で開く", async () => {
      await seedTheme();
      for (const path of [
        "/t/nope/2026-12-07",
        "/t/reflex/today",
        "/t/reflex/2026-02-30",
        "/t/reflex",
        "/t/",
        "/t/reflex/2026-12-07/x",
        "/t/%E3%81%82/2026-12-07",
      ]) {
        const { res, html } = await get(path);
        expect(res.status, path).toBe(200);
        expectDefault(html);
      }
    });

    it("R-run.A14-14 閉じたお題・準備中のお題・出せる投稿が 0 本のお題は `/` と同じ値", async () => {
      await seedTheme("draft");
      expectDefault((await get("/t/reflex/2026-12-07")).html);
      await h.db.execute(sql`update themes set status = 'closed'`);
      expectDefault((await get("/t/reflex/2026-12-07")).html);
      await h.db.execute(sql`update themes set status = 'open'`);
      await h.db.execute(sql`update posts set indiv_restricted = true`);
      expectDefault((await get("/t/reflex/2026-12-07")).html);
    });

    it("R-run.A14-14 お題の題も HTML として解釈されない", async () => {
      await seedTheme("open", '"><script>alert(1)</script>');
      const { html } = await get("/t/reflex/2026-12-07");
      expect(html).not.toContain("<script>alert(1)</script>");
      expect(content(html, "og:title")).toContain("&lt;script&gt;");
    });
  });

  it("API のほかの経路には掛からない（/api/health は JSON のまま）", async () => {
    const res = await h.app.request(`${BASE}/api/health`);
    expect(res.headers.get("content-type")).toMatch(/json/);
  });
});
