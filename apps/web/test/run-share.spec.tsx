// 成績表の共有（run#A.11「共有のボタン」、hd#A.8）。R-run.A11-1。
// 文面と X の URL の組み立て、共有シートの有無での動き、ボタンの並び。
// X のアプリが開くか・共有シートからどこへ渡るかは実機（manual）。
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { ShareButtons } from "../src/run/ShareButtons.tsx";
import { runShareText, type ShareTarget, share, xIntentUrl } from "../src/run/share.ts";

const LINK = "https://app.example.test/r/01JABCDEFGHJKMNPQRSTVWXYZ0";

describe("R-run.A11-1 文面（run#A.11）", () => {
  it("本数と総合偏差値を入れる。偏差値は成績表と同じ小数 1 桁", () => {
    expect(runShareText({ reached: 23, avg_deviation: 52 })).toBe(
      "エンドレス ドリル 23 本（総合 偏差値 52.0）。同じ山札で挑戦 →",
    );
    expect(runShareText({ reached: 7, avg_deviation: 48.26 })).toBe(
      "エンドレス ドリル 7 本（総合 偏差値 48.3）。同じ山札で挑戦 →",
    );
  });

  it("総合偏差値が出ないランは括弧ごと出さない", () => {
    expect(runShareText({ reached: 3, avg_deviation: null })).toBe(
      "エンドレス ドリル 3 本。同じ山札で挑戦 →",
    );
  });
});

describe("R-run.A11-1 X のマーク（X の投稿画面を、文面とリンクを入れて開く）", () => {
  it("x.com/intent/tweet に text と url を別々に、エンコードして渡す", () => {
    const text = runShareText({ reached: 23, avg_deviation: 52 });
    const url = new URL(xIntentUrl({ text, url: LINK }));
    expect(`${url.origin}${url.pathname}`).toBe("https://x.com/intent/tweet");
    expect(url.searchParams.get("text")).toBe(text);
    expect(url.searchParams.get("url")).toBe(LINK);
    expect([...url.searchParams.keys()]).toEqual(["text", "url"]);
  });

  it("文面の & や # や改行で、クエリが壊れない", () => {
    const url = new URL(xIntentUrl({ text: "a&b=c #x\n100%", url: `${LINK}?a=1&b=2` }));
    expect(url.searchParams.get("text")).toBe("a&b=c #x\n100%");
    expect(url.searchParams.get("url")).toBe(`${LINK}?a=1&b=2`);
  });
});

describe("R-run.A11-1 「共有する」（共有シートの有無で動きが替わる）", () => {
  const target: ShareTarget = { text: "文面 →", url: LINK };

  it("共有シートがある端末: 文面とリンクを渡す。コピーはしない", async () => {
    const shareFn = vi.fn(async () => undefined);
    const writeText = vi.fn(async () => undefined);
    const out = await share(target, { share: shareFn, clipboard: { writeText } });
    expect(out).toBe("shared");
    expect(shareFn).toHaveBeenCalledWith({ text: "文面 →", url: LINK });
    expect(writeText).not.toHaveBeenCalled();
  });

  it("共有シートが無い端末: リンクをコピーする", async () => {
    const writeText = vi.fn(async () => undefined);
    const out = await share(target, { clipboard: { writeText } });
    expect(out).toBe("copied");
    expect(writeText).toHaveBeenCalledWith(LINK);
  });

  it("共有シートを閉じた（やめた）: 何もしない。コピーに落とさない", async () => {
    const shareFn = vi.fn(async () => {
      throw new DOMException("cancelled", "AbortError");
    });
    const writeText = vi.fn(async () => undefined);
    expect(await share(target, { share: shareFn, clipboard: { writeText } })).toBe("cancelled");
    expect(writeText).not.toHaveBeenCalled();
  });

  it("共有シートが失敗した（やめた以外）: リンクのコピーに落とす", async () => {
    const shareFn = vi.fn(async () => {
      throw new DOMException("no", "NotAllowedError");
    });
    const writeText = vi.fn(async () => undefined);
    expect(await share(target, { share: shareFn, clipboard: { writeText } })).toBe("copied");
    expect(writeText).toHaveBeenCalledWith(LINK);
  });

  it("コピーもできない: failed（呼ぶ側がリンクを見せる）", async () => {
    const writeText = vi.fn(async () => {
      throw new Error("denied");
    });
    expect(await share(target, { clipboard: { writeText } })).toBe("failed");
    expect(await share(target, {})).toBe("failed");
  });
});

describe("R-run.A11-1 ボタン（hd#A.8）", () => {
  const html = renderToStaticMarkup(<ShareButtons target={{ text: "文面 →", url: LINK }} />);

  it("X のボタンは X の投稿画面へのリンクで、別の画面で開く", () => {
    const href = /<a[^>]*href="([^"]+)"/.exec(html)?.[1]?.replaceAll("&amp;", "&") ?? "";
    expect(href).toBe(xIntentUrl({ text: "文面 →", url: LINK }));
    expect(html).toMatch(/<a[^>]*target="_blank"/);
    expect(html).toMatch(/<a[^>]*rel="noopener noreferrer"/);
    expect(html).toMatch(/<a[^>]*aria-label="X でポストする"/);
  });

  it("「共有する」が 1 つ。「同じ山札のリンクをコピー」は無い", () => {
    expect(html.split("<button").length - 1).toBe(1);
    expect(html).toContain("共有する");
    expect(html).not.toContain("同じ山札のリンクをコピー");
  });
});
