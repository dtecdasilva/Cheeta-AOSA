ALTER TABLE "deliberation_runs" ADD COLUMN "shortlist" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "deliberation_runs" ADD COLUMN "from_run_id" text;--> statement-breakpoint
ALTER TABLE "deliberation_runs" ADD COLUMN "include_new" boolean DEFAULT false NOT NULL;