import { NextResponse } from "next/server";
import { handler } from "@/server/http/handler";
import { importTemplate } from "@/server/modules/deliberation/external.service";

/** The header row for an import file: fixed columns, then every criterion the rules can test. */
export const GET = handler({ auth: ["INSTITUTION_ADMIN", "INSTITUTION_ADMISSION_USER"] }, async ({ user }) => {
  const t = await importTemplate(user);
  return new NextResponse(t.body, { headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${t.filename}"` } });
});
