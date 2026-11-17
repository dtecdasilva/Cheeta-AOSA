ALTER TABLE "upload_requirements" ADD COLUMN "both_sides" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "upload_requirements" ADD COLUMN "alternative_group" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "application_documents" ADD COLUMN "side" text;