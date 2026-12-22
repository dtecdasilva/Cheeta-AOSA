import "server-only";
import { and, asc, count, desc, eq, inArray, isNotNull, max, sql } from "drizzle-orm";
import { z } from "zod";
import { evaluate, inScope, needsEvidence, type Condition, type Criterion, type Outcome, type ProgramFacts, type RuleScope } from "@/lib/admission/rules";
import type { PublicUser } from "@/lib/auth/users";
import { getDb, type Executor } from "@/server/db/client";
import { admissionRuleVersions, admissionRules, admissions, applicationInstitutions, applications as applicationInstitutionsApplicant, deliberationResults, deliberationRunRules, deliberationRuns, departments, educationRecords, examinationRecords, examinationSittings, externalApplicants, faculties, programs, users } from "@/server/db/schema";
import { newId } from "@/server/db/ids";
import { audit } from "@/server/audit/audit";
import { assertPermission } from "@/server/auth/access";
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from "@/server/http/errors";
import { parseWith } from "@/server/http/validate";
import { loadCriteria, loadFacts } from "@/server/modules/admission/criteria";
import { loadApplicationInstitution } from "@/server/modules/applications/applications.queries";
import { transition } from "@/server/modules/applications/applications.workflow";
import { assertCanDeliberate, chargeNames } from "./deliberation.service";
import { createAdmission } from "./admissions.service";

/**
 * The Deliberation Engine. It takes the institution's Deliberation List
 * (applications it has acknowledged) and works through it in stages:
 *
 *   1. General conditions: what every applicant must meet whatever they
 *      applied for: examination results recorded, education recorded, and
 *      every active admission rule that applies to all programs.
 *   2. First choice: those who passed stage 1 are tested against their
 *      first program's requirements (the program is open, and every active
 *      rule that applies to it). Those who meet them compete for its
 *      places, best first by the ranking criterion chosen for the run, then
 *      by date of submission.
 *   3. Second choice, for those not placed at stage 2.
 *   4. Third choice, for those placed at neither.
 *   5. The report: counts at each stage, each program's places and who
 *      filled them, and every applicant's result with every reason.
 *
 * A program's places are its available spaces less the places already
 * offered (by an earlier published run, or by hand). Nothing is
 * hard-coded: the rules are the institution's, the criteria come from the
 * platform's configuration (src/lib/admission/rules.ts).
 *
 * A run records why each applicant passed or failed, which rule versions
 * it applied, and its report, and is never changed afterwards. Rerunning
 * makes a new run. A run proposes; publishing it makes the offers.
 */

type RuleVersionRow = typeof admissionRuleVersions.$inferSelect & { ruleName: string };

function institutionOf(user: PublicUser): string {
  if (!user.institutionId) throw new ForbiddenError("This account isn't linked to an institution.");
  return user.institutionId;
}

const assertAccess = (db: Executor, user: PublicUser) => assertPermission(db, user, "DELIBERATION", "Deliberation needs the \"Deliberation List\" permission.");

/** True if a condition tree tests the program (faculty, department or specialty) rather than only the applicant. */
function testsProgram(c: Condition): boolean {
  if (c.type === "FACULTY" || c.type === "DEPARTMENT" || c.type === "SPECIALTY") return true;
  return (c.children ?? []).some(testsProgram);
}

const emptyScope = (s: RuleScope) => s.facultyIds.length + s.departmentIds.length + s.programIds.length === 0;

/** A rule that applies to every program and tests only the applicant is a general condition; anything else is a program requirement. */
const isGeneral = (v: RuleVersionRow) => emptyScope(v.scope) && !testsProgram(v.condition);

