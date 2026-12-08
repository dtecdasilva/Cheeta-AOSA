import "server-only";
import { and, asc, eq, inArray, isNotNull } from "drizzle-orm";
import { z } from "zod";
import type { PublicUser } from "@/lib/auth/users";
import { getDb } from "@/server/db/client";
import { admissions, applicationInstitutions, applications, deliberationResults, deliberationRunRules, deliberationRuns, admissionRuleVersions, admissionRules, externalApplicants, institutions, parameters, programs, users } from "@/server/db/schema";
import { audit } from "@/server/audit/audit";
import { assertPermission } from "@/server/auth/access";
import { ForbiddenError } from "@/server/http/errors";
import { parseWith } from "@/server/http/validate";

/**
 * The approved Admission List as a hand-over file.
 *
 * Everything a published deliberation run admitted, from the platform and
 * from imported lists alike, in one fixed shape that another system (AORT,
 * or any registration or fee system) can read:
 *
 *   schema_version, institution, intake, source, application_id, person_ref, applicant_name, email, phone,
 *   program_code, program, choice_awarded, decision_version (the run number), rule_versions, approved_by,
 *   approved_at, admission_number, offer_status, admission_type, conditions, conditions_deadline,
 *   overridden, override_reason
 *
 * Only published runs appear: a run that hasn't been approved proposes, it
 * doesn't decide. A later run never rewrites an earlier one's rows, so the
 * file can be fetched again and compared.
 */

export const ADMISSION_LIST_SCHEMA_VERSION = "1";

const querySchema = z.object({
  runId: z.string().trim().max(100).optional(),
  programId: z.string().trim().max(100).optional(),
  source: z.enum(["AOSA", "IMPORT"]).optional(),
  format: z.enum(["csv", "json"]).default("csv"),
});

export interface AdmissionListRow {
  schema_version: string;
  institution: string;
  intake: string;
  source: "AOSA" | "IMPORT";
  application_id: string;
  person_ref: string;
  applicant_name: string;
  email: string;
  phone: string;
  program_code: string;
  program: string;
  choice_awarded: number;
  decision_version: number;
  rule_versions: string;
  approved_by: string;
  approved_at: string;
  admission_number: string;
  offer_status: string;
  admission_type: string;
  conditions: string;
  conditions_deadline: string;
  overridden: "yes" | "no";
  override_reason: string;
}

const COLUMNS: (keyof AdmissionListRow)[] = ["schema_version", "institution", "intake", "source", "application_id", "person_ref", "applicant_name", "email", "phone", "program_code", "program", "choice_awarded", "decision_version", "rule_versions", "approved_by", "approved_at", "admission_number", "offer_status", "admission_type", "conditions", "conditions_deadline", "overridden", "override_reason"];

