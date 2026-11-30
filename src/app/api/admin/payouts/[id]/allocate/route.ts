import { handler } from "@/server/http/handler";
import { readJson } from "@/server/http/validate";
import { ok } from "@/server/http/respond";
import { allocatePayout } from "@/server/modules/payouts/payouts.service";

/** POST { items }: tie a payout that was recorded as a plain amount to the payments it settled. */
export const POST = handler<{ id: string }>({ auth: ["AOSA_ADMIN"] }, async ({ req, user, params }) => ok({ data: await allocatePayout(user, params.id, await readJson(req)) }));
