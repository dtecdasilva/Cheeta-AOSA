import "server-only";
import { createHash } from "node:crypto";
import { and, desc, eq, inArray, max } from "drizzle-orm";
import { z } from "zod";
import type { Criterion } from "@/lib/admission/rules";
import type { PublicUser } from "@/lib/auth/users";
import { getDb, type Executor } from "@/server/db/client";
import { deliberationResults, deliberationRuns, externalApplicants, externalImportBatches, programs } from "@/server/db/schema";
import { newId } from "@/server/db/ids";
import { audit } from "@/server/audit/audit";
import { assertPermission } from "@/server/auth/access";
import { BadRequestError, ConflictError, ForbiddenError, NotFoundError } from "@/server/http/errors";
import { parseWith } from "@/server/http/validate";
import { loadCriteria } from "@/server/modules/admission/criteria";
import { getExamConfigurationData } from "@/server/modules/student/examinations.service";

/**
 * Deliberation Lists from outside the platform.
 *
 * AODA can work on applicants that did not come through AOSA: another
 * application system's export, or a spreadsheet. Each applicant is one
 * row (CSV) or one object (JSON) with the same columns:
 *
 *   reference (required, the source's own id), full_name (required), person_ref, email, phone, intake,
 *   submitted_at, fee_verified, date_of_birth, choice_1 (required), choice_2, choice_3 (program code or name),
 *   and then any of the criteria the rules can test, under the criterion's name (see the template).
 *
 * Nothing is dropped silently: every row is accepted, or rejected with
 * what was wrong (reported by line), and warnings are reported too.
 * Importing the same reference again leaves an unchanged record alone and
 * makes a new version of a changed one. Derived values (subjects passed,
 * total points, average, age) are worked out the way they are for AOSA
 * applicants, so equivalent records come out the same.
 */

const MAX_ROWS = 5000;
const MAX_CSV_BYTES = 3_000_000;

type FixedList = ["reference", "full_name", "person_ref", "email", "phone", "intake", "submitted_at", "fee_verified", "date_of_birth", "choice_1", "choice_2", "choice_3"];
type Fixed = FixedList[number];

const ALIASES: Record<string, Fixed> = {
  reference: "reference",
  ref: "reference",
  "application id": "reference",
  application_id: "reference",
  applicationid: "reference",
  id: "reference",
  full_name: "full_name",
  "full name": "full_name",
  name: "full_name",
  applicant: "full_name",
  person_ref: "person_ref",
  "person ref": "person_ref",
  person_id: "person_ref",
  email: "email",
  phone: "phone",
  telephone: "phone",
  mobile: "phone",
  intake: "intake",
  submitted_at: "submitted_at",
  "submitted at": "submitted_at",
  submitted: "submitted_at",
  fee_verified: "fee_verified",
  "fee verified": "fee_verified",
  "application fee verified": "fee_verified",
  date_of_birth: "date_of_birth",
  "date of birth": "date_of_birth",
  dob: "date_of_birth",
  choice_1: "choice_1",
  "choice 1": "choice_1",
  first_choice: "choice_1",
  "first choice": "choice_1",
  choice_2: "choice_2",
  "choice 2": "choice_2",
  second_choice: "choice_2",
  "second choice": "choice_2",
  choice_3: "choice_3",
  "choice 3": "choice_3",
  third_choice: "choice_3",
  "third choice": "choice_3",
};

const norm = (h: string) => h.replace(/^﻿/, "").trim().toLowerCase().replace(/\s+/g, " ");

function institutionOf(user: PublicUser): string {
  if (!user.institutionId) throw new ForbiddenError("This account isn't linked to an institution.");
  return user.institutionId;
}

const assertAccess = (db: Executor, user: PublicUser) => assertPermission(db, user, "DELIBERATION", "Deliberation needs the \"Deliberation List\" permission.");

// ---------------------------------------------------------------------------
// CSV
// ---------------------------------------------------------------------------

