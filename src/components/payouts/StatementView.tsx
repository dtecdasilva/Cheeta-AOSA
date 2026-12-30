"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { PageHeading } from "@/components/ui";
import { PrimaryButton, SecondaryButton } from "@/components/Form";
import { FormError } from "@/components/Form";
import { money, PayoutStatement, type PayInFocus, type PayoutRow, type Statement } from "@/components/payouts/PayoutStatement";
import { useT } from "@/lib/i18n/client";
import { PayInConfirmation } from "@/components/payouts/PayInConfirmation";
import { ToneBadge } from "@/components/admin/ui";
import { useConfirm } from "@/components/ConfirmProvider";

/**
 * Loads one institution's payout statement from `url` and shows it. Cheeta
 * administration passes `admin` to get a back link and the cancel button.
 */
export function StatementView({ url, admin = false, focus }: { url: string; admin?: boolean; focus?: PayInFocus }) {
  const tr = useT();
  const { confirm, askReason } = useConfirm();
  const [s, setS] = useState<Statement | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [version, setVersion] = useState(0);
  const load = useCallback(() => setVersion((v) => v + 1), []);
  useEffect(() => {
    let live = true;
    fetch(url, { cache: "no-store" })
      .then(async (res) => {
        const body = await res.json().catch(() => ({}));
        if (!live) return;
        if (!res.ok) return setError(body.error ?? "The statement could not be loaded.");
        setS(body.data);
        setError(null);
      })
      .catch(() => live && setError("The statement could not be loaded. Check your connection."));
    return () => {
      live = false;
    };
  }, [url, version]);

  // Tying a payout recorded as a plain amount to the payments it settled (Cheeta administration only).
  const [tying, setTying] = useState<PayoutRow | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [tieError, setTieError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const keyOf = (e: Statement["earned"][number]) => `${e.itemKind}:${e.id}`;
  const open = s?.earned.filter((e) => !e.payoutId) ?? [];
  const pickedTotal = open.filter((e) => picked.has(keyOf(e))).reduce((t, e) => t + e.amount, 0);

  const selected = focus ? s?.earned.find((e) => e.itemKind === "FEE" && e.applicationInstitutionId === focus.applicationId) : undefined;

  async function tie() {
    if (!tying) return;
    if (!(await confirm({ message: tr("Tie this payout to the ticked payments? They stop showing as unpaid."), confirmLabel: "Save" }))) return;
    setSaving(true);
    setTieError(null);
    const items = open.filter((e) => picked.has(keyOf(e))).map((e) => ({ kind: e.itemKind, paymentId: e.id }));
    const res = await fetch(`/api/admin/payouts/${encodeURIComponent(tying.id)}/allocate`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ items }) });
    const body = await res.json().catch(() => ({}));
    setSaving(false);
    if (!res.ok) return setTieError(body.fieldErrors?.items ?? body.error ?? "The payout could not be tied to payments.");
    setTying(null);
    setPicked(new Set());
    void load();
  }

  async function cancel(p: PayoutRow) {
    const reason = await askReason({ message: tr("Why is the payout of {amount} to {institution} cancelled? It stays on record and the amount goes back on what is owed.", { amount: money(p.amount), institution: p.institutionName }), confirmLabel: "Cancel payout", tone: "danger" });
    if (!reason?.trim()) return;
    const res = await fetch(`/api/admin/payouts/${encodeURIComponent(p.id)}/cancel`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ reason: reason.trim() }) });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) return setError(body.error ?? "The payout could not be cancelled.");
    void load();
  }

  return (
    <div className="space-y-6">
      {admin && (
        <Link href="/admin/payouts" className="text-sm underline underline-offset-4">
          ← {tr("All payouts")}
        </Link>
      )}
      <PageHeading
        title={admin ? (s ? tr("Payouts to {institution}", { institution: s.balance.institutionName }) : tr("Payouts")) : tr("Pay-ins")}
        description={
          admin
            ? tr("What Cheeta owes this institution, how that figure is made up, and every payout recorded.")
            : tr("Applicants pay Cheeta AOSA. Cheeta pays you the application fee of every payment it approves and every tuition payment it verifies, into your verified pay-in accounts. This is what Cheeta owes you and what it has paid.")
        }
      />
      {error && <FormError>{tr(error)}</FormError>}
      {tying && s && (
        <section className="rounded-xl border border-[var(--color-line-strong)] bg-[var(--color-surface)] p-5">
          <h2 className="text-base font-semibold text-[var(--color-ink)]">{tr("Which payments did {reference} settle?", { reference: tying.reference })}</h2>
          <p className="mt-1 text-sm text-[var(--color-ink-soft)]">
            {tr("This payout of {amount} was recorded as an amount only. Tick the payments it covered, adding up to exactly that. The money isn't paid again: they simply stop showing as unpaid.", { amount: money(tying.amount) })}
          </p>
          <div className="mt-3 max-h-72 overflow-y-auto rounded-xl border border-[var(--color-line)]">
            <table className="w-full text-sm">
              <tbody>
                {s.earned.map((e) => {
                  const paidIn = e.payoutId ? s.payouts.find((p) => p.id === e.payoutId)?.reference : null;
                  return (
                    <tr key={keyOf(e)} className={`border-b border-[var(--color-line)] last:border-0 ${e.payoutId ? "text-[var(--color-ink-faint)]" : ""}`}>
                      <td className="w-10 px-3 py-2">
                        <input type="checkbox" disabled={!!e.payoutId} aria-label={`${e.student} ${e.reference}`} checked={picked.has(keyOf(e))} onChange={() => setPicked((p) => { const n = new Set(p); if (n.has(keyOf(e))) n.delete(keyOf(e)); else n.add(keyOf(e)); return n; })} />
                      </td>
                      <td className="px-2 py-2">
                        {e.student}
                        <span className="block text-xs">{tr(e.kind)} · {e.reference}{paidIn ? ` · ${tr("Paid in")} ${paidIn}` : ""}</span>
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">{money(e.amount)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p className="mt-2 text-sm text-[var(--color-ink)]">{tr("{count} selected, total {amount}", { count: picked.size, amount: money(pickedTotal) })}</p>
          {tieError && <FormError>{tr(tieError)}</FormError>}
          <div className="mt-3 flex gap-3">
            <PrimaryButton onClick={() => void tie()} disabled={saving || pickedTotal !== tying.amount}>{tr("Save")}</PrimaryButton>
            <SecondaryButton onClick={() => { setTying(null); setPicked(new Set()); setTieError(null); }}>{tr("Cancel")}</SecondaryButton>
          </div>
        </section>
      )}
      {selected && (
        <section aria-labelledby="selected-pay-in" className="rounded-xl border-2 border-[var(--color-brand)] bg-[var(--color-surface)] p-4 sm:p-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 id="selected-pay-in" className="text-base font-semibold text-[var(--color-ink)]">{tr("Selected payment")}</h2>
              <p className="mt-1 text-sm text-[var(--color-ink)]">{selected.student} · {money(selected.amount)}</p>
              <p className="mt-0.5 text-xs text-[var(--color-ink-soft)]">{tr("Payment reference")}: <span className="font-mono">{focus!.reference || "—"}</span></p>
              <p className="mt-0.5 text-xs text-[var(--color-ink-soft)]">{tr("Cheeta Code")}: <span className="font-mono">{selected.bankCode}</span></p>
            </div>
            {!selected.payoutId && <ToneBadge tone="info">{tr("Waiting for Cheeta")}</ToneBadge>}
          </div>
          <div className="mt-3">
            <PayInConfirmation e={selected} onDone={load} />
          </div>
        </section>
      )}
      {!s ? !error && <p className="text-sm text-[var(--color-ink-soft)]">{tr("Loading…")}</p> : <PayoutStatement admin={admin} s={s} focus={focus} onConfirmed={admin ? undefined : load} onCancel={admin ? (p) => void cancel(p) : undefined} onAllocate={admin ? (p) => { setTying(p); setPicked(new Set()); setTieError(null); } : undefined} onProofChanged={admin ? load : undefined} />}
    </div>
  );
}
