-- dm#A.5 I18（#254、#256）: posts.game_hash が変わる更新は、作者の点（author_score / author_played_at）を NULL に戻す。
-- 作者の点は「その内容を作者が遊んで出した点」なので、内容が置き換わったら遊び直す（sc#A.12）。
-- 同じ UPDATE で点を入れていても戻す（新しい内容の記録にはならない）。内容が同じ更新（再送）では残す。
-- 公開後は game_hash を変えられない（I10）ので、効くのは draft の間だけ。
CREATE FUNCTION posts_reset_author_score() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.game_hash IS DISTINCT FROM OLD.game_hash THEN
    NEW.author_score := NULL;
    NEW.author_played_at := NULL;
  END IF;
  RETURN NEW;
END $$;--> statement-breakpoint
CREATE TRIGGER posts_author_score_reset
  BEFORE UPDATE OF game_hash ON posts
  FOR EACH ROW EXECUTE FUNCTION posts_reset_author_score();
