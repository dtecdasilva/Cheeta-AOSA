CREATE TABLE "external_applicants" (
	"id" text PRIMARY KEY NOT NULL,
	"institution_id" text NOT NULL,
	"batch_id" text,
	"source" text NOT NULL,
	"reference" text NOT NULL,
	"person_ref" text,
	"full_name" text NOT NULL,
	"email" text,
	"phone" text,
	"intake" text,
	"choices" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"facts" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"fee_verified" boolean DEFAULT true NOT NULL,
	"submitted_at" timestamp with time zone,
	"version" integer DEFAULT 1 NOT NULL,
	"content_hash" text NOT NULL,
	"status" text DEFAULT 'LISTED' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "external_import_batches" (
	"id" text PRIMARY KEY NOT NULL,
	"institution_id" text NOT NULL,
	"source" text NOT NULL,
	"filename" text DEFAULT '' NOT NULL,
	"rows" integer DEFAULT 0 NOT NULL,
	"created" integer DEFAULT 0 NOT NULL,
	"updated" integer DEFAULT 0 NOT NULL,
	"unchanged" integer DEFAULT 0 NOT NULL,
	"rejected" integer DEFAULT 0 NOT NULL,
	"report" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"imported_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "deliberation_results" ALTER COLUMN "application_institution_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "deliberation_results" ADD COLUMN "external_applicant_id" text;--> statement-breakpoint
ALTER TABLE "deliberation_results" ADD COLUMN "override" jsonb;--> statement-breakpoint
ALTER TABLE "external_applicants" ADD CONSTRAINT "external_applicants_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "external_applicants" ADD CONSTRAINT "external_applicants_batch_id_external_import_batches_id_fk" FOREIGN KEY ("batch_id") REFERENCES "public"."external_import_batches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "external_import_batches" ADD CONSTRAINT "external_import_batches_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "external_import_batches" ADD CONSTRAINT "external_import_batches_imported_by_users_id_fk" FOREIGN KEY ("imported_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "external_applicants_reference_unique" ON "external_applicants" USING btree ("institution_id","reference");--> statement-breakpoint
CREATE INDEX "external_applicants_institution_idx" ON "external_applicants" USING btree ("institution_id","status");--> statement-breakpoint
CREATE INDEX "external_import_batches_institution_idx" ON "external_import_batches" USING btree ("institution_id");--> statement-breakpoint
ALTER TABLE "deliberation_results" ADD CONSTRAINT "deliberation_results_external_applicant_id_external_applicants_id_fk" FOREIGN KEY ("external_applicant_id") REFERENCES "public"."external_applicants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "deliberation_results_run_external_unique" ON "deliberation_results" USING btree ("deliberation_run_id","external_applicant_id");