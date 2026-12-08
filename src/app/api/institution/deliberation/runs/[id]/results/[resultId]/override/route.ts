import { handler } from "@/server/http/handler";
import { ok } from "@/server/http/respond";
import { readJson } from "@/server/http/validate";
import { overrideResult, revertOverride } from "@/server/modules/deliberation/engine.service";

/** POST { outcome: "ACCEPTED" | "UNSUCCESSFUL", programId?, reason, allowOverCapacity? }: an authorised change of one result, before the run is published. */
export const POST = handler<{ id: string; resultId: string }>({ auth: ["INSTITUTION_ADMIN"] }, async ({ req, params, user }) => ok({ data: await overrideResult(user, params.id, params.resultId, await readJson(req)) }));

/** Takes the override back: the result returns to what the run said. */
export const DELETE = handler<{ id: string; resultId: string }>({ auth: ["INSTITUTION_ADMIN"] }, async ({ params, user }) => ok({ data: await revertOverride(user, params.id, params.resultId) }));
