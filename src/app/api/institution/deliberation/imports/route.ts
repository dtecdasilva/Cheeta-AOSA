import { handler } from "@/server/http/handler";
import { created, ok } from "@/server/http/respond";
import { readJson } from "@/server/http/validate";
import { importApplicants, listBatches } from "@/server/modules/deliberation/external.service";

const STAFF = ["INSTITUTION_ADMIN", "INSTITUTION_ADMISSION_USER"] as const;

/** Every import made, newest first, with its counts and row-level report. */
export const GET = handler({ auth: STAFF }, async ({ user }) => ok({ data: await listBatches(user) }));

/**
 * POST { source, filename?, csv } or { source, rows: [{ reference, full_name, choice_1, ... }] }: brings applicants
 * in from outside the platform. Rows that can't be accepted are reported by line, never dropped silently.
 */
export const POST = handler({ auth: STAFF }, async ({ req, user }) => created({ data: await importApplicants(user, await readJson(req)) }));
