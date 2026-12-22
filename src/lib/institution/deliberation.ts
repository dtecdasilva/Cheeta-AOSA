"use client";

import { useCallback, useEffect, useState } from "react";
import type { Outcome } from "@/lib/admission/rules";

/**
 * Deliberation runs, from /api/institution/deliberation/runs. A run proposes;
 * publishing the latest run makes the offers. Everything is confined to the
 * signed-in institution, needs the "Deliberation List" permission and an
 * active deliberation subscription.
 */

export interface RunReport {
  listed: number;
  passedGeneral: number;
  failedGeneral: number;
  admitted: { total: number; firstChoice: number; secondChoice: number; thirdChoice: number };
  unsuccessful: number;
  rankBy: { key: string; label: string } | null;
  thenBy?: { key: string; label: string } | null;
  /** Applicants held for review: evidence is missing, so they are neither admitted nor refused. */
  review?: number;
  imported?: number;
  /** Staged runs: a shortlist run is not limited by places and can't be published; fromRun is the run number it continued from. */
  stage?: { shortlist: boolean; fromRun: number | null; includeNew: boolean; pool: { survivors: number; newBatch: number } };
  unpaidImported?: number;
  rules: { ruleId: string; rule: string; version: number; kind: "GENERAL" | "PROGRAM" }[];
  programs: { programId: string; program: string; faculty: string; department: string; places: number; admitted: number; byChoice: number[]; applied: number; metRequirements: number; oversubscribed?: boolean; shortBy?: number; waitingList?: { id: string; position: number | null; rank: number }[] }[];
}

export interface RunSummary {
  id: string;
  runNumber: number;
  status: "COMPLETED" | "PUBLISHED";
  notes: string;
  summary: RunReport;
  createdAt: string;
  publishedAt: string | null;
  latest: boolean;
}

interface Check {
  label: string;
  pass: boolean;
  detail: string;
}
interface RuleOutcome {
  ruleId: string;
  rule: string;
  version: number;
  pass: boolean;
  outcome: Outcome;
}
export interface ResultOverride {
  by: string;
  byName: string;
  at: string;
  reason: string;
  from: { outcome: "ACCEPTED" | "UNSUCCESSFUL" | "REVIEW"; programId: string | null; choice: number | null; note: string; failedAt: string | null };
  overCapacity?: boolean;
}
export interface RunResult {
  id: string;
  /** AOSA applications are decided here; IMPORT applicants came from another system. */
  source: "AOSA" | "IMPORT";
  applicationId: string | null;
  externalId: string | null;
  applicationNumber: string;
  applicant: string;
  currentStatus: string;
  outcome: "ACCEPTED" | "UNSUCCESSFUL" | "REVIEW";
  override: ResultOverride | null;
  choice: number | null;
  programId: string | null;
  program: string | null;
  failedAt: "GENERAL" | "CHOICES" | "REVIEW" | null;
  merit: number | null;
  note: string;
  reasons: {
    general?: { pass: boolean; checks: Check[]; rules: RuleOutcome[] };
    choices?: { rank: number; programId: string; program: string; requirementsMet: boolean; checks: Check[]; rules: RuleOutcome[]; placed: boolean | null; position: number | null; competing: number | null }[];
  } | null;
}

export interface RunDetail {
  id: string;
  runNumber: number;
  status: "COMPLETED" | "PUBLISHED";
  notes: string;
  rankBy: string | null;
  runBy: string | null;
  createdAt: string;
  publishedAt: string | null;
  latest: boolean;
  shortlist: boolean;
  fromRunNumber: number | null;
  includeNew: boolean;
  canPublish: boolean;
  canOverride?: boolean;
  report: RunReport;
  results: RunResult[];
  published?: { offered: number; skipped: string[] };
}

type Result<T> = { ok: true; data: T } | { ok: false; error: string };
const BASE = "/api/institution/deliberation/runs";

async function call<T>(method: string, url: string, body?: unknown): Promise<Result<T>> {
  try {
    const res = await fetch(url, { method, cache: "no-store", headers: body === undefined ? undefined : { "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
    const b = await res.json().catch(() => ({}));
    return res.ok ? { ok: true, data: b.data } : { ok: false, error: b.error ?? "That couldn't be done." };
  } catch {
    return { ok: false, error: "Couldn't reach the server. Check your connection." };
  }
}

function useLoad<T>(url: string) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let live = true;
    call<T>("GET", url).then((r) => live && (r.ok ? (setData(r.data), setError(null)) : setError(r.error)));
    return () => {
      live = false;
    };
  }, [url, tick]);
  return { data, error, setData, reload: useCallback(() => setTick((t) => t + 1), []) };
}

export const useRuns = () => useLoad<RunSummary[]>(BASE);
export const useRun = (id: string) => useLoad<RunDetail>(`${BASE}/${encodeURIComponent(id)}`);
export const runDeliberation = (body: { rankBy?: string; thenBy?: string; notes?: string; ruleIds?: string[]; fromRunId?: string; includeNew?: boolean; shortlist?: boolean }) => call<RunDetail>("POST", BASE, body);
export const publishRun = (id: string) => call<RunDetail>("POST", `${BASE}/${encodeURIComponent(id)}/publish`);
export const reportUrl = (id: string) => `${BASE}/${encodeURIComponent(id)}/report`;

export const overrideResult = (runId: string, resultId: string, body: { outcome: "ACCEPTED" | "UNSUCCESSFUL"; programId?: string; reason: string; allowOverCapacity?: boolean }) =>
  call<RunDetail>("POST", `${BASE}/${encodeURIComponent(runId)}/results/${encodeURIComponent(resultId)}/override`, body);
export const revertOverride = (runId: string, resultId: string) => call<RunDetail>("DELETE", `${BASE}/${encodeURIComponent(runId)}/results/${encodeURIComponent(resultId)}/override`);
export const ADMISSION_LIST_EXPORT_URL = "/api/institution/admissions/export";

/** Applicants brought in from another system, and the record of each import. */
export interface ImportRowReport {
  line: number;
  status: "REJECTED" | "WARNING" | "CREATED" | "UPDATED" | "UNCHANGED";
  problems: string[];
  reference?: string;
}
export interface ImportBatch {
  id: string;
  source: string;
  filename: string | null;
  rows: number;
  created: number;
  updated: number;
  unchanged: number;
  rejected: number;
  report: ImportRowReport[];
  createdAt: string;
}
export interface ExternalApplicant {
  id: string;
  reference: string;
  fullName: string;
  email: string | null;
  source: string;
  feeVerified: boolean;
  version: number;
  status: "LISTED" | "ADMITTED" | "WITHDRAWN";
  choices: { rank: number; programId: string; programName: string }[];
  updatedAt: string;
}
const IMPORTS = "/api/institution/deliberation/imports";
export const useImportBatches = () => useLoad<ImportBatch[]>(IMPORTS);
export const useExternalApplicants = () => useLoad<ExternalApplicant[]>("/api/institution/deliberation/external");
export const importApplicants = (body: { source: string; filename?: string; csv: string }) => call<ImportBatch>("POST", IMPORTS, body);
export const withdrawExternal = (id: string) => call<ExternalApplicant>("POST", `/api/institution/deliberation/external/${encodeURIComponent(id)}/withdraw`);
export const IMPORT_TEMPLATE_URL = `${IMPORTS}/template`;
