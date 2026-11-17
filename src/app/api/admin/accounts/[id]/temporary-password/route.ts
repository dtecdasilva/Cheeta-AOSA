import { handler } from "@/server/http/handler";
import { ok } from "@/server/http/respond";
import { setTemporaryPassword } from "@/server/modules/accounts/accounts.service";

/**
 * Sets a temporary password for an account and returns it once. The person must choose their own at their next sign-in.
 * Cheeta administration only.
 */
export const POST = handler<{ id: string }>({ auth: ["AOSA_ADMIN"] }, async ({ params, user }) => ok(await setTemporaryPassword(params.id, user.id)));
