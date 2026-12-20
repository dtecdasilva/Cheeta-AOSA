import { taskHandler } from "@/server/http/taskHandler";
import { ok } from "@/server/http/respond";
import { studentRecordForAdmin } from "@/server/modules/admin/adminData.service";

/** One student's full record for Cheeta administration: demographics, section progress, institutions, fees. */
export const GET = taskHandler<{ id: string }>("ADMIN_STUDENTS_APPS", async ({ params }) => ok({ data: await studentRecordForAdmin(params.id) }));
