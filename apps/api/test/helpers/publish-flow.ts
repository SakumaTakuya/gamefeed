// テスト用: 公開までの流れ（mc#A.4）をまとめる。
// 公開できるのは、作者が試遊ページで遊んだ下書きを、同じ内容のまま公開するときだけ（mc#A.6 の 8、#254）。
// 公開済みの投稿が要るだけのテストは、ここを通して「下書き → 作者の点を入れる → 公開」を 1 回で済ませる。
import { sql } from "drizzle-orm";
import {
  type PublishDeps,
  type PublishInput,
  type PublishResult,
  publishGame,
} from "../../src/publish.ts";

/** 作者が試遊ページで、等速で遊び切ったことにする（sc#A.12 が残す記録だけを直接入れる） */
export async function markPlayed(deps: PublishDeps, postId: string, score = 12): Promise<void> {
  await deps.db.execute(
    sql`update posts set author_score = ${score}, author_played_at = now() where id = ${postId}`,
  );
}

/**
 * `publishGame` と同じ。ただし `post_id` なしの `publish: true` は、下書きにする → 遊ぶ → 公開、の 3 手に分ける。
 * 同じ内容の投稿がすでにあって下書きでない（mc#A.7）なら、最初の応答をそのまま返す。
 */
export async function publishFlow(
  deps: PublishDeps,
  userId: string,
  input: PublishInput,
): Promise<PublishResult> {
  if (input.publish !== true || input.post_id !== undefined) {
    return publishGame(deps, userId, input);
  }
  const draft = await publishGame(deps, userId, { ...input, publish: false });
  if (!draft.ok || draft.value.status !== "draft") return draft;
  await markPlayed(deps, draft.value.post_id);
  return publishGame(deps, userId, { ...input, post_id: draft.value.post_id, publish: true });
}
