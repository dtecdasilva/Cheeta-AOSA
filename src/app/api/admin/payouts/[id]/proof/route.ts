import { handler } from "@/server/http/handler";
import { readJson } from "@/server/http/validate";
import { ok } from "@/server/http/respond";
import { attachProof } from "@/server/modules/payouts/payouts.service";

/** POST { proofFileId }: attach (or replace) the proof of payment on a payout. */
export const POST = handler<{ id: string }>({ auth: ["AOSA_ADMIN"] }, async ({ req, user, params }) => ok({ data: await attachProof(user, params.id, await readJson(req)) }));
