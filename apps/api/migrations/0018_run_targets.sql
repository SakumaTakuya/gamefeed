ALTER TABLE "runs" ADD COLUMN "targets" double precision[];--> statement-breakpoint
ALTER TABLE "runs" ADD CONSTRAINT "runs_targets_length" CHECK ("runs"."targets" IS NULL OR cardinality("runs"."targets") = cardinality("runs"."deck"));--> statement-breakpoint
ALTER TABLE "runs" ADD CONSTRAINT "runs_targets_positive" CHECK (1 <= ALL("runs"."targets"));