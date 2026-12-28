import { describe, expect, it } from "vitest";
import { routeOf } from "../src/route.ts";

describe("routeOf", () => {
  it("/draft/<post_id> は試遊ページ（mc#A.9）。末尾スラッシュも受ける", () => {
    const id = "01M782MV00TMYMTHTGG5C6KS3T";
    expect(routeOf(`/draft/${id}`)).toEqual({ page: "draft", postId: id });
    expect(routeOf(`/draft/${id}/`)).toEqual({ page: "draft", postId: id });
  });

  it("R-hd.A12-1 / はホーム、/endless はエンドレスの表紙、/r/<run_id> はその山札で新しいランを作る（run#A.14、#301）", () => {
    const id = "01M782MV00TMYMTHTGG5C6KS3T";
    expect(routeOf("/")).toEqual({ page: "home" });
    expect(routeOf("/endless")).toEqual({ page: "run", fromRun: null });
    expect(routeOf("/endless/")).toEqual({ page: "run", fromRun: null });
    expect(routeOf("/endless/x")).toEqual({ page: "home" });
    expect(routeOf(`/r/${id}`)).toEqual({ page: "run", fromRun: id });
    expect(routeOf(`/r/${id}/`)).toEqual({ page: "run", fromRun: id });
  });

  it("R-run.A14-13 /t/<theme>/<date> は特番の表紙（run#A.14）。日付や slug の形が違えばホーム", () => {
    const link = { theme: "reflex", date: "2026-12-27" };
    expect(routeOf("/t/reflex/2026-12-27")).toEqual({ page: "daily", link });
    expect(routeOf("/t/reflex/2026-12-27/")).toEqual({ page: "daily", link });
    for (const p of [
      "/t",
      "/t/reflex",
      "/t/reflex/today",
      "/t/reflex/2026-02-30",
      "/t/A/2026-12-27",
    ]) {
      expect(routeOf(p), p).toEqual({ page: "home" });
    }
  });

  it("R-run.A14-1 /g/<post_id> はゲームページ（run#A.14、mc#A.9）。末尾スラッシュも受ける", () => {
    const id = "01M782MV00TMYMTHTGG5C6KS3T";
    expect(routeOf(`/g/${id}`)).toEqual({ page: "game", postId: id });
    expect(routeOf(`/g/${id}/`)).toEqual({ page: "game", postId: id });
  });

  it("R-mo.A7-3 /mod/restore/<post_id> は運営の復帰ページ（mo#A.7）。末尾スラッシュも受ける。形式外の ID はホーム", () => {
    const id = "01M782MV00TMYMTHTGG5C6KS3T";
    expect(routeOf(`/mod/restore/${id}`)).toEqual({ page: "restore", postId: id });
    expect(routeOf(`/mod/restore/${id}/`)).toEqual({ page: "restore", postId: id });
    for (const p of ["/mod", "/mod/restore", "/mod/restore/", "/mod/restore/abc", `/mod/${id}`]) {
      expect(routeOf(p)).toEqual({ page: "home" });
    }
  });

  it("形式外の ID や他のパスはホーム", () => {
    for (const p of [
      "/r",
      "/r/",
      "/r/abc",
      "/r/01M782MV00TMYMTHTGG5C6KS3T/x",
      "/x",
      "/draft",
      "/draft/",
      "/draft/abc",
      "/draft/01m782mv00tmymthtgg5c6ks3t",
      "/draft/01M782MV00TMYMTHTGG5C6KS3T/x",
      "/p/x",
      "/g",
      "/g/",
      "/g/abc",
      "/g/01m782mv00tmymthtgg5c6ks3t",
      "/g/01M782MV00TMYMTHTGG5C6KS3T/x",
    ]) {
      expect(routeOf(p), p).toEqual({ page: "home" });
    }
  });
});