/** Reads CSV text (quoted fields, doubled quotes, CRLF, a comma or semicolon delimiter) into rows of cells. */
export function parseCsv(text: string): string[][] {
  const clean = text.replace(/^﻿/, "");
  const firstLine = clean.split(/\r?\n/, 1)[0] ?? "";
  const delimiter = (firstLine.match(/;/g)?.length ?? 0) > (firstLine.match(/,/g)?.length ?? 0) ? ";" : ",";
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    if (quoted) {
      if (ch === '"') {
        if (clean[i + 1] === '"') {
          cell += '"';
          i++;
        } else quoted = false;
      } else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === delimiter) {
      row.push(cell);
      cell = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && clean[i + 1] === "\n") i++;
      row.push(cell);
      cell = "";
      if (row.some((c) => c.trim() !== "")) rows.push(row);
      row = [];
    } else cell += ch;
  }
  row.push(cell);
  if (row.some((c) => c.trim() !== "")) rows.push(row);
  return rows;
}

// ---------------------------------------------------------------------------
// Template and guide
// ---------------------------------------------------------------------------

/** Columns an import file may have, with what each takes. The template's header is built from this. */
export async function importGuide(user: PublicUser) {
  const db = getDb();
  await assertAccess(db, user);
  const criteria = [...(await loadCriteria(db)).values()];
  const fixed = [
    { name: "reference", required: true, description: "The source system's own id for this application. Importing it again updates the record." },
    { name: "full_name", required: true, description: "The applicant's full name." },
    { name: "person_ref", required: false, description: "The source system's id for the person, if it has one." },
    { name: "email", required: false, description: "Contact email." },
    { name: "phone", required: false, description: "Contact phone." },
    { name: "intake", required: false, description: "The intake or academic year, e.g. 2026/2027." },
    { name: "submitted_at", required: false, description: "When the application was submitted (YYYY-MM-DD). Used to separate applicants with equal ranking values." },
    { name: "fee_verified", required: false, description: "yes or no. Only applicants whose application fee is verified are deliberated. Blank means yes." },
    { name: "date_of_birth", required: false, description: "YYYY-MM-DD. Used to work out Age (years) when that column isn't given." },
    { name: "choice_1", required: true, description: "First-choice program: its code or exact name at this institution." },
    { name: "choice_2", required: false, description: "Second-choice program." },
    { name: "choice_3", required: false, description: "Third-choice program." },
  ];
  return {
    fixed,
    criteria: criteria.map((c) => ({
      name: c.label,
      group: c.group,
      kind: c.kind,
      allowed: c.kind === "grade" ? c.grades!.map((g) => g.code) : c.kind === "number" ? `a number from ${c.minValue ?? 0} to ${c.maxValue ?? ""}`.trim() : c.options?.map((o) => o.label),
      description: c.kind === "options" ? "Several values separated by ; are allowed." : undefined,
    })),
  };
}

/** The header row of an import file: the fixed columns, then every criterion the rules can test. */
export async function importTemplate(user: PublicUser) {
  const guide = await importGuide(user);
  const cell = (v: string) => `"${v.replace(/"/g, '""')}"`;
  const header = [...guide.fixed.map((f) => f.name), ...guide.criteria.map((c) => c.name)];
  return { filename: "deliberation-list-template.csv", body: header.map(cell).join(",") + "\r\n" };
}

// ---------------------------------------------------------------------------
// Import
// ---------------------------------------------------------------------------

const importSchema = z
  .object({
    source: z.string().trim().min(2, "Say where this list came from.").max(120),
    filename: z.string().trim().max(200).default(""),
    csv: z.string().max(MAX_CSV_BYTES, "The file is too large (3 MB at most).").optional(),
    rows: z.array(z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()]))).max(MAX_ROWS, `At most ${MAX_ROWS} applicants in one import.`).optional(),
  })
  .refine((v) => v.csv !== undefined || v.rows !== undefined, { message: "Send the list as csv text or as rows.", path: ["csv"] });

type Problem = { line: number; reference: string; status: "REJECTED" | "WARNING"; problems: string[] };

const YES = new Set(["yes", "y", "true", "1", "verified", "paid"]);
const NO = new Set(["no", "n", "false", "0", "unverified", "unpaid"]);

