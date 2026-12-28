import { appendFileSync } from "node:fs";
import { THEME_SLUG_MAX } from "@gamefeed/domain";
import { createDb } from "../src/db/client.ts";
import {
  parseThemeSet,
  setTheme,
  THEME_POSTS,
  THEME_TITLE_MAX,
  themeCandidates,
} from "../src/theme-set.ts";
import { readTodayTheme } from "../src/themes.ts";

// デイリーのお題を作る・差し替える・開け閉めする（#383）。Actions の `theme-set` から実行する。
// 手元なら: DATABASE_URL=… THEME_SLUG=… THEME_STATUS=open THEME_TITLE=… THEME_POST_IDS=…,… pnpm --filter @gamefeed/api theme:set
const env = process.env;
if (!env.DATABASE_URL) {
  console.error("DATABASE_URL を設定してください");
  process.exit(1);
}

/** Actions の実行結果のページにも出す */
function report(text: string): void {
  console.log(text);
  if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, `${text}\n\n`);
}
/** 投稿の題は誰でも書ける。表とログの行を壊さないよう、改行と記号を落とす */
const plain = (s: string): string => s.replace(/[\p{Cc}|`<>[\]\\*_]/gu, " ");
const KIND = { normal: "校正済み", new: "新作扱い", none: "出せない" } as const;

const { db, close } = createDb(env.DATABASE_URL, { max: 1 });
const now = () => new Date();

/** お題に入れられる投稿。ID をそのまま写せるように出す */
async function reportCandidates(): Promise<void> {
  const found = await themeCandidates(db);
  report(
    [
      `お題に入れられる投稿（${found.length} 本、公開の新しい順）`,
      "",
      "| post_id | 題 | |",
      "| --- | --- | --- |",
      ...found.map((c) => `| \`${c.postId}\` | ${plain(c.title)} | ${KIND[c.eligibility]} |`),
    ].join("\n"),
  );
}

async function main(): Promise<boolean> {
  const parsed = parseThemeSet({
    slug: env.THEME_SLUG ?? "",
    status: env.THEME_STATUS ?? "",
    title: env.THEME_TITLE ?? "",
    postIds: env.THEME_POST_IDS ?? "",
  });
  if (!parsed.ok) {
    if (parsed.error === "bad_post_ids") {
      report(`NG: post_ids は違う投稿を ${THEME_POSTS} 個（今は ${parsed.count} 個）`);
      if (parsed.malformed.length > 0) {
        report(`形が違う（ULID、26 文字、大文字）: ${parsed.malformed.map(plain).join(", ")}`);
      }
      if (parsed.repeated.length > 0) report(`2 回ある: ${parsed.repeated.map(plain).join(", ")}`);
      await reportCandidates();
      return false;
    }
    const why = {
      bad_slug: `slug は英小文字・数字・ハイフンで ${THEME_SLUG_MAX} 文字まで`,
      bad_status: "status は draft / open / closed",
      bad_title: `title は ${THEME_TITLE_MAX} 文字まで、改行なし`,
    };
    report(`NG: ${why[parsed.error]}`);
    return false;
  }

  const { slug, status } = parsed.input;
  const r = await setTheme({ db, now }, parsed.input);
  if (!r.ok) {
    if (r.error === "title_required") {
      report(`NG \`${slug}\`: このお題はまだありません。新しく作るには title が要ります`);
    } else if (r.error === "posts_required") {
      report(`NG \`${slug}\`: お題には post_ids が ${THEME_POSTS} 個要ります`);
      await reportCandidates();
    } else if (r.error === "posts_not_found") {
      report(`NG \`${slug}\`: 無い投稿です: ${r.postIds.join(", ")}`);
      await reportCandidates();
    } else {
      report(`NG \`${slug}\`: 今ランに出せない投稿があります`);
      for (const p of r.posts) {
        report(`- \`${p.postId}\` ${plain(p.title)}（状態: ${p.status} / 校正: ${p.calibration}）`);
      }
      await reportCandidates();
    }
    report("お題は変えていません");
    return false;
  }

  report(
    [
      `OK \`${slug}\`「${plain(r.title)}」を${r.created ? "作りました" : "直しました"}（${status}）`,
      "",
      "| 順 | post_id | 題 | |",
      "| --- | --- | --- | --- |",
      ...r.posts.map(
        (p, i) => `| ${i + 1} | \`${p.postId}\` | ${plain(p.title)} | ${KIND[p.eligibility]} |`,
      ),
    ].join("\n"),
  );
  const fresh = r.posts.filter((p) => p.eligibility === "new").length;
  if (fresh > 1) report(`新作扱いが ${fresh} 本あります（目安は 1 本。偏差値が出ません）`);
  const today = await readTodayTheme({ db, now });
  report(
    today.theme
      ? `今日（${today.date}）のお題は \`${today.theme.slug}\`（${today.theme.games} 本）です`
      : `今日（${today.date}）のお題はありません`,
  );
  return true;
}

try {
  if (!(await main())) process.exitCode = 1;
} finally {
  await close();
}
