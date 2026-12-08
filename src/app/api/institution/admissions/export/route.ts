import { NextResponse } from "next/server";
import { handler } from "@/server/http/handler";
import { exportAdmissionList } from "@/server/modules/deliberation/admissionList.export";

/**
 * The approved Admission List as a hand-over file (published runs only, platform and imported applicants):
 * ?format=csv|json, ?runId=, ?programId=, ?source=AOSA|IMPORT.
 */
export const GET = handler({ auth: ["INSTITUTION_ADMIN", "INSTITUTION_ADMISSION_USER"] }, async ({ req, user }) => {
  const p = new URL(req.url).searchParams;
  const f = await exportAdmissionList(user, { runId: p.get("runId") ?? undefined, programId: p.get("programId") ?? undefined, source: p.get("source") ?? undefined, format: p.get("format") ?? undefined });
  return new NextResponse(f.body, { headers: { "Content-Type": f.contentType, "Content-Disposition": `attachment; filename="${f.filename}"` } });
});
