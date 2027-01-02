import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const apiRoot = fileURLToPath(new URL("..", import.meta.url));

/**
 * Vercel の api/index.js から読む、依存（hono・workspace パッケージ）込みの 1 ファイルを作る。
 * workspace パッケージは exports が .ts ソースを指すため、@vercel/node のトレースに任せると
 * 関数バンドルから解決できない（#17）。ここで束ねて node_modules を不要にする。
 *
 * `spaIndexHtml` は apps/web をビルドした index.html。共有リンク（/r/、/g/）のひな形として束に埋める
 * （run#A.14。関数の実行環境からは apps/web/dist を読めない）。渡さなければ、その経路は作られない。
 */
export async function buildApiBundle(outfile: string, spaIndexHtml?: string): Promise<void> {
  await build({
    define: {
      __SPA_INDEX_HTML__: spaIndexHtml === undefined ? "undefined" : JSON.stringify(spaIndexHtml),
    },
    entryPoints: [`${apiRoot}src/app.ts`],
    outfile,
    bundle: true,
    platform: "node",
    format: "esm",
    target: "node22",
    logLevel: "warning",
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  // 本番のビルド（vercel-config.ts の buildCommand）。先に apps/web をビルドしておく。
  // 無ければ止める（黙って進むと、共有リンクが SPA を返さなくなる）
  const indexPath = `${apiRoot}../web/dist/index.html`;
  let spaIndexHtml: string;
  try {
    spaIndexHtml = readFileSync(indexPath, "utf8");
  } catch {
    throw new Error(`${indexPath} が無い。先に pnpm --filter @gamefeed/web build を走らせる`);
  }
  await buildApiBundle(`${apiRoot}dist/app.js`, spaIndexHtml);
}