function parseDate(v: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}([T ][\d:.+\-Z]*)?$/.test(v)) return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
}

const stable = (v: unknown): unknown => (Array.isArray(v) ? v.map(stable) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v as object).sort(([a], [b]) => a.localeCompare(b)).map(([k, x]) => [k, stable(x)])) : v);

export async function importApplicants(user: PublicUser, input: unknown) {
  const institutionId = institutionOf(user);
  const v = parseWith(importSchema, input);
  const db = getDb();
  await assertAccess(db, user);

  // Rows as header-keyed objects, with the line each came from.
  let records: { line: number; cells: Record<string, string> }[];
  if (v.csv !== undefined) {
    const grid = parseCsv(v.csv);
    if (grid.length < 2) throw new BadRequestError("The file has no applicants: it needs a header row and at least one line.");
    const header = grid[0].map(norm);
    records = grid.slice(1).map((r, i) => ({ line: i + 2, cells: Object.fromEntries(header.map((h, j) => [h, (r[j] ?? "").trim()])) }));
  } else {
    records = v.rows!.map((r, i) => ({ line: i + 1, cells: Object.fromEntries(Object.entries(r).map(([k, x]) => [norm(k), x === null ? "" : String(x).trim()])) }));
  }
  if (!records.length) throw new BadRequestError("The list has no applicants.");
  if (records.length > MAX_ROWS) throw new BadRequestError(`At most ${MAX_ROWS} applicants in one import.`);

  const [criteria, exams, progRows] = await Promise.all([loadCriteria(db), getExamConfigurationData(db), db.select().from(programs).where(eq(programs.institutionId, institutionId))]);
  const byLabel = new Map<string, Criterion>();
  for (const c of criteria.values()) {
    byLabel.set(norm(c.label), c);
    byLabel.set(norm(c.key), c);
  }
  const progBy = new Map<string, (typeof progRows)[number]>();
  for (const p of progRows) {
    progBy.set(norm(p.code), p);
    if (!progBy.has(norm(p.name))) progBy.set(norm(p.name), p);
  }

  const report: Problem[] = [];
  // Columns that mean nothing to the import are said so once, not per line.
  const headers = Object.keys(records[0].cells);
  const unknown = headers.filter((h) => h && !ALIASES[h] && !byLabel.has(h));
  if (unknown.length) report.push({ line: 0, reference: "", status: "WARNING", problems: [`Columns not recognised and ignored: ${unknown.join(", ")}.`] });
  const missingRequired = (["reference", "full_name", "choice_1"] as Fixed[]).filter((f) => !headers.some((h) => ALIASES[h] === f));
  if (missingRequired.length) throw new BadRequestError(`The file is missing required column${missingRequired.length === 1 ? "" : "s"}: ${missingRequired.join(", ")}. Download the template for the columns.`);
  const fixedCol = (cells: Record<string, string>, f: Fixed) => {
    for (const [h, val] of Object.entries(cells)) if (ALIASES[h] === f) return val;
    return "";
  };

  type Prepared = { line: number; reference: string; personRef: string | null; fullName: string; email: string | null; phone: string | null; intake: string | null; submittedAt: Date | null; feeVerified: boolean; choices: { rank: number; programId: string }[]; facts: Record<string, number | string | string[]>; hash: string };
  const prepared: Prepared[] = [];
  const seen = new Map<string, number>();
  let rejected = 0;
  const reject = (line: number, reference: string, problems: string[]) => {
    rejected++;
    report.push({ line, reference, status: "REJECTED", problems });
  };

  for (const rec of records) {
    const c = rec.cells;
    const problems: string[] = [];
    const warnings: string[] = [];
    const reference = fixedCol(c, "reference");
    const fullName = fixedCol(c, "full_name");
    if (!reference) problems.push("reference is empty.");
    else if (seen.has(reference.toLowerCase())) problems.push(`reference "${reference}" appears twice in this file (first on line ${seen.get(reference.toLowerCase())}).`);
    if (!fullName) problems.push("full_name is empty.");

    // Choices: program code or name, each program once, the first required.
    const choices: { rank: number; programId: string }[] = [];
    for (const rank of [1, 2, 3]) {
      const raw = fixedCol(c, `choice_${rank}` as Fixed);
      if (!raw) {
        if (rank === 1) problems.push("choice_1 is empty.");
        continue;
      }
      const p = progBy.get(norm(raw));
      if (!p) problems.push(`choice_${rank} "${raw}" is not a program code or name at this institution.`);
      else if (choices.some((x) => x.programId === p.id)) problems.push(`choice_${rank} repeats ${p.name}.`);
      else {
        choices.push({ rank, programId: p.id });
        if (p.status !== "ACTIVE") warnings.push(`${p.name} is no longer offered, so choice ${rank} can't be met.`);
      }
    }

    const feeRaw = fixedCol(c, "fee_verified").toLowerCase();
    let feeVerified = true;
    if (feeRaw) {
      if (YES.has(feeRaw)) feeVerified = true;
      else if (NO.has(feeRaw)) feeVerified = false;
      else problems.push(`fee_verified "${feeRaw}" should be yes or no.`);
    }
    if (!feeVerified) warnings.push("Application fee not verified: kept on file, not deliberated until it is.");

    const submittedRaw = fixedCol(c, "submitted_at");
    const submittedAt = submittedRaw ? parseDate(submittedRaw) : null;
    if (submittedRaw && !submittedAt) problems.push(`submitted_at "${submittedRaw}" should be a date like 2026-07-31.`);
    const dobRaw = fixedCol(c, "date_of_birth");
    const dob = dobRaw ? parseDate(dobRaw) : null;
    if (dobRaw && !dob) problems.push(`date_of_birth "${dobRaw}" should be a date like 2008-03-14.`);
    const email = fixedCol(c, "email");
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) warnings.push(`email "${email}" doesn't look like an address.`);

    // What the rules test: checked against what each criterion allows.
    const facts: Record<string, number | string | string[]> = {};
    for (const [h, raw] of Object.entries(c)) {
      if (!raw || ALIASES[h]) continue;
      const crit = byLabel.get(h);
      if (!crit) continue;
      if (crit.kind === "grade") {
        const g = crit.grades!.find((x) => x.code.toLowerCase() === raw.toLowerCase());
        if (!g) problems.push(`${crit.label}: "${raw}" is not a grade (${crit.grades!.map((x) => x.code).join(", ")}).`);
        else facts[crit.key] = g.code;
      } else if (crit.kind === "number") {
        const n = Number(raw.replace(",", "."));
        if (!Number.isFinite(n)) problems.push(`${crit.label}: "${raw}" is not a number.`);
        else if ((crit.minValue !== undefined && n < crit.minValue) || (crit.maxValue !== undefined && n > crit.maxValue)) problems.push(`${crit.label}: ${n} is outside ${crit.minValue} to ${crit.maxValue}.`);
        else facts[crit.key] = n;
      } else if (crit.kind === "option") {
        const o = crit.options!.find((x) => x.value.toLowerCase() === raw.toLowerCase() || x.label.toLowerCase() === raw.toLowerCase());
        if (!o) problems.push(`${crit.label}: "${raw}" is not one of the allowed values.`);
        else facts[crit.key] = o.value;
      } else {
        const wanted = raw.split(/[;|]/).map((x) => x.trim()).filter(Boolean);
        const matched: string[] = [];
        for (const w of wanted) {
          const o = crit.options!.find((x) => x.value.toLowerCase() === w.toLowerCase() || x.label.toLowerCase() === w.toLowerCase());
          if (!o) problems.push(`${crit.label}: "${w}" is not one of the allowed values.`);
          else matched.push(o.value);
        }
        if (matched.length) facts[crit.key] = [...new Set(matched)];
      }
    }
    // Worked out the way they are for platform applicants, unless the file gives them.
    for (const t of exams.types) {
      const given = t.subjects.map((s) => ({ s, value: facts[`exam:${t.id}:${s}`] })).filter((x) => x.value !== undefined);
      if (!given.length) continue;
      if (t.resultMode === "grade") {
        const pts = (code: string) => criteria.get(`exam:${t.id}:${given[0].s}`)?.grades?.find((g) => g.code === code)?.points ?? 0;
        facts[`exam:${t.id}:passes`] ??= given.filter((x) => t.passingGrades.includes(String(x.value))).length;
        facts[`exam:${t.id}:points`] ??= given.reduce((sum, x) => sum + pts(String(x.value)), 0);
      } else {
        const nums = given.map((x) => Number(x.value));
        facts[`exam:${t.id}:passes`] ??= nums.filter((n) => n >= t.passMark).length;
        facts[`exam:${t.id}:average`] ??= Math.round((nums.reduce((a, b) => a + b, 0) / nums.length) * 100) / 100;
      }
    }
    if (dob && facts.age === undefined) {
      const now = new Date();
      facts.age = now.getUTCFullYear() - dob.getUTCFullYear() - (now.getUTCMonth() < dob.getUTCMonth() || (now.getUTCMonth() === dob.getUTCMonth() && now.getUTCDate() < dob.getUTCDate()) ? 1 : 0);
    }

    if (problems.length) {
      reject(rec.line, reference, problems);
      continue;
    }
    seen.set(reference.toLowerCase(), rec.line);
    if (warnings.length) report.push({ line: rec.line, reference, status: "WARNING", problems: warnings });
    const hashBody = stable({ fullName, personRef: fixedCol(c, "person_ref") || null, email: email || null, phone: fixedCol(c, "phone") || null, intake: fixedCol(c, "intake") || null, submittedAt: submittedAt?.toISOString() ?? null, feeVerified, choices, facts });
    prepared.push({
      line: rec.line,
      reference,
      personRef: fixedCol(c, "person_ref") || null,
      fullName,
      email: email || null,
      phone: fixedCol(c, "phone") || null,
      intake: fixedCol(c, "intake") || null,
      submittedAt,
      feeVerified,
      choices,
      facts,
      hash: createHash("sha256").update(JSON.stringify(hashBody)).digest("hex"),
    });
  }

  const batchId = newId("xbat");
  const counts = { created: 0, updated: 0, unchanged: 0 };
  await db.transaction(async (tx) => {
    const existing = prepared.length ? await tx.select().from(externalApplicants).where(and(eq(externalApplicants.institutionId, institutionId), inArray(externalApplicants.reference, prepared.map((p) => p.reference)))) : [];
    const known = new Map(existing.map((e) => [e.reference.toLowerCase(), e]));
    // Which run an applicant was last evaluated in, to say when a change needs a rerun.
    const lastRun = new Map<string, number>();
    if (existing.length) {
      const evaluated = await tx
        .select({ externalApplicantId: deliberationResults.externalApplicantId, n: max(deliberationRuns.runNumber) })
        .from(deliberationResults)
        .innerJoin(deliberationRuns, eq(deliberationRuns.id, deliberationResults.deliberationRunId))
        .where(inArray(deliberationResults.externalApplicantId, existing.map((e) => e.id)))
        .groupBy(deliberationResults.externalApplicantId);
      for (const r of evaluated) if (r.externalApplicantId && r.n) lastRun.set(r.externalApplicantId, r.n);
    }
    await tx.insert(externalImportBatches).values({ id: batchId, institutionId, source: v.source, filename: v.filename, rows: records.length, importedBy: user.id });
    const now = new Date();
    for (const p of prepared) {
      const e = known.get(p.reference.toLowerCase());
      const values = { batchId, source: v.source, personRef: p.personRef, fullName: p.fullName, email: p.email, phone: p.phone, intake: p.intake, choices: p.choices, facts: p.facts, feeVerified: p.feeVerified, submittedAt: p.submittedAt, contentHash: p.hash };
      if (!e) {
        await tx.insert(externalApplicants).values({ id: newId("xapp"), institutionId, reference: p.reference, ...values });
        counts.created++;
      } else if (e.status === "ADMITTED") {
        rejected++;
        report.push({ line: p.line, reference: p.reference, status: "REJECTED", problems: ["This applicant was admitted by a published run and can't be changed by an import."] });
      } else if (e.contentHash === p.hash && e.status === "LISTED") {
        counts.unchanged++;
      } else {
        await tx.update(externalApplicants).set({ ...values, status: "LISTED", version: e.version + 1, updatedAt: now }).where(eq(externalApplicants.id, e.id));
        counts.updated++;
        const ran = lastRun.get(e.id);
        report.push({ line: p.line, reference: p.reference, status: "WARNING", problems: [ran ? `Changed (version ${e.version + 1}) after run ${ran}: make a new run to evaluate the new version.` : `Changed (version ${e.version + 1}).`] });
      }
    }
    // The accepted-row count excludes rows rejected at the admitted check above.
    await tx.update(externalImportBatches).set({ ...counts, rejected, report: report.sort((a, b) => a.line - b.line) }).where(eq(externalImportBatches.id, batchId));
    await audit(tx, { action: "import", entityType: "deliberation", entityId: batchId, institutionId, meta: { source: v.source, rows: records.length, ...counts, rejected } });
  });
  const [batch] = await db.select().from(externalImportBatches).where(eq(externalImportBatches.id, batchId)).limit(1);
  return batch;
}

