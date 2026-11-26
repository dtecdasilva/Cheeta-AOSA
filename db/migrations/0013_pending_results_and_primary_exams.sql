ALTER TABLE "examination_sittings" ADD COLUMN "results_status" text DEFAULT 'RELEASED' NOT NULL;--> statement-breakpoint
ALTER TABLE "examination_sittings" ADD COLUMN "results_expected_on" date;--> statement-breakpoint
ALTER TABLE "examination_sittings" ADD COLUMN "results_released_at" timestamp with time zone;--> statement-breakpoint
-- Reference rows for databases that already hold configuration. An empty database gets them from the seed
-- (which only runs while the parameters table is empty, so this must not add the first row).
INSERT INTO "parameters" ("id", "category", "code", "label", "status", "sort_order", "attrs")
SELECT v."id", v."category", v."code", v."label", 'ACTIVE', v."sort_order", v."attrs"::jsonb FROM (VALUES
  ('examination-types:PRIMARY', 'examination-types', 'PRIMARY', 'Primary school examinations', COALESCE((SELECT MAX("sort_order") FROM "parameters" WHERE "category" = 'examination-types'), 0) + 1, '{"defaultSittings":1,"maxSittings":2}'),
  ('primary-types:FSLC', 'primary-types', 'FSLC', 'First School Leaving Certificate (FSLC)', 1, '{"subjects":["English Language","Mathematics","Science","Social Studies"],"maxScore":100,"passMark":50,"maxSittings":2}'),
  ('primary-types:CE', 'primary-types', 'CE', 'Common Entrance', 2, '{"subjects":["English Language","Mathematics","General Paper"],"maxScore":100,"passMark":50,"maxSittings":2}'),
  ('primary-types:CEP', 'primary-types', 'CEP', 'Certificat d''Études Primaires (CEP)', 3, '{"subjects":["French","Mathematics","Sciences","Civic Education"],"maxScore":20,"passMark":10,"maxSittings":2}')
) AS v("id", "category", "code", "label", "sort_order", "attrs")
WHERE EXISTS (SELECT 1 FROM "parameters")
ON CONFLICT DO NOTHING;
