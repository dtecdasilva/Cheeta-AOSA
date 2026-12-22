"use client";

import { Fragment, useState } from "react";
import Link from "next/link";
import { ADMISSION_LIST_EXPORT_URL, overrideResult, publishRun, reportUrl, revertOverride, useRun, type RunDetail, type RunResult } from "@/lib/institution/deliberation";
import { Card, Pill, TableFrame, Td, Th } from "@/components/ui";
import { Field, FormError, PrimaryButton, SelectInput, TextArea } from "@/components/Form";
import { formatDateTime } from "@/lib/utils";
import { useT } from "@/lib/i18n/client";

function Reasons({ r }: { r: RunResult }) {
  const tr = useT();
  const g = r.reasons?.general;
  return (
    <div className="space-y-2 text-xs text-[var(--color-ink-soft)]">
      {g && (
        <div>
          <p className="font-medium text-[var(--color-ink)]">{tr("General conditions")}</p>
          <ul className="ml-4 list-disc">
            {g.checks.map((c, i) => (
              <li key={i} className={c.pass ? "" : "text-[var(--color-danger)]"}>
                {tr(c.label)}: {c.detail}
              </li>
            ))}
            {g.rules.map((x) => (
              <li key={x.ruleId} className={x.pass ? "" : "text-[var(--color-danger)]"}>
                {x.rule} (v{x.version}): {x.outcome.detail}
              </li>
            ))}
          </ul>
        </div>
      )}
      {r.reasons?.choices?.map((c) => (
        <div key={c.rank}>
          <p className="font-medium text-[var(--color-ink)]">
            {tr("Choice {rank}: {program}", { rank: c.rank, program: c.program })}
            {c.placed === true ? ` — ${tr("placed")}` : c.placed === false ? ` — ${tr("no place left")}` : ""}
            {c.position ? ` (${tr("{position} of {competing}", { position: c.position, competing: c.competing ?? "—" })})` : ""}
          </p>
          <ul className="ml-4 list-disc">
            {c.checks.map((x, i) => (
              <li key={i} className={x.pass ? "" : "text-[var(--color-danger)]"}>
                {tr(x.label)}: {x.detail}
              </li>
            ))}
            {c.rules.map((x) => (
              <li key={x.ruleId} className={x.pass ? "" : "text-[var(--color-danger)]"}>
                {x.rule} (v{x.version}): {x.outcome.detail}
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}

/** Changes one applicant's result, with the reason on record; the server refuses a reason that is too short. */
function OverrideForm({ run, r, onDone, onCancel }: { run: RunDetail; r: RunResult; onDone: (d: RunDetail) => void; onCancel: () => void }) {
  const tr = useT();
  const choices = (r.reasons?.choices ?? []).filter((c) => c.programId);
  const [outcome, setOutcome] = useState<"ACCEPTED" | "UNSUCCESSFUL">(r.outcome === "ACCEPTED" ? "UNSUCCESSFUL" : "ACCEPTED");
  const [programId, setProgramId] = useState(choices[0]?.programId ?? "");
  const [reason, setReason] = useState("");
  const [over, setOver] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save() {
    setBusy(true);
    setError(null);
    const res = await overrideResult(run.id, r.id, { outcome, programId: outcome === "ACCEPTED" ? programId : undefined, reason, allowOverCapacity: over });
    setBusy(false);
    if (res.ok) onDone(res.data);
    else setError(res.error);
  }

  return (
    <div className="space-y-3 rounded-lg border border-[var(--color-line)] p-3">
      <p className="text-sm font-medium">{tr("Change this result")}</p>
      <Field label={tr("New outcome")}>
        <SelectInput value={outcome} onChange={(e) => setOutcome(e.target.value as "ACCEPTED" | "UNSUCCESSFUL")}>
          <option value="ACCEPTED">{tr("Admitted")}</option>
          <option value="UNSUCCESSFUL">{tr("Not admitted")}</option>
        </SelectInput>
      </Field>
      {outcome === "ACCEPTED" && (
        <>
          <Field label={tr("Program")} hint={tr("One of the programs the applicant chose.")}>
            <SelectInput value={programId} onChange={(e) => setProgramId(e.target.value)}>
              {choices.map((c) => (
                <option key={c.programId} value={c.programId}>
                  {tr("Choice {rank}: {program}", { rank: c.rank, program: c.program })}
                </option>
              ))}
            </SelectInput>
          </Field>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={over} onChange={(e) => setOver(e.target.checked)} />
            {tr("Admit even if the program has no place left")}
          </label>
        </>
      )}
      <Field label={tr("Reason")} hint={tr("Recorded with your name and the time. At least 10 characters.")}>
        <TextArea value={reason} onChange={(e) => setReason(e.target.value)} />
      </Field>
      {error && <FormError>{error}</FormError>}
      <div className="flex items-center gap-3">
        <PrimaryButton disabled={busy} onClick={save}>
          {busy ? tr("Saving…") : tr("Save change")}
        </PrimaryButton>
        <button type="button" className="text-sm underline" onClick={onCancel}>
          {tr("Cancel")}
        </button>
      </div>
    </div>
  );
}

/**
 * One deliberation run (/api/institution/deliberation/runs/:id): the report
 * at each stage, each program's places, every applicant's result with why,
 * and publishing (the latest run only, once) to make the offers.
 */
export default function DeliberationResults({ id }: { id: string }) {
  const tr = useT();
  const { data: run, error, setData } = useRun(id);
  const [open, setOpen] = useState<string | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [filter, setFilter] = useState<"ALL" | "ACCEPTED" | "UNSUCCESSFUL" | "REVIEW">("ALL");
  const [editing, setEditing] = useState<string | null>(null);

  if (error) return <FormError>{error}</FormError>;
  if (!run) return <Card padded>{tr("Loading…")}</Card>;
  const rep = run.report;

  async function publish() {
    setBusy(true);
    setActionError(null);
    const r = await publishRun(id);
    setBusy(false);
    setConfirm(false);
    if (!r.ok) return setActionError(r.error);
    setData(r.data);
    const p = r.data.published;
    setNotice(tr("Published. {offered} offers made.", { offered: p?.offered ?? 0 }) + (p?.skipped.length ? ` ${tr("Left as they were (decided since the run): {list}", { list: p.skipped.join(", ") })}` : ""));
  }

  async function revert(resultId: string) {
    setActionError(null);
    const r = await revertOverride(id, resultId);
    if (!r.ok) return setActionError(r.error);
    setData(r.data);
  }

  const shown = run.results.filter((r) => filter === "ALL" || r.outcome === filter);
  const outcomeLabel = (o: RunResult["outcome"]) => (o === "ACCEPTED" ? (run.shortlist ? tr("Shortlisted") : tr("Admitted")) : o === "REVIEW" ? tr("Needs review") : tr("Not admitted"));
  const alerts = rep.programs.filter((p) => p.oversubscribed);

  return (
    <div className="space-y-4">
      <Card padded>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <span className="font-medium">{tr("Run {id}", { id: run.runNumber })}</span>
              {run.shortlist && <Pill tone="neutral">{tr("Shortlist")}</Pill>}
              {run.status === "PUBLISHED" ? <Pill tone="success">{tr("Published")}</Pill> : run.latest ? <Pill tone="warning">{tr("Not published")}</Pill> : <Pill tone="muted">{tr("Superseded")}</Pill>}
            </div>
            <div className="text-sm text-[var(--color-ink-soft)]">
              {tr("Created: {value}", { value: formatDateTime(run.createdAt) })}
              {run.runBy ? ` · ${run.runBy}` : ""}
              {run.publishedAt ? ` · ${tr("published {value}", { value: formatDateTime(run.publishedAt) })}` : ""}
            </div>
            {rep.rankBy && (
              <div className="text-xs text-[var(--color-ink-soft)]">
                {tr("Ranked by {criterion}", { criterion: tr(rep.rankBy.label) })}
                {rep.thenBy ? ` · ${tr("then by {criterion}", { criterion: tr(rep.thenBy.label) })}` : ""}
              </div>
            )}
            {run.fromRunNumber !== null && (
              <div className="text-xs text-[var(--color-ink-soft)]">
                {tr("Continued from run {id}", { id: run.fromRunNumber })}
                {rep.stage ? ` · ${tr("{survivors} carried over, {newBatch} new", { survivors: rep.stage.pool.survivors, newBatch: rep.stage.pool.newBatch })}` : ""}
              </div>
            )}
            {run.notes && <div className="mt-1 text-xs text-[var(--color-ink-soft)]">{run.notes}</div>}
          </div>
          <div className="flex flex-wrap items-center gap-3 text-sm">
            <a href={reportUrl(run.id)} className="underline">
              {tr("Download CSV")}
            </a>
            {run.status === "PUBLISHED" && (
              <a href={ADMISSION_LIST_EXPORT_URL + "?format=csv"} className="underline">
                {tr("Export Admission List")}
              </a>
            )}
            {run.status !== "PUBLISHED" && run.latest && (
              <Link href={`/institution/deliberations/run?from=${encodeURIComponent(run.id)}`} className="underline">
                {tr("Continue from this run")}
              </Link>
            )}
            {run.canPublish && !confirm && <PrimaryButton onClick={() => setConfirm(true)}>{tr("Publish and make offers")}</PrimaryButton>}
            {run.status === "PUBLISHED" && run.latest && (
              <Link href="/institution/admissions/provisional" className="underline">
                {tr("Make a provisional offer")}
              </Link>
            )}
          </div>
        </div>
        {confirm && (
          <div className="mt-4 rounded-lg border border-[var(--color-warning-soft)] bg-[var(--color-warning-soft)] p-3 text-sm">
            <p>{tr("Publishing offers a place to the {count} applicants this run admitted, and tells them. It can't be undone; to change the outcome, run the deliberation again before publishing.", { count: rep.admitted.total })}</p>
            <div className="mt-2 flex gap-3">
              <PrimaryButton disabled={busy} onClick={publish}>
                {busy ? tr("Publishing…") : tr("Publish")}
              </PrimaryButton>
              <button type="button" className="underline" onClick={() => setConfirm(false)}>
                {tr("Cancel")}
              </button>
            </div>
          </div>
        )}
        {run.shortlist && <p className="mt-3 text-xs text-[var(--color-ink-soft)]">{tr("This is a shortlist run: nobody is offered a place from it. Use \"Continue from this run\" to apply more rules or add a new batch, and finish with a final run, which is the one you publish.")}</p>}
        {!run.latest && run.status !== "PUBLISHED" && <p className="mt-3 text-xs text-[var(--color-ink-soft)]">{tr("A newer run has been made since. Only the latest run can be published.")}</p>}
        {actionError && <div className="mt-3"><FormError>{actionError}</FormError></div>}
        {notice && <p role="status" className="mt-3 text-sm text-[var(--color-success-strong)]">{notice}</p>}
      </Card>

      <div className="grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-[var(--color-line)] bg-[var(--color-line)] sm:grid-cols-5">
        {[
          [tr("On the list"), rep.listed],
          [tr("Met the general conditions"), rep.passedGeneral],
          [run.shortlist ? tr("Shortlisted") : tr("Admitted"), rep.admitted.total],
          [tr("First / second / third choice"), `${rep.admitted.firstChoice} / ${rep.admitted.secondChoice} / ${rep.admitted.thirdChoice}`],
          [tr("Not admitted"), rep.unsuccessful],
          ...(rep.review ? [[tr("Needs review"), rep.review]] : []),
        ].map(([label, value]) => (
          <div key={String(label)} className="bg-[var(--color-surface)] px-5 py-4">
            <p className="font-bold tracking-tight text-2xl text-[var(--color-ink)]">{value}</p>
            <p className="mt-1 text-xs text-[var(--color-ink-soft)]">{label}</p>
          </div>
        ))}
      </div>

      {(alerts.length > 0 || !!rep.review || !!rep.unpaidImported) && (
        <Card padded>
          <p className="font-medium">{tr("Needs your attention")}</p>
          <ul className="mt-1 list-disc space-y-1 pl-5 text-sm">
            {alerts.map((p) => (
              <li key={p.programId}>{tr("{program} is oversubscribed: {count} qualified applicants have no place and are on its waiting list.", { program: p.program, count: p.shortBy ?? p.waitingList?.length ?? 0 })}</li>
            ))}
            {!!rep.review && <li>{tr("{count} applicants have evidence missing. They are neither admitted nor refused until it is supplied; you can also decide them yourself with a reason.", { count: rep.review })}</li>}
            {!!rep.unpaidImported && <li>{tr("{count} imported applicants were left out because their application fee is not verified.", { count: rep.unpaidImported })}</li>}
          </ul>
        </Card>
      )}

      <Card>
        <p className="font-medium">{tr("Rules applied")}</p>
        {rep.rules.length === 0 ? (
          <p className="mt-1 text-sm text-[var(--color-ink-soft)]">{tr("None: only the general conditions and places.")}</p>
        ) : (
          <ul className="mt-1 text-sm">
            {rep.rules.map((r) => (
              <li key={r.ruleId}>
                {r.rule} (v{r.version}) <span className="text-xs text-[var(--color-ink-soft)]">· {r.kind === "GENERAL" ? tr("general condition") : tr("program requirement")}</span>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <section>
        <h2 className="mb-2 font-semibold">{tr("Programs")}</h2>
        <TableFrame>
          <thead>
            <tr>
              <Th>{tr("Program")}</Th>
              <Th>{tr("Places")}</Th>
              <Th>{tr("Applied")}</Th>
              <Th>{tr("Met requirements")}</Th>
              <Th>{tr("Admitted (1st / 2nd / 3rd)")}</Th>
              <Th>{tr("Waiting list")}</Th>
            </tr>
          </thead>
          <tbody>
            {rep.programs.map((p) => (
              <tr key={p.programId}>
                <Td>
                  <span className="font-medium">{p.program}</span>
                  <span className="block text-xs text-[var(--color-ink-soft)]">{p.faculty} · {p.department}</span>
                </Td>
                <Td>{p.places}</Td>
                <Td>{p.applied}</Td>
                <Td>{p.metRequirements}</Td>
                <Td>
                  {p.admitted} ({p.byChoice.join(" / ")})
                </Td>
                <Td>{p.waitingList?.length ? p.waitingList.length : "—"}</Td>
              </tr>
            ))}
          </tbody>
        </TableFrame>
      </section>

      <section>
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-semibold">{tr("Applicants")}</h2>
          <div className="w-52">
            <SelectInput value={filter} onChange={(e) => setFilter(e.target.value as typeof filter)} aria-label={tr("Outcome")}>
              <option value="ALL">{tr("All outcomes")}</option>
              <option value="ACCEPTED">{tr("Admitted")}</option>
              <option value="UNSUCCESSFUL">{tr("Not admitted")}</option>
              <option value="REVIEW">{tr("Needs review")}</option>
            </SelectInput>
          </div>
        </div>
        <TableFrame>
          <thead>
            <tr>
              <Th>{tr("Applicant")}</Th>
              <Th>{tr("Application ID")}</Th>
              <Th>{tr("Outcome")}</Th>
              <Th>{tr("Program")}</Th>
              <Th>{tr("Ranking value")}</Th>
              <Th className="w-40" />
            </tr>
          </thead>
          <tbody>
            {shown.length === 0 && (
              <tr>
                <Td colSpan={6} className="text-[var(--color-ink-soft)]">{tr("Nobody was on the list.")}</Td>
              </tr>
            )}
            {shown.map((r) => (
              <Fragment key={r.id}>
                <tr>
                  <Td className="font-medium">
                    {r.applicant}
                    {r.source === "IMPORT" && <span className="ml-2 align-middle"><Pill tone="neutral">{tr("Imported")}</Pill></span>}
                  </Td>
                  <Td className="font-mono text-xs">{r.applicationNumber}</Td>
                  <Td>
                    <Pill tone={r.outcome === "ACCEPTED" ? "success" : r.outcome === "REVIEW" ? "warning" : "muted"}>{outcomeLabel(r.outcome)}</Pill>
                    {r.override && <span className="ml-2 align-middle"><Pill tone="warning">{tr("Changed by hand")}</Pill></span>}
                  </Td>
                  <Td>{r.program ? tr("Choice {rank}: {program}", { rank: r.choice ?? "—", program: r.program }) : <span className="text-xs text-[var(--color-ink-soft)]">{r.note}</span>}</Td>
                  <Td>{r.merit ?? "—"}</Td>
                  <Td className="text-right">
                    <button type="button" className="text-sm underline" onClick={() => setOpen(open === r.id ? null : r.id)}>
                      {open === r.id ? tr("Hide") : tr("Why")}
                    </button>
                    {run.canOverride && (
                      <button type="button" className="ml-3 text-sm underline" onClick={() => { setEditing(editing === r.id ? null : r.id); setOpen(r.id); }}>
                        {tr("Change")}
                      </button>
                    )}
                  </Td>
                </tr>
                {open === r.id && (
                  <tr>
                    <Td colSpan={6}>
                      <div className="space-y-3">
                        {r.override && (
                          <div className="rounded-lg bg-[var(--color-warning-soft)] p-3 text-xs">
                            <p>{tr("Changed by {name} on {date}: {reason}", { name: r.override.byName, date: formatDateTime(r.override.at), reason: r.override.reason })}</p>
                            {r.override.overCapacity && <p>{tr("Admitted beyond the program's places.")}</p>}
                            {run.canOverride && (
                              <button type="button" className="mt-1 underline" onClick={() => revert(r.id)}>
                                {tr("Undo the change")}
                              </button>
                            )}
                          </div>
                        )}
                        {editing === r.id && <OverrideForm run={run} r={r} onCancel={() => setEditing(null)} onDone={(d) => { setData(d); setEditing(null); }} />}
                        <Reasons r={r} />
                      </div>
                    </Td>
                  </tr>
                )}
              </Fragment>
            ))}
          </tbody>
        </TableFrame>
      </section>
    </div>
  );
}
