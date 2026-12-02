-- 手書き（drizzle-kit generate --custom）。#254、#258
-- R-12.4-3: limited / public にする投稿の games.meta は verb / input / duration_frames を持つ。
-- target は要求しない。gf:target は廃止（product#5.3、gc#B.14）で、目標点は作者が実際に出した点
--（posts.author_score）になった。廃止の後に検査した内容の meta には target が無い。
-- 制約を緩めるだけなので、target を持つ今の内容は今までどおり通る。
CREATE OR REPLACE FUNCTION posts_require_game_meta() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  m jsonb;
BEGIN
  IF NEW.base_status IN ('limited', 'public') THEN
    SELECT meta INTO m FROM games WHERE hash = NEW.game_hash;
    IF m IS NULL OR NOT (m ? 'verb' AND m ? 'input' AND m ? 'duration_frames') THEN
      RAISE EXCEPTION 'games.meta に verb / input / duration_frames が揃っていないゲームは limited / public にできない（dm#A.3）: game_hash=%', NEW.game_hash
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END $$;
