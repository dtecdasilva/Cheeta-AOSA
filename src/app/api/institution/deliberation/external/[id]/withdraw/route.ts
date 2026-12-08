import { handler } from "@/server/http/handler";
import { ok } from "@/server/http/respond";
import { withdrawExternal } from "@/server/modules/deliberation/external.service";

/** Takes an imported applicant off the list; the record is kept. */
export const POST = handler<{ id: string }>({ auth: ["INSTITUTION_ADMIN", "INSTITUTION_ADMISSION_USER"] }, async ({ params, user }) => ok({ data: await withdrawExternal(user, params.id) }));
