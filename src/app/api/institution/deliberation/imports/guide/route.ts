import { handler } from "@/server/http/handler";
import { ok } from "@/server/http/respond";
import { importGuide } from "@/server/modules/deliberation/external.service";

/** What each import column takes, and the values each criterion allows. */
export const GET = handler({ auth: ["INSTITUTION_ADMIN", "INSTITUTION_ADMISSION_USER"] }, async ({ user }) => ok({ data: await importGuide(user) }));