// ---------------------------------------------------------------------------
// Reading and withdrawing
// ---------------------------------------------------------------------------

export async function listBatches(user: PublicUser) {
  const db = getDb();
  await assertAccess(db, user);
  const rows = await db.select().from(externalImportBatches).where(eq(externalImportBatches.institutionId, institutionOf(user))).orderBy(desc(externalImportBatches.createdAt)).limit(100);
  return rows.map((b) => ({ ...b, createdAt: b.createdAt.toISOString(), updatedAt: undefined }));
}

export async function getBatch(user: PublicUser, id: string) {
  const db = getDb();
  await assertAccess(db, user);
  const [b] = await db.select().from(externalImportBatches).where(and(eq(externalImportBatches.id, id), eq(externalImportBatches.institutionId, institutionOf(user)))).limit(1);
  if (!b) throw new NotFoundError("Import");
  return b;
}

/** The imported applicants, with the programs they chose. */
export async function listExternal(user: PublicUser) {
  const db = getDb();
  await assertAccess(db, user);
  const institutionId = institutionOf(user);
  const [rows, progRows] = await Promise.all([
    db.select().from(externalApplicants).where(eq(externalApplicants.institutionId, institutionId)).orderBy(desc(externalApplicants.updatedAt)).limit(2000),
    db.select({ id: programs.id, name: programs.name }).from(programs).where(eq(programs.institutionId, institutionId)),
  ]);
  const name = new Map(progRows.map((p) => [p.id, p.name]));
  return rows.map((e) => ({
    id: e.id,
    reference: e.reference,
    personRef: e.personRef,
    fullName: e.fullName,
    email: e.email,
    source: e.source,
    intake: e.intake,
    feeVerified: e.feeVerified,
    version: e.version,
    status: e.status,
    choices: [...e.choices].sort((a, b) => a.rank - b.rank).map((c) => ({ rank: c.rank, programId: c.programId, programName: name.get(c.programId) ?? "" })),
    updatedAt: e.updatedAt.toISOString(),
  }));
}

/** Takes an imported applicant off the list (kept on file). An applicant already admitted can't be withdrawn here. */
export async function withdrawExternal(user: PublicUser, id: string) {
  const db = getDb();
  await assertAccess(db, user);
  const institutionId = institutionOf(user);
  const [e] = await db.select().from(externalApplicants).where(and(eq(externalApplicants.id, id), eq(externalApplicants.institutionId, institutionId))).limit(1);
  if (!e) throw new NotFoundError("Imported applicant");
  if (e.status === "ADMITTED") throw new ConflictError("This applicant was admitted by a published run.");
  if (e.status === "WITHDRAWN") return e;
  await db.transaction(async (tx) => {
    await tx.update(externalApplicants).set({ status: "WITHDRAWN", updatedAt: new Date() }).where(eq(externalApplicants.id, id));
    await audit(tx, { action: "withdraw", entityType: "deliberation", entityId: id, institutionId, meta: { reference: e.reference } });
  });
  return { ...e, status: "WITHDRAWN" as const };
}
