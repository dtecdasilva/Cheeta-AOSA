import { handler } from "@/server/http/handler";
import { ok } from "@/server/http/respond";
import { listExternal } from "@/server/modules/deliberation/external.service";

/** The applicants imported from outside the platform, with their choices and status. */
export const GET = handler({ auth: ["INSTITUTION_ADMIN", "INSTITUTION_ADMISSION_USER"] }, async ({ user }) => ok({ data: await listExternal(user) }));
