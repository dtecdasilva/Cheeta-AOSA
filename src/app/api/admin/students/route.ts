import { taskHandler } from "@/server/http/taskHandler";
import { created, paged } from "@/server/http/respond";
import { readJson } from "@/server/http/validate";
import { listStudentsForAdmin, registerStudentForAdmin } from "@/server/modules/admin/adminData.service";

/** GET: every registered student, paged. POST: register a student on their behalf (their login details are emailed). */
export const GET = taskHandler("ADMIN_STUDENTS_APPS", async ({ req }) => {
  const r = await listStudentsForAdmin(req);
  return paged(r.data, r.meta);
});
export const POST = taskHandler("ADMIN_STUDENTS_APPS", async ({ req, user }) => created({ data: await registerStudentForAdmin(user, await readJson(req)) }));
