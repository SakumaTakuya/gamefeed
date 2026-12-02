-- 手書き（drizzle-kit generate --custom）。#257、#269

-- dm#A.5 I18（#254、#257）: base_status が draft から limited / public に変わるとき、author_score は非 NULL。
-- 公開できるのは、作者が試遊ページで今の内容を遊んだ下書きだけ（product#9、mc#A.6 の 8）。
-- 検査は publish_game が先に行い、not_played で断る。ここは、それを通らない更新に対する最後の砦。
-- 見るのは draft から出る遷移だけ。#254 より前に公開された行（公開済みで author_score が NULL）と、
-- unpublished からの再公開は通す。挿入（INSERT）は見ない。
CREATE FUNCTION posts_require_author_score_to_publish() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.base_status = 'draft' AND NEW.base_status IN ('limited', 'public') AND NEW.author_score IS NULL THEN
    RAISE EXCEPTION '作者の点の記録が無い下書きは公開できない（dm#A.5 I18）: post_id=%', OLD.id
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;--> statement-breakpoint
-- 名前は posts_author_score_reset（game_hash の変更で NULL に戻す）より後に動く順。同じ UPDATE で
-- game_hash と base_status を変えたとき、NULL に戻った後の値を見る
CREATE TRIGGER posts_publish_needs_author_score
  BEFORE UPDATE OF base_status ON posts
  FOR EACH ROW EXECUTE FUNCTION posts_require_author_score_to_publish();--> statement-breakpoint

-- dm#A.5 I13（#269）: 計画に目標点（targets）が加わった。挿入後に変わらない列に足す
CREATE OR REPLACE FUNCTION runs_reject_plan_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.deck IS DISTINCT FROM OLD.deck
     OR NEW.new_indexes IS DISTINCT FROM OLD.new_indexes
     OR NEW.game_hashes IS DISTINCT FROM OLD.game_hashes
     OR NEW.miss_below IS DISTINCT FROM OLD.miss_below
     OR NEW.targets IS DISTINCT FROM OLD.targets
     OR NEW.seed IS DISTINCT FROM OLD.seed THEN
    RAISE EXCEPTION 'runs の計画は挿入後に変更できない（dm#A.5 I13）: run_id=%', OLD.id
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;--> statement-breakpoint
DROP TRIGGER runs_plan_immutable ON runs;--> statement-breakpoint
CREATE TRIGGER runs_plan_immutable
  BEFORE UPDATE OF deck, new_indexes, game_hashes, miss_below, targets, seed ON runs
  FOR EACH ROW EXECUTE FUNCTION runs_reject_plan_change();
