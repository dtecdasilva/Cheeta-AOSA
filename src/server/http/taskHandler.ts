import "server-only";
import type { PermissionKey } from "@/lib/auth/permissions";
import type { PublicUser } from "@/lib/auth/users";
import { getDb } from "@/server/db/client";
import { assertAdminTask } from "@/server/auth/access";
import { handler, type HandlerContext } from "./handler";

/**
 * An administration route that a Cheeta administrator may always use and Cheeta staff may use only when the
 * main administrator has ticked this task for them:
 *
 *   export const GET = taskHandler("ADMIN_FEE_PAYMENTS", async ({ req }) => { ... });
 */
export function taskHandler<P = Record<string, string>>(task: PermissionKey, fn: (ctx: HandlerContext<P, PublicUser>) => Promise<Response>) {
  return handler<P>({ auth: ["AOSA_ADMIN", "AOSA_STAFF"] }, async (ctx) => {
    await assertAdminTask(getDb(), ctx.user, task);
    return fn(ctx);
  });
}
