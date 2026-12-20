import { taskHandler } from "@/server/http/taskHandler";
import { ok } from "@/server/http/respond";
import { getApplicationForAdmin } from "@/server/modules/applications/admin.service";

export const GET = taskHandler<{ id: string }>("ADMIN_STUDENTS_APPS", async ({ params, user }) => ok({ data: await getApplicationForAdmin(user, params.id) }));
