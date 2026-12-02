ALTER TABLE "posts" ADD COLUMN "author_score" integer;--> statement-breakpoint
ALTER TABLE "posts" ADD COLUMN "author_played_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "posts" ADD CONSTRAINT "posts_author_score_positive" CHECK ("posts"."author_score" IS NULL OR "posts"."author_score" >= 1);--> statement-breakpoint
ALTER TABLE "posts" ADD CONSTRAINT "posts_author_score_with_played_at" CHECK (("posts"."author_score" IS NULL) = ("posts"."author_played_at" IS NULL));