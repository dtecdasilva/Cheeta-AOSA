CREATE TABLE "institution_payout_items" (
	"id" text PRIMARY KEY NOT NULL,
	"payout_id" text NOT NULL,
	"kind" text NOT NULL,
	"payment_id" text NOT NULL,
	"amount" integer NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "institution_payout_items" ADD CONSTRAINT "institution_payout_items_payout_id_institution_payouts_id_fk" FOREIGN KEY ("payout_id") REFERENCES "public"."institution_payouts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "institution_payout_items_payout_idx" ON "institution_payout_items" USING btree ("payout_id");--> statement-breakpoint
CREATE UNIQUE INDEX "institution_payout_items_live_unique" ON "institution_payout_items" USING btree ("kind","payment_id") WHERE "institution_payout_items"."active";