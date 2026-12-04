/**
 * KV `serve:<post_id>` の書き込み（security.md A.5）。
 * 配信 Worker は KV を読んで配信可否を決める。API からは Cloudflare API で書く（se#A.8: `CLOUDFLARE_API_TOKEN`、KV 限定）。
 */

import type { ServeKv, ServeValue } from "./publish.ts";

export interface KvConfig {
  apiToken: string;
  accountId: string;
  namespaceId: string;
}

type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

export function createServeKv(cfg: KvConfig, opts: { fetch?: FetchLike } = {}): ServeKv {
  const doFetch: FetchLike = opts.fetch ?? ((url, init) => fetch(url, init));
  const base = `https://api.cloudflare.com/client/v4/accounts/${cfg.accountId}/storage/kv/namespaces/${cfg.namespaceId}/values`;
  return {
    async put(postId: string, value: ServeValue): Promise<void> {
      const res = await doFetch(`${base}/${encodeURIComponent(`serve:${postId}`)}`, {
        method: "PUT",
        headers: { authorization: `Bearer ${cfg.apiToken}`, "content-type": "application/json" },
        body: JSON.stringify(value),
      });
      if (!res.ok) {
        const detail = (await res.text().catch(() => "")).slice(0, 200);
        throw new Error(`KV serve:${postId} の書き込みが ${res.status} を返した: ${detail}`);
      }
    },
  };
}

/** KV `serve:<post_id>` の今の値を読む側。日次の突き合わせ（se#A.5、#96）だけが使う */
export interface ServeKvReader {
  /** キーが無い・値の形が違うなら null。読めなかったら投げる（「無い」と区別する） */
  get(postId: string): Promise<ServeValue | null>;
}

export function createServeKvReader(
  cfg: KvConfig,
  opts: { fetch?: FetchLike } = {},
): ServeKvReader {
  const doFetch: FetchLike = opts.fetch ?? ((url, init) => fetch(url, init));
  const base = `https://api.cloudflare.com/client/v4/accounts/${cfg.accountId}/storage/kv/namespaces/${cfg.namespaceId}/values`;
  return {
    async get(postId: string): Promise<ServeValue | null> {
      const res = await doFetch(`${base}/${encodeURIComponent(`serve:${postId}`)}`, {
        method: "GET",
        headers: { authorization: `Bearer ${cfg.apiToken}` },
      });
      if (res.status === 404) return null;
      if (!res.ok) {
        const detail = (await res.text().catch(() => "")).slice(0, 200);
        throw new Error(`KV serve:${postId} の読み取りが ${res.status} を返した: ${detail}`);
      }
      let v: unknown;
      try {
        v = JSON.parse(await res.text());
      } catch {
        return null;
      }
      if (typeof v !== "object" || v === null) return null;
      const { hash, status } = v as Record<string, unknown>;
      if (typeof hash !== "string") return null;
      if (status !== "ok" && status !== "draft" && status !== "no") return null;
      return { hash, status };
    },
  };
}
