-- dm#A.3（#307、#310）: 結果の出どころ `sessions.origin` と、プレイ数 `post_stats.plays`。
-- 試遊ページ（sc#A.12）とゲームページ（sc#A.13）の結果はどちらも run_id が NULL なので、列で見分ける。
--
-- このマイグレーションは、新しいコードを出す前に当てる。当ててから出すまでの間、前のコード（origin を
-- 知らない）がそのまま動くよう、origin を書かずに挿入した行はトリガーが run_id から入れる
-- （run_id があれば run、無ければ trial）。新しいコードは必ず origin を書くので、その後は安全網として残る。
-- トリガーを NOT NULL より先に作る（BEFORE INSERT のトリガーは NOT NULL と CHECK の検査より先に走る）。
CREATE TYPE "public"."session_origin" AS ENUM('run', 'trial', 'single');--> statement-breakpoint
ALTER TABLE "post_stats" ADD COLUMN "plays" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "sessions" ADD COLUMN "origin" "session_origin";--> statement-breakpoint
CREATE FUNCTION sessions_default_origin() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.origin IS NULL THEN
    NEW.origin := CASE WHEN NEW.run_id IS NULL THEN 'trial' ELSE 'run' END;
  END IF;
  RETURN NEW;
END $$;--> statement-breakpoint
CREATE TRIGGER sessions_origin_default
  BEFORE INSERT ON sessions
  FOR EACH ROW EXECUTE FUNCTION sessions_default_origin();--> statement-breakpoint
-- 今ある行は run_id から入れる（ゲームページの結果はまだ無い）
UPDATE "sessions" SET "origin" = CASE WHEN "run_id" IS NULL THEN 'trial' ELSE 'run' END::"session_origin";--> statement-breakpoint
ALTER TABLE "sessions" ALTER COLUMN "origin" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_origin_matches_run" CHECK (("sessions"."run_id" IS NOT NULL) = ("sessions"."origin" = 'run'));