export async function exportAdmissionList(user: PublicUser, input: Record<string, string | undefined>) {
  if (!user.institutionId) throw new ForbiddenError("This account isn't linked to an institution.");
  const institutionId = user.institutionId;
  const q = parseWith(querySchema, input);
  const db = getDb();
  await assertPermission(db, user, "DELIBERATION", "The admission list needs the \"Deliberation List\" permission.");

  const [inst] = await db.select({ name: institutions.name }).from(institutions).where(eq(institutions.id, institutionId)).limit(1);
  const runs = await db
    .select({ id: deliberationRuns.id, runNumber: deliberationRuns.runNumber, publishedAt: deliberationRuns.publishedAt, publishedBy: users.fullName })
    .from(deliberationRuns)
    .leftJoin(users, eq(users.id, deliberationRuns.publishedBy))
    .where(and(eq(deliberationRuns.institutionId, institutionId), eq(deliberationRuns.status, "PUBLISHED")));
  const runById = new Map(runs.map((r) => [r.id, r]));
  const runIds = q.runId ? runs.filter((r) => r.id === q.runId).map((r) => r.id) : runs.map((r) => r.id);

  // The rules each run applied, by name and version.
  const ruleRows = runIds.length
    ? await db
        .select({ runId: deliberationRunRules.deliberationRunId, rule: admissionRules.name, version: admissionRuleVersions.version })
        .from(deliberationRunRules)
        .innerJoin(admissionRuleVersions, eq(admissionRuleVersions.id, deliberationRunRules.ruleVersionId))
        .innerJoin(admissionRules, eq(admissionRules.id, admissionRuleVersions.ruleId))
        .where(inArray(deliberationRunRules.deliberationRunId, runIds))
        .orderBy(asc(admissionRules.name))
    : [];
  const rulesOf = (runId: string) => ruleRows.filter((r) => r.runId === runId).map((r) => `${r.rule} v${r.version}`).join("; ");

  const out: AdmissionListRow[] = [];
  const iso = (d: Date | null | undefined) => (d ? d.toISOString() : "");

  if (runIds.length && q.source !== "IMPORT") {
    const rows = await db
      .select({ a: admissions, res: deliberationResults, ai: applicationInstitutions, applicantId: applications.applicantId, year: parameters.label, name: users.fullName, email: users.email, phone: users.phone, code: programs.code, program: programs.name })
      .from(admissions)
      .innerJoin(deliberationResults, eq(deliberationResults.id, admissions.deliberationResultId))
      .innerJoin(applicationInstitutions, eq(applicationInstitutions.id, admissions.applicationInstitutionId))
      .innerJoin(applications, eq(applications.id, applicationInstitutions.applicationId))
      .leftJoin(parameters, eq(parameters.id, applications.academicYearId))
      .innerJoin(users, eq(users.id, applications.applicantId))
      .innerJoin(programs, eq(programs.id, admissions.programId))
      .where(and(eq(admissions.institutionId, institutionId), inArray(admissions.deliberationRunId, runIds), q.programId ? eq(admissions.programId, q.programId) : undefined))
      .orderBy(asc(users.fullName));
    for (const r of rows) {
      const run = runById.get(r.a.deliberationRunId!);
      if (!run) continue;
      out.push({
        schema_version: ADMISSION_LIST_SCHEMA_VERSION,
        institution: inst?.name ?? "",
        intake: r.year ?? "",
        source: "AOSA",
        application_id: r.ai.applicationNumber ?? r.ai.reference,
        person_ref: r.applicantId,
        applicant_name: r.name,
        email: r.email,
        phone: r.phone ?? "",
        program_code: r.code,
        program: r.program,
        choice_awarded: r.a.choice,
        decision_version: run.runNumber,
        rule_versions: rulesOf(run.id),
        approved_by: run.publishedBy ?? "",
        approved_at: iso(run.publishedAt),
        admission_number: r.a.admissionNumber ?? "",
        offer_status: r.a.status,
        admission_type: r.a.type,
        conditions: r.a.conditions ?? "",
        conditions_deadline: iso(r.a.conditionsDeadline),
        overridden: r.res.override ? "yes" : "no",
        override_reason: r.res.override?.reason ?? "",
      });
    }
  }

  if (runIds.length && q.source !== "AOSA") {
    const rows = await db
      .select({ res: deliberationResults, e: externalApplicants, code: programs.code, program: programs.name })
      .from(deliberationResults)
      .innerJoin(externalApplicants, eq(externalApplicants.id, deliberationResults.externalApplicantId))
      .innerJoin(programs, eq(programs.id, deliberationResults.programId))
      .where(and(inArray(deliberationResults.deliberationRunId, runIds), eq(deliberationResults.outcome, "ACCEPTED"), isNotNull(deliberationResults.externalApplicantId), q.programId ? eq(deliberationResults.programId, q.programId) : undefined))
      .orderBy(asc(externalApplicants.fullName));
    for (const r of rows) {
      const run = runById.get(r.res.deliberationRunId);
      if (!run) continue;
      out.push({
        schema_version: ADMISSION_LIST_SCHEMA_VERSION,
        institution: inst?.name ?? "",
        intake: r.e.intake ?? "",
        source: "IMPORT",
        application_id: r.e.reference,
        person_ref: r.e.personRef ?? "",
        applicant_name: r.e.fullName,
        email: r.e.email ?? "",
        phone: r.e.phone ?? "",
        program_code: r.code,
        program: r.program,
        choice_awarded: r.res.choice ?? 0,
        decision_version: run.runNumber,
        rule_versions: rulesOf(run.id),
        approved_by: run.publishedBy ?? "",
        approved_at: iso(run.publishedAt),
        admission_number: "",
        offer_status: "ADMITTED",
        admission_type: "FULL",
        conditions: "",
        conditions_deadline: "",
        overridden: r.res.override ? "yes" : "no",
        override_reason: r.res.override?.reason ?? "",
      });
    }
  }

  out.sort((a, b) => a.decision_version - b.decision_version || a.applicant_name.localeCompare(b.applicant_name));
  await audit(db, { action: "export", entityType: "deliberation", entityId: institutionId, institutionId, meta: { list: "admission", rows: out.length, runId: q.runId ?? null, format: q.format } });

  const stamp = new Date().toISOString().slice(0, 10);
  if (q.format === "json") {
    return { filename: `admission-list-${stamp}.json`, contentType: "application/json; charset=utf-8", body: JSON.stringify({ schemaVersion: ADMISSION_LIST_SCHEMA_VERSION, generatedAt: new Date().toISOString(), institution: { id: institutionId, name: inst?.name ?? "" }, count: out.length, admissions: out }, null, 2) };
  }
  const cell = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  const body = [COLUMNS.join(","), ...out.map((r) => COLUMNS.map((c) => cell(r[c])).join(","))].join("\r\n") + "\r\n";
  return { filename: `admission-list-${stamp}.csv`, contentType: "text/csv; charset=utf-8", body };
}
