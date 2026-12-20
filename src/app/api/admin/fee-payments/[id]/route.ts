import { taskHandler } from "@/server/http/taskHandler";
import { ok } from "@/server/http/respond";
import { readJson } from "@/server/http/validate";
import { reviewFeePayment } from "@/server/modules/applications/admin.service";

/** PATCH { decision: "approve", note? } | { decision: "reject", reasonId?, reason? } (one of the two) | { decision: "reopen" } */
export const PATCH = taskHandler<{ id: string }>("ADMIN_FEE_PAYMENTS", async ({ req, params, user }) => ok({ data: await reviewFeePayment(user, params.id, await readJson(req)) }));
