"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { runDeliberation } from "@/lib/institution/deliberation";
import { useRuleOptions, useRules } from "@/lib/institution/rules";
import { Card, RowAction } from "@/components/ui";
import { Field, FormError, SelectInput, TextArea, PrimaryButton } from "@/components/Form";
import { useT } from "@/lib/i18n/client";

/**
 * Runs the deliberation over the Deliberation List with every active
 * admission rule you leave ticked (POST /api/institution/deliberation/runs). Where a program
 * has fewer places than qualified applicants, they are ranked by the
 * criterion chosen here, then by date of submission. A run only proposes:
 * nothing is offered until it is published.
 */
export default function RunDeliberation() {
  const tr = useT();
  const router = useRouter();
  const { data: rules } = useRules();
  const { data: options } = useRuleOptions();
  const [rankBy, setRankBy] = useState("");
  const [thenBy, setThenBy] = useState("");
  const [notes, setNotes] = useState("");
  const [left, setLeft] = useState<Set<string>>(new Set()); // active rules unticked for this run
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const active = (rules ?? []).filter((r) => r.status === "ACTIVE");
  const chosen = active.filter((r) => !left.has(r.id));
  const rankable = (options?.criteria ?? []).filter((c) => c.kind === "number" || c.kind === "grade");

  async function run() {
    setBusy(true);
    setError(null);
    const r = await runDeliberation({ rankBy: rankBy || undefined, thenBy: rankBy && thenBy ? thenBy : undefined, notes: notes || undefined, ruleIds: chosen.map((r) => r.id) });
    setBusy(false);
    if (r.ok) router.push(`/institution/deliberations/${r.data.id}`);
    else {
      setError(r.error);
      setConfirming(false);
    }
  }

  return (
    <div className="space-y-4">
      <Card>
        <p className="font-medium">{tr("Rules to apply in this run")}</p>
        {active.length > 1 && <p className="mt-1 text-xs text-[var(--color-ink-soft)]">{tr("Every active rule is ticked. Untick a rule to leave it out of this run only; it stays active. The run records which rules it used.")}</p>}
        {!rules && <p className="mt-2 text-sm text-[var(--color-ink-soft)]">{tr("Loading…")}</p>}
        {rules && active.length === 0 && (
          <p className="mt-2 text-sm text-[var(--color-ink-soft)]">
            {tr("No active rules: everyone who meets the general conditions competes for their choices' places.")}{" "}
            <Link href="/institution/rules" className="underline">
              {tr("Admission rules")}
            </Link>
          </p>
        )}
        {active.length > 0 && chosen.length === 0 && <p className="mt-2 text-sm text-[var(--color-warning,#b45309)]">{tr("No rule is ticked: this run applies no rules.")}</p>}
        <ul className="mt-2 space-y-1 text-sm">
          {active.map((r) => (
            <li key={r.id} className={left.has(r.id) ? "opacity-60" : ""}>
              <label className="mr-2 inline-flex items-center gap-2">
                <input type="checkbox" checked={!left.has(r.id)} onChange={(e) => setLeft((p) => { const n = new Set(p); if (e.target.checked) n.delete(r.id); else n.add(r.id); return n; })} aria-label={r.name} />
              </label>
              <span className="font-medium">{r.name}</span> <span className="text-[var(--color-ink-soft)]">{tr("(version {version})", { version: r.current?.version ?? 1 })}</span>
              {r.current && <span className="text-[var(--color-ink-soft)]"> — {r.current.summary}</span>}
            </li>
          ))}
        </ul>
      </Card>

      <Card>
        <Field label={tr("Rank applicants by")} hint={tr("Used where a program has fewer places than qualified applicants. Ties, and runs without a criterion, go by date of submission.")}>
          <SelectInput value={rankBy} onChange={(e) => setRankBy(e.target.value)}>
            <option value="">{tr("Date of submission only")}</option>
            {rankable.map((c) => (
              <option key={c.key} value={c.key}>
                {tr(c.group)}: {tr(c.label)}
              </option>
            ))}
          </SelectInput>
        </Field>

        {rankBy && (
          <Field label={tr("Then break ties by")} hint={tr("Used when two applicants have the same value above, before date of submission.")}>
            <SelectInput value={thenBy} onChange={(e) => setThenBy(e.target.value)}>
              <option value="">{tr("Date of submission only")}</option>
              {rankable.filter((c) => c.key !== rankBy).map((c) => (
                <option key={c.key} value={c.key}>
                  {tr(c.group)}: {tr(c.label)}
                </option>
              ))}
            </SelectInput>
          </Field>
        )}

        <Field label={tr("Notes (optional)")}>
          <TextArea value={notes} onChange={(e) => setNotes(e.target.value)} />
        </Field>

        {error && <FormError>{error}</FormError>}
        <div className="flex items-center gap-3">
          <PrimaryButton onClick={() => setConfirming(true)} disabled={busy}>
            {tr("Run deliberation")}
          </PrimaryButton>
          <RowAction onClick={() => router.push("/institution/deliberations")}>{tr("Cancel")}</RowAction>
        </div>
      </Card>

      {confirming && (
        <Card>
          <div className="text-sm">{tr("Run the deliberation now? Every applicant on the Deliberation List is assessed. Nothing is offered until you publish the run.")}</div>
          <div className="mt-3 flex items-center gap-3">
            <PrimaryButton onClick={run} disabled={busy}>
              {busy ? tr("Running…") : tr("Confirm and run")}
            </PrimaryButton>
            <RowAction onClick={() => setConfirming(false)}>{tr("Cancel")}</RowAction>
          </div>
        </Card>
      )}
    </div>
  );
}
