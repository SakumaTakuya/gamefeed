import { describe, expect, it } from "vitest";
import { createServeKv, createServeKvReader } from "../src/kv.ts";

// se#A.5: API が KV `serve:<post_id>` → {hash, status} を書く。se#A.8: Cloudflare API（CLOUDFLARE_API_TOKEN、KV 限定）
describe("createServeKv（se#A.5、A.8）", () => {
  const cfg = { accountId: "acct123", namespaceId: "ns456", apiToken: "TOKEN" };

  function capture(status = 200) {
    const calls: { url: string; init: RequestInit }[] = [];
    const fetchImpl = async (url: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(url), init: init ?? {} });
      return new Response(JSON.stringify({ success: status === 200 }), { status });
    };
    return { calls, fetchImpl };
  }

  it("serve:<post_id> に {hash, status} の JSON を PUT する（キーの : は符号化する）", async () => {
    const { calls, fetchImpl } = capture();
    await createServeKv(cfg, { fetch: fetchImpl }).put("01JABC", { hash: "h1", status: "draft" });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe(
      "https://api.cloudflare.com/client/v4/accounts/acct123/storage/kv/namespaces/ns456/values/serve%3A01JABC",
    );
    expect(calls[0]?.init.method).toBe("PUT");
    expect(JSON.parse(calls[0]?.init.body as string)).toEqual({ hash: "h1", status: "draft" });
    const h = new Headers(calls[0]?.init.headers);
    expect(h.get("authorization")).toBe("Bearer TOKEN");
    expect(h.get("content-type")).toBe("application/json");
  });

  it("2xx 以外は例外（呼び出し側がリトライする）。メッセージにトークンは入らない", async () => {
    const { fetchImpl } = capture(500);
    const err = await createServeKv(cfg, { fetch: fetchImpl })
      .put("01JABC", { hash: "h1", status: "no" })
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(Error);
    expect((err as Error).message).toContain("500");
    expect((err as Error).message).not.toContain("TOKEN");
  });
});

// 日次の突き合わせ（se#A.5、#96）が KV の今の値を読む
describe("createServeKvReader（se#A.5 の突き合わせ）", () => {
  const cfg = { accountId: "acct123", namespaceId: "ns456", apiToken: "TOKEN" };
  const reader = (status: number, body: string) => {
    const calls: { url: string; init: RequestInit }[] = [];
    const r = createServeKvReader(cfg, {
      fetch: async (url, init) => {
        calls.push({ url: String(url), init });
        return new Response(body, { status });
      },
    });
    return { r, calls };
  };

  it("serve:<post_id> を GET して {hash, status} を返す", async () => {
    const { r, calls } = reader(200, JSON.stringify({ hash: "h1", status: "ok" }));
    expect(await r.get("01JABC")).toEqual({ hash: "h1", status: "ok" });
    expect(calls[0]?.url).toBe(
      "https://api.cloudflare.com/client/v4/accounts/acct123/storage/kv/namespaces/ns456/values/serve%3A01JABC",
    );
    expect(calls[0]?.init.method).toBe("GET");
    expect(new Headers(calls[0]?.init.headers).get("authorization")).toBe("Bearer TOKEN");
  });

  it("キーが無い（404）なら null", async () => {
    expect(await reader(404, "{}").r.get("x")).toBeNull();
  });

  it("形の違う値は null（書き直しの対象になる）", async () => {
    expect(await reader(200, "not json").r.get("x")).toBeNull();
    expect(await reader(200, JSON.stringify({ hash: 1, status: "ok" })).r.get("x")).toBeNull();
    expect(await reader(200, JSON.stringify({ hash: "h", status: "yes" })).r.get("x")).toBeNull();
  });

  it("それ以外の失敗は投げる（「無い」と区別する。読めないのに書き直さない）", async () => {
    await expect(reader(500, "boom").r.get("x")).rejects.toThrow(/500/);
    await expect(reader(403, "denied").r.get("x")).rejects.toThrow(/403/);
  });
});