/** A ranking value: a number as it is, a grade by its points. */
function meritOf(criterion: Criterion | undefined, value: unknown): number | null {
  if (!criterion || value === undefined || Array.isArray(value)) return null;
  if (criterion.kind === "grade") return criterion.grades?.find((g) => g.code === value)?.points ?? null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

interface RuleOutcome {
  ruleId: string;
  rule: string;
  version: number;
  pass: boolean;
  outcome: Outcome;
}

interface ChoiceReason {
  rank: number;
  programId: string;
  program: string;
  requirementsMet: boolean;
  checks: { label: string; pass: boolean; detail: string }[];
  rules: RuleOutcome[];
  /** Whether a place was available once the better-ranked applicants were placed. Null when the requirements weren't met. */
  placed: boolean | null;
  /** Place among those who met this program's requirements at this stage. */
  position: number | null;
  competing: number | null;
  /** The requirements weren't met only because evidence is missing, so the applicant is held for review rather than refused. */
  review?: boolean;
}

/** One applicant on the list being deliberated, from the platform or from an import: the same facts, the same stages. */
interface Candidate {
  /** The application's id for an AOSA applicant, the imported record's id for an imported one. */
  id: string;
  source: "AOSA" | "IMPORT";
  facts: Awaited<ReturnType<typeof loadFacts>>;
  /** Schools recorded; null when the source doesn't supply education records (not checked). */
  educationCount: number | null;
  merit: number | null;
  tieBreak: number | null;
  choices: { rank: number; programId: string; programName: string; facultyId: string; departmentId: string }[];
  submittedAt: Date | null;
}

const runSchema = z.object({
  /** A criterion key to rank by when places are short (a number or a grade); omitted ranks by date of submission. */
  rankBy: z.string().trim().max(200).optional(),
  /** A second criterion to separate applicants with the same ranking value, before date of submission. */
  thenBy: z.string().trim().max(200).optional(),
  notes: z.string().trim().max(1000).default(""),
  /** The active rules to apply in this run. Omitted: every active rule. */
  ruleIds: z.array(z.string().max(100)).max(500).optional(),
  /** Start from the applicants an earlier run admitted or held for review, instead of the whole list. */
  fromRunId: z.string().max(100).optional(),
  /** With fromRunId: also take applicants who weren't in that run at all (a new batch). */
  includeNew: z.boolean().default(false),
  /** A shortlist run narrows the pool without limiting by places; it can't be published. */
  shortlist: z.boolean().default(false),
});

/** Runs the deliberation and records it as a new run. */
export async function runDeliberation(user: PublicUser, input: unknown) {
  const institutionId = institutionOf(user);
  const v = parseWith(runSchema, input);
  const db = getDb();
  await assertAccess(db, user);
  await assertCanDeliberate(db, institutionId);

  const criteria = await loadCriteria(db);
  const rankCriterion = v.rankBy ? criteria.get(v.rankBy) : undefined;
  if (v.rankBy && (!rankCriterion || (rankCriterion.kind !== "number" && rankCriterion.kind !== "grade"))) throw new ValidationError({ rankBy: "Rank by a score, a count, points or a grade from the list." });

  // The active rules chosen for this run (every active rule when none were chosen), each at its current version.
  const activeRules = await db.select().from(admissionRules).where(and(eq(admissionRules.institutionId, institutionId), eq(admissionRules.status, "ACTIVE")));
  if (v.ruleIds && v.ruleIds.some((id) => !activeRules.some((r) => r.id === id))) throw new ValidationError({ ruleIds: "Choose only your own active rules." });
  const ruleRows = v.ruleIds ? activeRules.filter((r) => v.ruleIds!.includes(r.id)) : activeRules;
  const versions: RuleVersionRow[] = [];
  for (const r of ruleRows) {
    const [current] = await db.select().from(admissionRuleVersions).where(eq(admissionRuleVersions.ruleId, r.id)).orderBy(desc(admissionRuleVersions.version)).limit(1);
    if (current) versions.push({ ...current, ruleName: r.name });
  }
  const general = versions.filter(isGeneral);
  const programRules = versions.filter((x) => !isGeneral(x));

  // The institution's structure, for names and for places.
  const [progRows, facRows, depRows, offered] = await Promise.all([
    db.select().from(programs).where(eq(programs.institutionId, institutionId)),
    db.select({ id: faculties.id, name: faculties.name }).from(faculties).where(eq(faculties.institutionId, institutionId)),
    db.select({ id: departments.id, name: departments.name }).from(departments).where(eq(departments.institutionId, institutionId)),
    db
      .select({ programId: admissions.programId, n: count() })
      .from(admissions)
      .innerJoin(applicationInstitutions, eq(applicationInstitutions.id, admissions.applicationInstitutionId))
      .where(and(eq(applicationInstitutions.institutionId, institutionId), inArray(admissions.status, ["OFFERED", "ACCEPTED"]), inArray(applicationInstitutions.status, ["ACCEPTED", "A_ACKNOWLEDGED"])))
      .groupBy(admissions.programId),
  ]);
  const names = new Map<string, string>([...progRows, ...facRows, ...depRows].map((x) => [x.id, x.name]));
  const nameOf = (id: string) => names.get(id) ?? id;
  // Places already taken by imported applicants a published run admitted (they have no admission record on the platform).
  const importedOffered = await db
    .select({ programId: deliberationResults.programId, n: count() })
    .from(deliberationResults)
    .innerJoin(deliberationRuns, eq(deliberationRuns.id, deliberationResults.deliberationRunId))
    .where(and(eq(deliberationRuns.institutionId, institutionId), eq(deliberationRuns.status, "PUBLISHED"), eq(deliberationResults.outcome, "ACCEPTED"), isNotNull(deliberationResults.externalApplicantId)))
    .groupBy(deliberationResults.programId);
  const taken = (programId: string) => Number(offered.find((o) => o.programId === programId)?.n ?? 0) + Number(importedOffered.find((o) => o.programId === programId)?.n ?? 0);
  const realCapacity = new Map(progRows.map((p) => [p.id, Math.max(0, p.availableSpaces - taken(p.id))]));
  // A shortlist run isn't limited by places: it only narrows the pool for the next run.
  const capacity = v.shortlist ? new Map(progRows.map((p) => [p.id, 1_000_000])) : realCapacity;
  const remaining = new Map(capacity);

  // The Deliberation List: the platform's acknowledged applications and the imported applicants, each with the facts the rules test.
  const onList = await db
    .select({ id: applicationInstitutions.id, applicantId: applicationInstitutionsApplicant.applicantId })
    .from(applicationInstitutions)
    .innerJoin(applicationInstitutionsApplicant, eq(applicationInstitutionsApplicant.id, applicationInstitutions.applicationId))
    .where(and(eq(applicationInstitutions.institutionId, institutionId), eq(applicationInstitutions.status, "I_ACKNOWLEDGED")));
  const imported = await db.select().from(externalApplicants).where(and(eq(externalApplicants.institutionId, institutionId), eq(externalApplicants.status, "LISTED")));
  const importedUnpaid = imported.filter((e) => !e.feeVerified);
  let importedListed = imported.filter((e) => e.feeVerified);
  if (!onList.length && !importedListed.length) throw new ConflictError(importedUnpaid.length ? `Nothing to deliberate: the ${importedUnpaid.length} imported applicant${importedUnpaid.length === 1 ? " is" : "s are"} waiting for application-fee verification.` : "The deliberation list is empty: acknowledge applications or import a list first.");
  // Applicants still waiting for examination results are held out of the run, not failed: they can be deliberated once the results are in.
  const waitingRows = onList.length
    ? await db
        .selectDistinct({ userId: examinationRecords.userId })
        .from(examinationRecords)
        .innerJoin(examinationSittings, eq(examinationSittings.examinationRecordId, examinationRecords.id))
        .where(and(inArray(examinationRecords.userId, onList.map((r) => r.applicantId)), eq(examinationSittings.resultsStatus, "PENDING")))
    : [];
  const waiting = new Set(waitingRows.map((w) => w.userId));
  const held = onList.filter((r) => waiting.has(r.applicantId));
  let listed = onList.filter((r) => !waiting.has(r.applicantId));
  // A staged run starts from an earlier run's applicants (and, for a new batch, anyone that run didn't see).
  let fromRun: typeof deliberationRuns.$inferSelect | undefined;
  let pool = { survivors: 0, newBatch: 0 };
  if (v.includeNew && !v.fromRunId) throw new ValidationError({ includeNew: "Choose the run to continue from first." });
  if (v.fromRunId) {
    [fromRun] = await db.select().from(deliberationRuns).where(and(eq(deliberationRuns.id, v.fromRunId), eq(deliberationRuns.institutionId, institutionId))).limit(1);
    if (!fromRun) throw new ValidationError({ fromRunId: "Choose one of your own runs." });
    if (fromRun.status === "PUBLISHED") throw new ValidationError({ fromRunId: "That run has been published; its applicants have been offered places. Continue from a run that wasn't." });
    const prior = await db.select({ app: deliberationResults.applicationInstitutionId, ext: deliberationResults.externalApplicantId, outcome: deliberationResults.outcome }).from(deliberationResults).where(eq(deliberationResults.deliberationRunId, fromRun.id));
    const seen = new Set(prior.map((r) => (r.app ?? r.ext)!));
    const keepers = new Set(prior.filter((r) => r.outcome !== "UNSUCCESSFUL").map((r) => (r.app ?? r.ext)!));
    const keep = (id: string) => keepers.has(id) || (v.includeNew && !seen.has(id));
    listed = listed.filter((r) => keep(r.id));
    importedListed = importedListed.filter((e) => keep(e.id));
    const all = [...listed.map((r) => r.id), ...importedListed.map((e) => e.id)];
    pool = { survivors: all.filter((id) => keepers.has(id)).length, newBatch: all.filter((id) => !seen.has(id)).length };
    if (!all.length) throw new ConflictError(v.includeNew ? `Nobody is left to deliberate: run ${fromRun.runNumber} has no applicants still in, and there is no new batch.` : `Nobody is left to deliberate from run ${fromRun.runNumber}.`);
  }
  if (!listed.length && !importedListed.length) throw new ConflictError(`Every application on the list is waiting for examination results (${held.length}). They can be deliberated once the results are in.`);
  const tieCriterion = v.thenBy ? criteria.get(v.thenBy) : undefined;
  if (v.thenBy && (!tieCriterion || (tieCriterion.kind !== "number" && tieCriterion.kind !== "grade"))) throw new ValidationError({ thenBy: "Break ties by a score, a count, points or a grade from the list." });
  const apps: Candidate[] = [];
  for (const row of listed) {
    const app = await loadApplicationInstitution(db, row.id);
    const facts = await loadFacts(db, app.application.applicantId, criteria);
    const [{ n }] = await db.select({ n: count() }).from(educationRecords).where(eq(educationRecords.userId, app.application.applicantId));
    apps.push({
      id: app.id,
      source: "AOSA",
      facts,
      educationCount: Number(n),
      merit: v.rankBy ? meritOf(rankCriterion, facts[v.rankBy]) : null,
      tieBreak: v.thenBy ? meritOf(tieCriterion, facts[v.thenBy]) : null,
      choices: app.choices.map((c) => ({ rank: c.rank, programId: c.programId, programName: c.programName, facultyId: c.facultyId, departmentId: c.departmentId })),
      submittedAt: app.submittedAt ?? null,
    });
  }
  for (const e of importedListed) {
    const facts = e.facts as Candidate["facts"];
    apps.push({
      id: e.id,
      source: "IMPORT",
      facts,
      educationCount: null,
      merit: v.rankBy ? meritOf(rankCriterion, facts[v.rankBy]) : null,
      tieBreak: v.thenBy ? meritOf(tieCriterion, facts[v.thenBy]) : null,
      choices: [...e.choices]
        .sort((a, b) => a.rank - b.rank)
        .flatMap((c) => {
          const p = progRows.find((x) => x.id === c.programId);
          return p ? [{ rank: c.rank, programId: p.id, programName: p.name, facultyId: p.facultyId, departmentId: p.departmentId }] : [];
        }),
      submittedAt: e.submittedAt ?? e.createdAt,
    });
  }

  const ruleOutcome = (rv: RuleVersionRow, facts: Candidate["facts"], program: ProgramFacts): RuleOutcome => {
    const outcome = evaluate(rv.condition, facts, program, criteria, nameOf);
    return { ruleId: rv.ruleId, rule: rv.ruleName, version: rv.version, pass: outcome.pass, outcome };
  };
  const programOf = (c: Candidate["choices"][number]): ProgramFacts => ({ programId: c.programId, facultyId: c.facultyId, departmentId: c.departmentId });

  // Stage 1: general conditions. Missing evidence (no results, nothing given for a tested detail) holds the applicant for review rather than failing them.
  type General = { pass: boolean; review: boolean; checks: ChoiceReason["checks"]; rules: RuleOutcome[] };
  const state = new Map<string, { general: General; choices: ChoiceReason[]; placed: { rank: number; programId: string } | null; review: boolean }>();
  for (const a of apps) {
    const examResults = Object.keys(a.facts).some((k) => k.startsWith("exam:") && k.endsWith(":passes"));
    const checks = [
      { label: "Examination results", pass: examResults, detail: examResults ? "Results recorded" : "No examination results recorded" },
      a.educationCount === null
        ? { label: "Education", pass: true, detail: "Not supplied by the source (not checked)" }
        : { label: "Education", pass: a.educationCount > 0, detail: a.educationCount ? `${a.educationCount} school${a.educationCount === 1 ? "" : "s"} recorded` : "No education recorded" },
    ];
    const first = a.choices[0];
    const rules = general.map((rv) => ruleOutcome(rv, a.facts, first ? programOf(first) : { programId: "", facultyId: "", departmentId: "" }));
    const pass = checks.every((c) => c.pass) && rules.every((r) => r.pass);
    // Both checks are about evidence being there; a rule counts as waiting on evidence only if it could still come out differently.
    const review = !pass && rules.every((r) => r.pass || needsEvidence(r.outcome));
    state.set(a.id, { general: { pass, review, checks, rules }, choices: [], placed: null, review: review });
  }

  // Stages 2 to 4: each choice in turn, for those not yet placed or held for review.
  for (const rank of [1, 2, 3]) {
    const contenders: { a: Candidate; reason: ChoiceReason }[] = [];
    for (const a of apps) {
      const st = state.get(a.id)!;
      if (!st.general.pass || st.placed || st.review) continue;
      const choice = a.choices.find((c) => c.rank === rank);
      if (!choice) continue;
      const program = progRows.find((p) => p.id === choice.programId);
      const checks = [
        { label: "Program open", pass: program?.status === "ACTIVE", detail: program?.status === "ACTIVE" ? "Accepting students" : "The program is no longer offered" },
        { label: "Places", pass: (capacity.get(choice.programId) ?? 0) > 0, detail: v.shortlist ? "Places aren't limited in a shortlist run" : `${capacity.get(choice.programId) ?? 0} place${capacity.get(choice.programId) === 1 ? "" : "s"} this run` },
      ];
      const pf = programOf(choice);
      const rules = programRules.filter((rv) => inScope(rv.scope, pf)).map((rv) => ruleOutcome(rv, a.facts, pf));
      const requirementsMet = checks.every((c) => c.pass) && rules.every((r) => r.pass);
      // Only the rules failed, and only for lack of evidence: hold the applicant, so a lower choice isn't given in place of one that evidence might still win.
      const review = !requirementsMet && checks.every((c) => c.pass) && rules.every((r) => r.pass || needsEvidence(r.outcome));
      const reason: ChoiceReason = { rank, programId: choice.programId, program: choice.programName, requirementsMet, checks, rules, placed: null, position: null, competing: null, review: review || undefined };
      st.choices.push(reason);
      if (review) st.review = true;
      if (requirementsMet) contenders.push({ a, reason });
    }
    // Best first: ranking criterion (highest first, unknown last), then the tie-break, then who submitted first.
    contenders.sort((x, y) => {
      const mx = x.a.merit ?? -Infinity;
      const my = y.a.merit ?? -Infinity;
      if (mx !== my) return my - mx;
      const tx = x.a.tieBreak ?? -Infinity;
      const ty = y.a.tieBreak ?? -Infinity;
      if (tx !== ty) return ty - tx;
      return (x.a.submittedAt?.getTime() ?? 0) - (y.a.submittedAt?.getTime() ?? 0);
    });
    const byProgram = new Map<string, typeof contenders>();
    for (const c of contenders) byProgram.set(c.reason.programId, [...(byProgram.get(c.reason.programId) ?? []), c]);
    for (const [programId, list] of byProgram) {
      list.forEach((c, i) => {
        c.reason.position = i + 1;
        c.reason.competing = list.length;
        const left = remaining.get(programId) ?? 0;
        c.reason.placed = left > 0;
        if (left > 0) {
          remaining.set(programId, left - 1);
          state.get(c.a.id)!.placed = { rank, programId };
        }
      });
    }
  }

  // Record the run, its rules, every result and the report, in one go.
  const runId = newId("drun");
  const results = apps.map((a) => {
    const st = state.get(a.id)!;
    const placed = st.placed;
    const inReview = !placed && st.review;
    const missingLines = [
      ...st.general.checks.filter((c) => !c.pass).map((c) => c.detail),
      ...st.general.rules.filter((r) => !r.pass).map((r) => `${r.rule}: evidence missing`),
      ...st.choices.filter((c) => c.review).flatMap((c) => c.rules.filter((r) => !r.pass && needsEvidence(r.outcome)).map((r) => `choice ${c.rank} ${c.program}, ${r.rule}: evidence missing`)),
    ];
    const note = placed
      ? v.shortlist
        ? `Shortlisted for ${nameOf(placed.programId)} (choice ${placed.rank}).`
        : `Admitted to ${nameOf(placed.programId)} (choice ${placed.rank}).`
      : inReview
      ? `Needs review: ${missingLines.join("; ") || "evidence is missing"}. Not admitted or refused until it is supplied.`
      : !st.general.pass
      ? `Did not meet the general conditions: ${[...st.general.checks.filter((c) => !c.pass).map((c) => c.label), ...st.general.rules.filter((r) => !r.pass).map((r) => r.rule)].join(", ")}.`
      : st.choices.length === 0
      ? "No program choices."
      : `Not admitted: ${st.choices.map((c) => `choice ${c.rank}, ${c.program}: ${c.requirementsMet ? `requirements met, no place left (ranked ${c.position} of ${c.competing})` : "requirements not met"}`).join("; ")}.`;
    return {
      id: newId("dres"),
      deliberationRunId: runId,
      applicationInstitutionId: a.source === "AOSA" ? a.id : null,
      externalApplicantId: a.source === "IMPORT" ? a.id : null,
      outcome: placed ? ("ACCEPTED" as const) : inReview ? ("REVIEW" as const) : ("UNSUCCESSFUL" as const),
      choice: placed?.rank ?? null,
      programId: placed?.programId ?? null,
      note,
      failedAt: placed ? null : inReview ? "REVIEW" : st.general.pass ? "CHOICES" : "GENERAL",
      merit: a.merit,
      reasons: { general: st.general, choices: st.choices } as Record<string, unknown>,
    };
  });
  const idOf = (r: (typeof results)[number]) => (r.applicationInstitutionId ?? r.externalApplicantId)!;
  const ids = (rank: number) => results.filter((r) => r.choice === rank).map(idOf);
  // Applicants who met a program's requirements but found no place, best first: the program's waiting list, kept as it stood.
  const waitingFor = (programId: string) =>
    apps
      .map((a) => ({ a, reason: state.get(a.id)!.choices.find((c) => c.programId === programId && c.requirementsMet && c.placed === false) }))
      .filter((x) => x.reason && !state.get(x.a.id)!.placed)
      .sort((x, y) => (x.reason!.position ?? 0) - (y.reason!.position ?? 0))
      .map((x) => ({ id: x.a.id, position: x.reason!.position, rank: x.reason!.rank }));
  const programReport = progRows
    .filter((p) => realCapacity.get(p.id) || results.some((r) => r.programId === p.id) || [...state.values()].some((s) => s.choices.some((c) => c.programId === p.id)))
    .map((p) => {
      const metRequirements = [...state.values()].filter((s) => s.choices.some((c) => c.programId === p.id && c.requirementsMet)).length;
      const places = realCapacity.get(p.id) ?? 0;
      return {
        programId: p.id,
        program: p.name,
        faculty: nameOf(p.facultyId),
        department: nameOf(p.departmentId),
        places,
        admitted: results.filter((r) => r.programId === p.id).length,
        byChoice: [1, 2, 3].map((rank) => results.filter((r) => r.programId === p.id && r.choice === rank).length),
        applied: [...state.values()].filter((s) => s.choices.some((c) => c.programId === p.id)).length,
        metRequirements,
        /** More applicants met the requirements at their stage than there were places. */
        oversubscribed: waitingFor(p.id).length > 0,
        shortBy: waitingFor(p.id).length,
        waitingList: waitingFor(p.id),
      };
    });
  const summary = {
    listed: apps.length,
    imported: apps.filter((a) => a.source === "IMPORT").length,
    held: { total: held.length, applications: held.map((h) => h.id) },
    unpaidImported: importedUnpaid.length,
    passedGeneral: [...state.values()].filter((s) => s.general.pass).length,
    failedGeneral: [...state.values()].filter((s) => !s.general.pass && !s.general.review).length,
    admitted: { total: results.filter((r) => r.outcome === "ACCEPTED").length, firstChoice: ids(1).length, secondChoice: ids(2).length, thirdChoice: ids(3).length },
    unsuccessful: results.filter((r) => r.outcome === "UNSUCCESSFUL").length,
    review: results.filter((r) => r.outcome === "REVIEW").length,
    overrides: [] as { applicationId: string; outcome: string; by: string; at: string; reason: string }[],
    stage: { shortlist: v.shortlist, fromRun: fromRun?.runNumber ?? null, includeNew: v.includeNew, pool },
    rankBy: v.rankBy ? { key: v.rankBy, label: rankCriterion!.label } : null,
    thenBy: v.thenBy ? { key: v.thenBy, label: tieCriterion!.label } : null,
    rules: versions.map((x) => ({ ruleId: x.ruleId, rule: x.ruleName, version: x.version, kind: isGeneral(x) ? "GENERAL" : "PROGRAM" })),
    programs: programReport,
  };

  await db.transaction(async (tx) => {
    const [{ last }] = await tx.select({ last: max(deliberationRuns.runNumber) }).from(deliberationRuns).where(eq(deliberationRuns.institutionId, institutionId));
    await tx.insert(deliberationRuns).values({
      id: runId,
      institutionId,
      runNumber: (last ?? 0) + 1,
      status: "COMPLETED",
      notes: v.notes,
      rankBy: v.rankBy ?? null,
      shortlist: v.shortlist,
      fromRunId: fromRun?.id ?? null,
      includeNew: v.includeNew,
      results: { accepted: results.filter((r) => r.outcome === "ACCEPTED").map(idOf), unsuccessful: results.filter((r) => r.outcome === "UNSUCCESSFUL").map(idOf), review: results.filter((r) => r.outcome === "REVIEW").map(idOf), firstChoice: ids(1), secondChoice: ids(2), thirdChoice: ids(3) },
      summary,
      runBy: user.id,
    });
    if (versions.length) await tx.insert(deliberationRunRules).values(versions.map((x) => ({ deliberationRunId: runId, ruleVersionId: x.id, kind: isGeneral(x) ? ("GENERAL" as const) : ("PROGRAM" as const) })));
    await tx.insert(deliberationResults).values(results);
    await audit(tx, { action: "run", entityType: "deliberation", entityId: runId, institutionId, meta: { listed: summary.listed, imported: summary.imported, admitted: summary.admitted.total, review: summary.review, rankBy: v.rankBy ?? null, rules: summary.rules.map((r) => `${r.rule} v${r.version}`) } });
  });
  return getRun(user, runId);
}

/** Every run, newest first, without the per-applicant detail. */
export async function listRuns(user: PublicUser) {
  const db = getDb();
  await assertAccess(db, user);
  const runs = await db.select().from(deliberationRuns).where(eq(deliberationRuns.institutionId, institutionOf(user))).orderBy(desc(deliberationRuns.runNumber), desc(deliberationRuns.createdAt));
  const latest = runs[0]?.id;
  return runs.map((r) => ({ id: r.id, runNumber: r.runNumber, status: r.status, notes: r.notes, summary: r.summary, runBy: r.runBy, createdAt: r.createdAt, publishedAt: r.publishedAt, latest: r.id === latest }));
}

/** One run with its report and every applicant's result and reasons, as recorded. */
export async function getRun(user: PublicUser, id: string) {
  const db = getDb();
  await assertAccess(db, user);
  const [run] = await db.select().from(deliberationRuns).where(and(eq(deliberationRuns.id, id), eq(deliberationRuns.institutionId, institutionOf(user)))).limit(1);
  if (!run) throw new NotFoundError("Deliberation run");
  const [rows, [newer], [runner]] = await Promise.all([
    db
      .select({
        r: deliberationResults,
        reference: applicationInstitutions.reference,
        applicationNumber: applicationInstitutions.applicationNumber,
        status: applicationInstitutions.status,
        applicant: users.fullName,
        externalName: externalApplicants.fullName,
        externalReference: externalApplicants.reference,
        externalStatus: externalApplicants.status,
        program: programs.name,
      })
      .from(deliberationResults)
      .leftJoin(applicationInstitutions, eq(applicationInstitutions.id, deliberationResults.applicationInstitutionId))
      .leftJoin(applicationInstitutionsApplicant, eq(applicationInstitutionsApplicant.id, applicationInstitutions.applicationId))
      .leftJoin(users, eq(users.id, applicationInstitutionsApplicant.applicantId))
      .leftJoin(externalApplicants, eq(externalApplicants.id, deliberationResults.externalApplicantId))
      .leftJoin(programs, eq(programs.id, deliberationResults.programId))
      .where(eq(deliberationResults.deliberationRunId, run.id))
      .orderBy(asc(deliberationResults.outcome), asc(sql`coalesce(${users.fullName}, ${externalApplicants.fullName})`)),
    db.select({ id: deliberationRuns.id }).from(deliberationRuns).where(and(eq(deliberationRuns.institutionId, run.institutionId), eq(deliberationRuns.runNumber, run.runNumber + 1))).limit(1),
    run.runBy ? db.select({ name: users.fullName }).from(users).where(eq(users.id, run.runBy)).limit(1) : Promise.resolve([]),
  ]);
  const [from] = run.fromRunId ? await db.select({ n: deliberationRuns.runNumber }).from(deliberationRuns).where(eq(deliberationRuns.id, run.fromRunId)).limit(1) : [];
  const fromRunNumber = from?.n ?? null;
  return {
    id: run.id,
    runNumber: run.runNumber,
    status: run.status,
    notes: run.notes,
    rankBy: run.rankBy,
    runBy: runner?.name ?? null,
    createdAt: run.createdAt,
    publishedAt: run.publishedAt,
    latest: !newer,
    shortlist: run.shortlist,
    fromRunNumber,
    includeNew: run.includeNew,
    canPublish: run.status === "COMPLETED" && !newer && !run.shortlist,
    canOverride: run.status === "COMPLETED" && !newer && !run.shortlist && user.role === "INSTITUTION_ADMIN",
    report: run.summary,
    results: rows.map(({ r, ...x }) => ({
      id: r.id,
      /** AOSA: an application on the platform. IMPORT: an applicant from an imported list. */
      source: r.externalApplicantId ? ("IMPORT" as const) : ("AOSA" as const),
      applicationId: r.applicationInstitutionId,
      externalId: r.externalApplicantId,
      applicationNumber: x.applicationNumber ?? x.reference ?? x.externalReference ?? "",
      applicant: x.applicant ?? x.externalName ?? "",
      currentStatus: x.status ?? x.externalStatus ?? null,
      outcome: r.outcome,
      choice: r.choice,
      programId: r.programId,
      program: x.program,
      failedAt: r.failedAt,
      merit: r.merit,
      note: r.note,
      reasons: r.reasons,
      override: r.override ?? null,
    })),
  };
}

const OUTCOME_LABEL = { ACCEPTED: "Admitted", UNSUCCESSFUL: "Not admitted", REVIEW: "Needs review" } as const;

/** The report as a spreadsheet: one line per applicant, with the outcome and why. */
export async function runCsv(user: PublicUser, id: string) {
  const run = await getRun(user, id);
  const cell = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  const waitingPosition = new Map<string, number>();
  for (const p of ((run.report as { programs?: { waitingList?: { id: string; position: number | null }[] }[] } | null)?.programs ?? [])) for (const w of p.waitingList ?? []) if (w.position) waitingPosition.set(w.id, w.position);
  const lines = [["Application ID", "Source", "Applicant", "Outcome", "Choice", "Program", "Ranking value", "Stopped at", "Waiting list position", "Overridden by", "Override reason", "Reason"].map(cell).join(",")];
  for (const r of run.results)
    lines.push(
      [
        r.applicationNumber,
        r.source === "IMPORT" ? "Imported" : "AOSA",
        r.applicant,
        OUTCOME_LABEL[r.outcome],
        r.choice ?? "",
        r.program ?? "",
        r.merit ?? "",
        r.failedAt === "GENERAL" ? "General conditions" : r.failedAt === "CHOICES" ? "Program choices" : r.failedAt === "REVIEW" ? "Evidence missing" : "",
        waitingPosition.get(r.applicationId ?? r.externalId ?? "") ?? "",
        r.override?.byName ?? "",
        r.override?.reason ?? "",
        r.note,
      ]
        .map(cell)
        .join(",")
    );
  return { filename: `deliberation-run-${run.runNumber}.csv`, body: lines.join("\r\n") + "\r\n" };
}

/**
 * Makes the offers a run proposed: every admitted applicant still on the
 * Deliberation List is offered their place, with the run recorded on the
 * admission. Applicants imported from outside have no application on the
 * platform: they are marked admitted and appear on the Admission List
 * export, from which the receiving system takes them. Only the latest run
 * can be published, and only once; to change the outcome, rerun and
 * publish the new run.
 */
export async function publishRun(user: PublicUser, id: string) {
  const institutionId = institutionOf(user);
  const db = getDb();
  await assertAccess(db, user);
  const outcome = await db.transaction(async (tx) => {
    const subscription = await assertCanDeliberate(tx, institutionId);
    const [run] = await tx.select().from(deliberationRuns).where(and(eq(deliberationRuns.id, id), eq(deliberationRuns.institutionId, institutionId))).limit(1);
    if (!run) throw new NotFoundError("Deliberation run");
    if (run.status === "PUBLISHED") throw new ConflictError("This run has already been published.");
    if (run.shortlist) throw new ConflictError("A shortlist run can't be published. Continue from it with a final run, then publish that.");
    const [newer] = await tx.select({ id: deliberationRuns.id }).from(deliberationRuns).where(and(eq(deliberationRuns.institutionId, institutionId), eq(deliberationRuns.runNumber, run.runNumber + 1))).limit(1);
    if (newer) throw new ConflictError("A newer run has been made since. Publish the latest run.");
    const admitted = await tx.select().from(deliberationResults).where(and(eq(deliberationResults.deliberationRunId, run.id), eq(deliberationResults.outcome, "ACCEPTED")));
    let offered = 0;
    let exported = 0;
    const publishedAt = new Date();
    const skipped: string[] = [];
    for (const r of admitted) {
      if (r.externalApplicantId) {
        // Imported applicants: admitted on the list; only the export carries them on.
        await tx.update(externalApplicants).set({ status: "ADMITTED", updatedAt: publishedAt }).where(eq(externalApplicants.id, r.externalApplicantId));
        exported++;
        continue;
      }
      const app = await loadApplicationInstitution(tx, r.applicationInstitutionId!);
      // Decided by hand since the run was made: left as it is.
      if (app.status !== "I_ACKNOWLEDGED") {
        skipped.push(app.applicationNumber ?? app.reference);
        continue;
      }
      await chargeNames(tx, institutionId, [app.id], subscription);
      await transition(tx, app, "ACCEPTED", "institution", { actorUserId: user.id, note: `Offered ${app.choices.find((c) => c.programId === r.programId)?.programName ?? "a place"} (choice ${r.choice}) by deliberation run ${run.runNumber}.` });
      // The Admission List entry: program, institution, application, run and result, date and status.
      await createAdmission(tx, { run, result: r, institutionId, admittedBy: user.id, at: publishedAt });
      offered++;
    }
    await tx.update(deliberationRuns).set({ status: "PUBLISHED", publishedAt, publishedBy: user.id }).where(eq(deliberationRuns.id, run.id));
    await audit(tx, { action: "publish", entityType: "deliberation", entityId: run.id, institutionId, meta: { offered, exported, skipped } });
    return { offered, exported, skipped };
  });
  return { ...(await getRun(user, id)), published: outcome };
}

// ---------------------------------------------------------------------------
// Overrides
// ---------------------------------------------------------------------------

const overrideSchema = z.object({
  outcome: z.enum(["ACCEPTED", "UNSUCCESSFUL"]),
  /** For ACCEPTED: which of the applicant's own programs to admit them to. */
  programId: z.string().trim().min(1).optional(),
  reason: z.string().trim().min(10, "Give the reason in at least a sentence (10 characters).").max(1000),
  /** Admit even though the program has no place left in this run. */
  allowOverCapacity: z.boolean().default(false),
});

/** Brings the run's lists and counts into line with its results after an override; the report's per-applicant reasons are left as they were. */
async function refreshRun(tx: Executor, runId: string) {
  const [run] = await tx.select().from(deliberationRuns).where(eq(deliberationRuns.id, runId)).limit(1);
  const rows = await tx.select().from(deliberationResults).where(eq(deliberationResults.deliberationRunId, runId));
  const idOf = (r: (typeof rows)[number]) => (r.applicationInstitutionId ?? r.externalApplicantId)!;
  const by = (rank: number) => rows.filter((r) => r.choice === rank && r.outcome === "ACCEPTED").map(idOf);
  const summary = { ...((run.summary ?? {}) as Record<string, unknown>) } as Record<string, unknown> & { programs?: { programId: string; admitted: number; byChoice: number[] }[]; overrides?: unknown[] };
  summary.admitted = { total: rows.filter((r) => r.outcome === "ACCEPTED").length, firstChoice: by(1).length, secondChoice: by(2).length, thirdChoice: by(3).length };
  summary.unsuccessful = rows.filter((r) => r.outcome === "UNSUCCESSFUL").length;
  summary.review = rows.filter((r) => r.outcome === "REVIEW").length;
  summary.overrides = rows.filter((r) => r.override).map((r) => ({ applicationId: idOf(r), outcome: r.outcome, by: r.override!.byName, at: r.override!.at, reason: r.override!.reason }));
  summary.programs = (summary.programs ?? []).map((p) => ({ ...p, admitted: rows.filter((r) => r.programId === p.programId && r.outcome === "ACCEPTED").length, byChoice: [1, 2, 3].map((rank) => rows.filter((r) => r.programId === p.programId && r.choice === rank && r.outcome === "ACCEPTED").length) }));
  await tx
    .update(deliberationRuns)
    .set({
      summary,
      results: { accepted: rows.filter((r) => r.outcome === "ACCEPTED").map(idOf), unsuccessful: rows.filter((r) => r.outcome === "UNSUCCESSFUL").map(idOf), review: rows.filter((r) => r.outcome === "REVIEW").map(idOf), firstChoice: by(1), secondChoice: by(2), thirdChoice: by(3) },
      updatedAt: new Date(),
    })
    .where(eq(deliberationRuns.id, runId));
}

async function loadOverridable(tx: Executor, user: PublicUser, runId: string, resultId: string) {
  const institutionId = institutionOf(user);
  if (user.role !== "INSTITUTION_ADMIN") throw new ForbiddenError("Only an institution administrator can override a deliberation result.");
  await assertAccess(tx, user);
  const [run] = await tx.select().from(deliberationRuns).where(and(eq(deliberationRuns.id, runId), eq(deliberationRuns.institutionId, institutionId))).limit(1);
  if (!run) throw new NotFoundError("Deliberation run");
  if (run.status !== "COMPLETED") throw new ConflictError("A published run can't be changed. Make a new run, then override in that one.");
  const [newer] = await tx.select({ id: deliberationRuns.id }).from(deliberationRuns).where(and(eq(deliberationRuns.institutionId, institutionId), eq(deliberationRuns.runNumber, run.runNumber + 1))).limit(1);
  if (newer) throw new ConflictError("A newer run has been made since. Override in the latest run.");
  const [result] = await tx.select().from(deliberationResults).where(and(eq(deliberationResults.id, resultId), eq(deliberationResults.deliberationRunId, run.id))).limit(1);
  if (!result) throw new NotFoundError("Deliberation result");
  return { run, result, institutionId };
}

/**
 * An authorised change of one applicant's outcome before the run is published, with the reason, who made it and when.
 * What the run said is kept inside the override, and the change can be taken back. The applicant can only be admitted
 * to a program they applied for.
 */
export async function overrideResult(user: PublicUser, runId: string, resultId: string, input: unknown) {
  const v = parseWith(overrideSchema, input);
  const db = getDb();
  await db.transaction(async (tx) => {
    const { run, result, institutionId } = await loadOverridable(tx, user, runId, resultId);
    if (v.outcome === "ACCEPTED" && !v.programId) throw new ValidationError({ programId: "Choose the program to admit the applicant to." });
    if (v.outcome === result.outcome && (v.outcome !== "ACCEPTED" || v.programId === result.programId)) throw new ConflictError("The result already says this.");

    let choice: number | null = null;
    let overCapacity = false;
    if (v.outcome === "ACCEPTED") {
      let choices: { rank: number; programId: string }[];
      if (result.externalApplicantId) {
        const [e] = await tx.select({ choices: externalApplicants.choices }).from(externalApplicants).where(eq(externalApplicants.id, result.externalApplicantId)).limit(1);
        choices = e?.choices ?? [];
      } else {
        choices = (await loadApplicationInstitution(tx, result.applicationInstitutionId!)).choices;
      }
      const picked = choices.find((c) => c.programId === v.programId);
      if (!picked) throw new ValidationError({ programId: "The applicant didn't apply for this program. Choose one of their choices." });
      choice = picked.rank;
      const [prog] = await tx.select().from(programs).where(and(eq(programs.id, v.programId!), eq(programs.institutionId, institutionId))).limit(1);
      if (!prog) throw new NotFoundError("Program");
      // Places left: its spaces, less offers already made, less others this run has admitted to it.
      const [{ made }] = await tx
        .select({ made: count() })
        .from(admissions)
        .where(and(eq(admissions.programId, prog.id), eq(admissions.institutionId, institutionId), inArray(admissions.status, ["OFFERED", "ACCEPTED"])));
      const [{ importedMade }] = await tx
        .select({ importedMade: count() })
        .from(deliberationResults)
        .innerJoin(deliberationRuns, eq(deliberationRuns.id, deliberationResults.deliberationRunId))
        .where(and(eq(deliberationRuns.institutionId, institutionId), eq(deliberationRuns.status, "PUBLISHED"), eq(deliberationResults.programId, prog.id), eq(deliberationResults.outcome, "ACCEPTED"), isNotNull(deliberationResults.externalApplicantId)));
      const [{ inRun }] = await tx
        .select({ inRun: count() })
        .from(deliberationResults)
        .where(and(eq(deliberationResults.deliberationRunId, run.id), eq(deliberationResults.programId, prog.id), eq(deliberationResults.outcome, "ACCEPTED")));
      const left = prog.availableSpaces - Number(made) - Number(importedMade) - Number(inRun) + (result.outcome === "ACCEPTED" && result.programId === prog.id ? 1 : 0);
      if (left <= 0) {
        if (!v.allowOverCapacity) throw new ConflictError(`${prog.name} has no place left in this run. Tick "admit even though there's no place" to go over its places.`);
        overCapacity = true;
      }
    }

    const at = new Date();
    const [by] = await tx.select({ name: users.fullName }).from(users).where(eq(users.id, user.id)).limit(1);
    const original = result.override?.from ?? { outcome: result.outcome, programId: result.programId, choice: result.choice, note: result.note, failedAt: result.failedAt };
    const overrideRecord = { by: user.id, byName: by?.name ?? "", at: at.toISOString(), reason: v.reason, from: original, ...(overCapacity ? { overCapacity: true } : {}) };
    const programName = v.programId ? (await tx.select({ name: programs.name }).from(programs).where(eq(programs.id, v.programId)).limit(1))[0]?.name : null;
    await tx
      .update(deliberationResults)
      .set({
        outcome: v.outcome,
        programId: v.outcome === "ACCEPTED" ? v.programId! : null,
        choice,
        failedAt: v.outcome === "ACCEPTED" ? null : "OVERRIDE",
        note: v.outcome === "ACCEPTED" ? `Admitted to ${programName} (choice ${choice}) by override: ${v.reason}` : `Not admitted, by override: ${v.reason}`,
        override: overrideRecord,
      })
      .where(eq(deliberationResults.id, result.id));
    await refreshRun(tx, run.id);
    await audit(tx, { action: "override", entityType: "deliberation", entityId: run.id, institutionId, before: { outcome: original.outcome, programId: original.programId }, after: { outcome: v.outcome, programId: v.programId ?? null, overCapacity }, meta: { resultId: result.id, reason: v.reason } });
  });
  return getRun(user, runId);
}

/** Takes an override back: the result goes back to what the run said. */
export async function revertOverride(user: PublicUser, runId: string, resultId: string) {
  const db = getDb();
  await db.transaction(async (tx) => {
    const { run, result, institutionId } = await loadOverridable(tx, user, runId, resultId);
    if (!result.override) throw new ConflictError("This result hasn't been overridden.");
    const from = result.override.from;
    await tx.update(deliberationResults).set({ outcome: from.outcome, programId: from.programId, choice: from.choice, note: from.note, failedAt: from.failedAt, override: null }).where(eq(deliberationResults.id, result.id));
    await refreshRun(tx, run.id);
    await audit(tx, { action: "override_reverted", entityType: "deliberation", entityId: run.id, institutionId, meta: { resultId: result.id } });
  });
  return getRun(user, runId);
}
