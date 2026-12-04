import { appendFileSync } from "node:fs";
import { deleteStaleDrafts, reconcileServe, unstoredGames } from "../src/daily.ts";
import { createDb } from "../src/db/client.ts";
import { createServeKv, createServeKvReader } from "../src/kv.ts";
import { createR2Storage } from "../src/r2.ts";

// 日次ジョブ（plan#19、#96）。Actions の `daily`（1 日 1 回）から実行する。
//
//   DATABASE_URL=… pnpm --filter @gamefeed/api daily
//   CLOUDFLARE_API_TOKEN / CLOUDFLARE_ACCOUNT_ID / KV_NAMESPACE_ID が揃っていれば、KV を突き合わせる（読みと書きの権限が要る）。
//   無ければ突き合わせを飛ばし、下書きを消しても KV は書かない
//   R2_ACCESS_KEY_ID / R2_SECRET_ACCESS_KEY / R2_ENDPOINT / R2_BUCKET が揃っていれば、消えた下書きの入力ログも消す
//
// 終了コード: 消せなかった下書き・書けなかった KV があれば 1（Actions が失敗として知らせる）。次の回にまた試す。
const env = process.env;
if (!env.DATABASE_URL) {
  console.error("DATABASE_URL を設定してください");
  process.exit(1);
}

/** Actions の実行結果のページにも出す */
function report(line: string): void {
  console.log(line);
  if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, `${line}\n\n`);
}
const list = (ids: string[]): string => (ids.length > 0 ? `（${ids.join(", ")}）` : "");

const kvCfg =
  env.CLOUDFLARE_API_TOKEN && env.CLOUDFLARE_ACCOUNT_ID && env.KV_NAMESPACE_ID
    ? {
        apiToken: env.CLOUDFLARE_API_TOKEN,
        accountId: env.CLOUDFLARE_ACCOUNT_ID,
        namespaceId: env.KV_NAMESPACE_ID,
      }
    : null;
const r2 =
  env.R2_ACCESS_KEY_ID && env.R2_SECRET_ACCESS_KEY && env.R2_ENDPOINT && env.R2_BUCKET
    ? createR2Storage({
        accessKeyId: env.R2_ACCESS_KEY_ID,
        secretAccessKey: env.R2_SECRET_ACCESS_KEY,
        endpoint: env.R2_ENDPOINT,
        bucket: env.R2_BUCKET,
      })
    : null;

const now = () => new Date();
const { db, close } = createDb(env.DATABASE_URL, { max: 1 });
let bad = false;
try {
  const kv = kvCfg ? createServeKv(kvCfg) : null;

  // 1. 30 日触られていない下書きを消す（dm#A.5 I11）
  const drafts = await deleteStaleDrafts({
    db,
    now,
    ...(kv ? { kv } : {}),
    ...(r2 ? { replays: r2 } : {}),
  });
  report(
    `下書きの削除: ${drafts.deleted.length} 件${list(drafts.deleted)}。入力ログ ${drafts.replaysDeleted} 件を削除`,
  );
  if (drafts.failed.length > 0)
    report(`- 消せなかった下書き ${drafts.failed.length} 件${list(drafts.failed)}`);
  if (drafts.kvFailed.length > 0)
    report(`- KV を no に書けなかった ${drafts.kvFailed.length} 件${list(drafts.kvFailed)}`);
  if (drafts.replaysFailed > 0)
    report(`- 消せなかった入力ログ ${drafts.replaysFailed} 件（その下書きは残した）`);
  if (drafts.deleted.length > 0 && !kv)
    report("- KV の設定が無いので、消した下書きの KV は書いていません");
  if (drafts.failed.length > 0 || drafts.kvFailed.length > 0) bad = true;

  // 2. DB と KV の突き合わせ（se#A.5）
  if (kv && kvCfg) {
    const rec = await reconcileServe({ db, kv, reader: createServeKvReader(kvCfg) });
    report(
      `KV の突き合わせ: ${rec.checked} 件を見て、${rec.fixed.length} 件を書き直した${list(rec.fixed)}`,
    );
    if (rec.failed.length > 0) {
      report(`- 読めなかった・書けなかった ${rec.failed.length} 件${list(rec.failed)}`);
      bad = true;
    }
    if (rec.skipped.length > 0)
      report(`- 内容が R2 に無いので書かなかった ${rec.skipped.length} 件${list(rec.skipped)}`);
  } else {
    report(
      "KV の突き合わせ: 設定（CLOUDFLARE_API_TOKEN / CLOUDFLARE_ACCOUNT_ID / KV_NAMESPACE_ID）が無いので飛ばした",
    );
  }

  // 3. R2 に置けていないゲーム（mc#A.6、C7）。報告だけ
  const unstored = await unstoredGames({ db, now });
  report(`R2 に置けていないゲーム: ${unstored.length} 件`);
  for (const g of unstored) {
    report(
      `- ${g.hash.slice(0, 12)}… を指す投稿: ${g.post_ids.join(", ") || "なし"}（同じ HTML で publish_game を呼び直すと置き直す）`,
    );
  }
} finally {
  await close();
}
if (bad) process.exit(1);
