import { handler } from "@/server/http/handler";
import { ok } from "@/server/http/respond";
import { getBatch } from "@/server/modules/deliberation/external.service";

export const GET = handler<{ id: string }>({ auth: ["INSTITUTION_ADMIN", "INSTITUTION_ADMISSION_USER"] }, async ({ params, user }) => ok({ data: await getBatch(user, params.id) }));
