-- 手書き（drizzle-kit generate --custom）。#180
-- I19: games の行（内容）は挿入後に変わらない。変えられるのは stored_at だけで、NULL から非 NULL へ 1 回。
-- 計画の time_limit（run#A.3）、目標点、リプレイが、内容の meta が動かないことに頼っている。
-- 行の削除は止めない（参照が無くなった内容の掃除）。
CREATE FUNCTION games_reject_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.hash IS DISTINCT FROM OLD.hash
    OR NEW.size IS DISTINCT FROM OLD.size
    OR NEW.r2_key IS DISTINCT FROM OLD.r2_key
    OR NEW.meta IS DISTINCT FROM OLD.meta
    OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'games の hash / size / r2_key / meta / created_at は挿入後に変更できない（dm#A.5 I19）: hash=%', OLD.hash
      USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.stored_at IS NOT NULL AND NEW.stored_at IS DISTINCT FROM OLD.stored_at THEN
    RAISE EXCEPTION 'games.stored_at は NULL から 1 回だけ入れられる（dm#A.5 I19）: hash=%', OLD.hash
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;--> statement-breakpoint
CREATE TRIGGER games_immutable
  BEFORE UPDATE ON games
  FOR EACH ROW EXECUTE FUNCTION games_reject_change();
