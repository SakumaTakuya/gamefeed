-- プレイ数（sc#A.13、#310）を今ある記録から入れる: ランの手番とゲームページの遊んだ結果（速度によらず）。
-- 試遊ページの結果は数えない。
-- 0022 を当ててから新しいコードが出るまでの間に遊ばれた分は入らない（前のコードは plays を増やさない）。
-- 揃えたいときは、新しいコードが出た後にこの文をもう一度流す（何度流しても同じ結果になる）。
INSERT INTO post_stats (post_id, plays)
SELECT post_id, count(*)::int FROM sessions
WHERE state = 'submitted' AND via = 'guest' AND origin IN ('run', 'single')
GROUP BY post_id
ON CONFLICT (post_id) DO UPDATE SET plays = excluded.plays;
