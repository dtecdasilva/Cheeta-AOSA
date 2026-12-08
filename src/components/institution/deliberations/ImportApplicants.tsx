"use client";

import { useState } from "react";
import { IMPORT_TEMPLATE_URL, importApplicants, useExternalApplicants, useImportBatches, withdrawExternal, type ImportBatch } from "@/lib/institution/deliberation";
import { Card, Pill, TableFrame, Td, Th } from "@/components/ui";
import { Field, FormError, PrimaryButton, TextArea, TextInput } from "@/components/Form";
import { formatDateTime } from "@/lib/utils";
import { useT } from "@/lib/i18n/client";

const MAX_BYTES = 3_000_000;

function Report({ b }: { b: ImportBatch }) {
  const tr = useT();
  const problems = b.report.filter((x) => x.status === "REJECTED" || x.status === "WARNING");
  return (
    <div className="space-y-2 text-sm">
      <p>{tr("{rows} rows: {created} added, {updated} updated, {unchanged} unchanged, {rejected} rejected.", { rows: b.rows, created: b.created, updated: b.updated, unchanged: b.unchanged, rejected: b.rejected })}</p>
      {problems.length > 0 && (
        <ul className="space-y-1 text-xs">
          {problems.map((x, i) => (
            <li key={i} className={x.status === "REJECTED" ? "text-[var(--color-danger)]" : "text-[var(--color-ink-soft)]"}>
              {tr("Line {line}", { line: x.line })}
              {x.reference ? ` (${x.reference})` : ""}: {x.status === "REJECTED" ? `${tr("rejected")} — ` : ""}
              {x.problems.join(" ")}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/**
 * Brings in a Deliberation List from another system (/api/institution/deliberation/imports):
 * a CSV with one applicant per row. Rows that can't be accepted are reported by line, and
 * importing the same reference again updates it rather than adding a second copy.
 */
export default function ImportApplicants() {
  const tr = useT();
  const batches = useImportBatches();
  const external = useExternalApplicants();
  const [source, setSource] = useState("");
  const [filename, setFilename] = useState("");
  const [csv, setCsv] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [last, setLast] = useState<ImportBatch | null>(null);

  async function pick(file: File | undefined) {
    if (!file) return;
    if (file.size > MAX_BYTES) return setError(tr("That file is too large (3 MB at most)."));
    setError(null);
    setFilename(file.name);
    setCsv(await file.text());
  }

  async function submit() {
    setBusy(true);
    setError(null);
    const r = await importApplicants({ source, filename: filename || undefined, csv });
    setBusy(false);
    if (!r.ok) return setError(r.error);
    setLast(r.data);
    setCsv("");
    setFilename("");
    batches.reload();
    external.reload();
  }

  async function withdraw(id: string) {
    const r = await withdrawExternal(id);
    if (!r.ok) setError(r.error);
    external.reload();
  }

  return (
    <div className="space-y-4">
      <Card padded>
        <p className="text-sm text-[var(--color-ink-soft)]">
          {tr("Applicants from another system are deliberated with the same rules as AOSA applicants. Only applicants whose application fee is verified are included. Download the template, fill in one applicant per row, then upload it.")}
        </p>
        <p className="mt-2 text-sm">
          <a href={IMPORT_TEMPLATE_URL} className="underline">
            {tr("Download the template")}
          </a>
        </p>
      </Card>

      <Card padded>
        <Field label={tr("Source system")} hint={tr("Where this list comes from, e.g. the name of the other platform.")}>
          <TextInput value={source} onChange={(e) => setSource(e.target.value)} maxLength={100} />
        </Field>
        <Field label={tr("CSV file")} hint={filename || tr("Choose a file, or paste the rows below.")}>
          <input type="file" accept=".csv,text/csv,text/plain" onChange={(e) => pick(e.target.files?.[0])} />
        </Field>
        <Field label={tr("Or paste CSV")}>
          <TextArea value={csv} onChange={(e) => setCsv(e.target.value)} rows={6} className="font-mono text-xs" />
        </Field>
        {error && <FormError>{error}</FormError>}
        <PrimaryButton disabled={busy || !source.trim() || !csv.trim()} onClick={submit}>
          {busy ? tr("Importing…") : tr("Import")}
        </PrimaryButton>
        {last && (
          <div className="mt-4 rounded-lg border border-[var(--color-line)] p-3">
            <Report b={last} />
          </div>
        )}
      </Card>

      <section>
        <h2 className="mb-2 font-semibold">{tr("Imported applicants")}</h2>
        <TableFrame>
          <thead>
            <tr>
              <Th>{tr("Applicant")}</Th>
              <Th>{tr("Reference")}</Th>
              <Th>{tr("Source")}</Th>
              <Th>{tr("Choices")}</Th>
              <Th>{tr("Status")}</Th>
              <Th className="w-24" />
            </tr>
          </thead>
          <tbody>
            {external.data?.length === 0 && (
              <tr>
                <Td colSpan={6} className="text-[var(--color-ink-soft)]">{tr("Nobody has been imported yet.")}</Td>
              </tr>
            )}
            {external.data?.map((x) => (
              <tr key={x.id}>
                <Td className="font-medium">{x.fullName}</Td>
                <Td className="font-mono text-xs">{x.reference}{x.version > 1 ? ` (v${x.version})` : ""}</Td>
                <Td>{x.source}</Td>
                <Td className="text-xs">{x.choices.map((c) => `${c.rank}. ${c.programName}`).join(" · ")}</Td>
                <Td>
                  <Pill tone={x.status === "ADMITTED" ? "success" : x.status === "WITHDRAWN" ? "muted" : "warning"}>{x.status === "ADMITTED" ? tr("Admitted") : x.status === "WITHDRAWN" ? tr("Withdrawn") : tr("On the list")}</Pill>
                  {!x.feeVerified && x.status === "LISTED" && <span className="ml-2 text-xs text-[var(--color-ink-soft)]">{tr("fee not verified")}</span>}
                </Td>
                <Td className="text-right">
                  {x.status === "LISTED" && (
                    <button type="button" className="text-sm underline" onClick={() => withdraw(x.id)}>
                      {tr("Withdraw")}
                    </button>
                  )}
                </Td>
              </tr>
            ))}
          </tbody>
        </TableFrame>
      </section>

      <section>
        <h2 className="mb-2 font-semibold">{tr("Earlier imports")}</h2>
        <div className="space-y-3">
          {batches.data?.length === 0 && <Card padded>{tr("No imports yet.")}</Card>}
          {batches.data?.map((b) => (
            <Card key={b.id} padded>
              <p className="text-sm font-medium">
                {b.source}
                {b.filename ? ` · ${b.filename}` : ""} <span className="font-normal text-[var(--color-ink-soft)]">· {formatDateTime(b.createdAt)}</span>
              </p>
              <div className="mt-2">
                <Report b={b} />
              </div>
            </Card>
          ))}
        </div>
      </section>
    </div>
  );
}
