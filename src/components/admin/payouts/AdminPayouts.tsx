"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { DateRangeFilter, FilterBar, FilterLabel, FilterSelect, Pager, ResultCount, SearchField, StatStrip, ToneBadge, usePaged } from "@/components/admin/ui";
import { AttachProof, ProofField } from "@/components/payouts/ProofUpload";
import { EMPTY_RANGE, inRange, type DateRange } from "@/lib/admin/filters";
import { Card, EmptyState, PageHeading, TableFrame, Td, Th } from "@/components/ui";
import { Field, FormError, PrimaryButton, SecondaryButton, SelectInput, TextArea, TextInput } from "@/components/Form";
import { money, type PayoutRow, type Statement } from "@/components/payouts/PayoutStatement";
import { useT } from "@/lib/i18n/client";
import { useConfirm } from "@/components/ConfirmProvider";

interface Overview {
  currency: string;
  totals: { earned: number; paidOut: number; owed: number };
  institutions: Statement["balance"][];
  recent: PayoutRow[];
}

const today = () => new Date().toISOString().slice(0, 10);

/**
 * Cheeta administration's payouts desk (/api/admin/payouts): what Cheeta
 * owes each institution from the payments it has collected, a form to
 * record each payout, and the latest payouts. A payout made in error is
 * cancelled with a reason, never deleted.
 */
export function AdminPayouts() {
  const tr = useT();
  const { askReason } = useConfirm();
  const [data, setData] = useState<Overview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [paying, setPaying] = useState<Statement["balance"] | null>(null);
  const [notice, setNotice] = useState("");
  // Filters for the institutions table and, separately, for the payouts table.
  const [iq, setIq] = useState("");
  const [owing, setOwing] = useState("");
  const [isort, setIsort] = useState("owed");
  const [pq, setPq] = useState("");
  const [pstatus, setPstatus] = useState("");
  const [prange, setPrange] = useState<DateRange>(EMPTY_RANGE);

  const shownInstitutions = useMemo(() => {
    const q = iq.trim().toLowerCase();
    const list = (data?.institutions ?? []).filter((b) => {
      if (q && !b.institutionName.toLowerCase().includes(q)) return false;
      if (owing === "owed") return b.owed > 0;
      if (owing === "settled") return b.owed <= 0 && b.earned > 0;
      if (owing === "never") return !b.lastPaidOn;
      return true;
    });
    const by: Record<string, (a: (typeof list)[number], b: (typeof list)[number]) => number> = {
      owed: (a, b) => b.owed - a.owed || a.institutionName.localeCompare(b.institutionName),
      name: (a, b) => a.institutionName.localeCompare(b.institutionName),
      earned: (a, b) => b.earned - a.earned,
      last: (a, b) => (b.lastPaidOn ?? "").localeCompare(a.lastPaidOn ?? ""),
    };
    return [...list].sort(by[isort] ?? by.owed);
  }, [data, iq, owing, isort]);
  const shownPayouts = useMemo(() => {
    const q = pq.trim().toLowerCase();
    return (data?.recent ?? []).filter((p) => {
      if (q && !`${p.institutionName} ${p.reference} ${p.recordedBy ?? ""}`.toLowerCase().includes(q)) return false;
      if (pstatus === "paid" && p.cancelled) return false;
      if (pstatus === "cancelled" && !p.cancelled) return false;
      return inRange(p.paidOn, prange);
    });
  }, [data, pq, pstatus, prange]);
  const instPaged = usePaged(shownInstitutions, 25);
  const payPaged = usePaged(shownPayouts, 25);

  const [version, setVersion] = useState(0);
  const load = useCallback(() => setVersion((v) => v + 1), []);
  useEffect(() => {
    let live = true;
    fetch("/api/admin/payouts", { cache: "no-store" })
      .then(async (res) => {
        const body = await res.json().catch(() => ({}));
        if (!live) return;
        if (!res.ok) return setError(body.error ?? "The payouts could not be loaded.");
        setData(body.data);
        setError(null);
      })
      .catch(() => live && setError("The payouts could not be loaded. Check your connection."));
    return () => {
      live = false;
    };
  }, [version]);

  async function cancel(p: PayoutRow) {
    const reason = await askReason({ message: tr("Why is the payout of {amount} to {institution} cancelled? It stays on record and the amount goes back on what is owed.", { amount: money(p.amount), institution: p.institutionName }), confirmLabel: "Cancel payout", tone: "danger" });
    if (!reason?.trim()) return;
    const res = await fetch(`/api/admin/payouts/${encodeURIComponent(p.id)}/cancel`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ reason: reason.trim() }) });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) return setError(body.error ?? "The payout could not be cancelled.");
    setNotice(tr("Payout cancelled."));
    void load();
  }

  return (
    <div className="space-y-6">
      <PageHeading
        title={tr("Payouts")}
        description={tr("Applicants pay everything to Cheeta. Each institution is owed the application fee of every payment Cheeta approved and every tuition payment Cheeta verified; the web fee stays with Cheeta. Record each payout here when you pay an institution.")}
      />
      {error && <FormError>{tr(error)}</FormError>}
      {notice && (
        <p role="status" className="text-sm text-[var(--color-success-strong)]">
          {notice}
        </p>
      )}
      {!data ? (
        !error && <p className="text-sm text-[var(--color-ink-soft)]">{tr("Loading…")}</p>
      ) : (
        <>
          <StatStrip
            columns={3}
            stats={[
              { label: tr("Owed to institutions"), value: money(data.totals.owed) },
              { label: tr("Earned by institutions"), value: money(data.totals.earned), detail: tr("Approved fees and verified tuition") },
              { label: tr("Paid out"), value: money(data.totals.paidOut) },
            ]}
          />

          {paying && (
            <RecordPayout
              // A fresh form for each institution: nothing typed for one carries over to another.
              key={paying.institutionId}
              balance={paying}
              onClose={() => setPaying(null)}
              onDone={(msg) => {
                setPaying(null);
                setNotice(msg);
                void load();
              }}
            />
          )}

          {data.institutions.length === 0 ? (
            <EmptyState message={tr("No institutions yet.")} />
          ) : (
            <>
            <FilterBar
              active={!!(iq || owing || isort !== "owed")}
              onClear={() => (setIq(""), setOwing(""), setIsort("owed"))}
            >
              <SearchField value={iq} onChange={setIq} placeholder="Search by institution name" />
              <FilterSelect label="Balance" value={owing} onChange={setOwing} allLabel="All institutions" options={[{ value: "owed", label: "Owed now" }, { value: "settled", label: "Fully paid" }, { value: "never", label: "Never paid out" }]} />
              <FilterLabel label={tr("Sort by")}>
                <SelectInput value={isort} onChange={(e) => setIsort(e.target.value)}>
                  <option value="owed">{tr("Most owed first")}</option>
                  <option value="name">{tr("Name (A–Z)")}</option>
                  <option value="earned">{tr("Most earned first")}</option>
                  <option value="last">{tr("Latest payout first")}</option>
                </SelectInput>
              </FilterLabel>
            </FilterBar>
            <ResultCount shown={shownInstitutions.length} total={data.institutions.length} noun={tr("institutions")} />
            {shownInstitutions.length === 0 ? <EmptyState message={tr("No institution matches these filters.")} /> : (
            <TableFrame>
              <thead>
                <tr>
                  <Th>{tr("Institution")}</Th>
                  <Th className="text-right">{tr("Application fees")}</Th>
                  <Th className="text-right">{tr("Tuition")}</Th>
                  <Th className="text-right">{tr("Paid out")}</Th>
                  <Th className="text-right">{tr("Owed now")}</Th>
                  <Th>{tr("Last payout")}</Th>
                  <Th />
                </tr>
              </thead>
              <tbody>
                {instPaged.slice.map((b) => (
                  <tr key={b.institutionId} className="border-t border-[var(--color-line)]">
                    <Td className="font-medium text-[var(--color-ink)]">{b.institutionName}</Td>
                    <Td className="whitespace-nowrap text-right tabular-nums">{money(b.applicationFees)}</Td>
                    <Td className="whitespace-nowrap text-right tabular-nums">{money(b.tuition)}</Td>
                    <Td className="whitespace-nowrap text-right tabular-nums">{money(b.paidOut)}</Td>
                    <Td className={`whitespace-nowrap text-right font-semibold tabular-nums ${b.owed > 0 ? "text-[var(--color-ink)]" : "text-[var(--color-ink-faint)]"}`}>{money(b.owed)}</Td>
                    <Td>{b.lastPaidOn ?? "—"}</Td>
                    <Td className="whitespace-nowrap text-right">
                      <Link href={`/admin/payouts/${encodeURIComponent(b.institutionId)}`} aria-label={tr("Statement for {institution}", { institution: b.institutionName })} className="mr-3 text-sm underline underline-offset-4">
                        {tr("Statement")}
                      </Link>
                      {b.owed > 0 && (
                        <button type="button" aria-label={tr("Record payout to {institution}", { institution: b.institutionName })} onClick={() => {
                            setPaying(b);
                            setNotice("");
                            window.scrollTo({ top: 0, behavior: "smooth" });
                          }} className="text-sm font-medium text-[var(--color-brand-strong)] underline underline-offset-4">
                          {tr("Record payout")}
                        </button>
                      )}
                    </Td>
                  </tr>
                ))}
              </tbody>
            </TableFrame>
            )}
            <Pager page={instPaged.page} pages={instPaged.pages} setPage={instPaged.setPage} pageSize={instPaged.pageSize} setPageSize={instPaged.setPageSize} total={instPaged.total} from={instPaged.from} to={instPaged.to} />
            </>
          )}

          <section className="space-y-3">
            <p className="text-lg font-semibold tracking-tight text-[var(--color-ink)]">{tr("Latest payouts")}</p>
            {data.recent.length === 0 ? (
              <EmptyState message={tr("No payouts recorded yet.")} />
            ) : (
              <>
              <FilterBar
                active={!!(pq || pstatus || prange.from || prange.to)}
                onClear={() => (setPq(""), setPstatus(""), setPrange(EMPTY_RANGE))}
              >
                <SearchField value={pq} onChange={setPq} placeholder="Institution, reference or who recorded it" />
                <FilterSelect label="Status" value={pstatus} onChange={setPstatus} options={[{ value: "paid", label: "Paid" }, { value: "cancelled", label: "Cancelled" }]} />
                <DateRangeFilter value={prange} onChange={setPrange} label="Paid on" />
              </FilterBar>
              <ResultCount shown={shownPayouts.length} total={data.recent.length} noun={tr("payouts")} />
              {shownPayouts.length === 0 ? <EmptyState message={tr("No payout matches these filters.")} /> : (
              <TableFrame>
                <thead>
                  <tr>
                    <Th>{tr("Paid on")}</Th>
                    <Th>{tr("Institution")}</Th>
                    <Th className="text-right">{tr("Amount")}</Th>
                    <Th>{tr("Reference")}</Th>
                    <Th>{tr("Recorded by")}</Th>
                    <Th>{tr("Proof")}</Th>
                    <Th>{tr("Status")}</Th>
                    <Th />
                  </tr>
                </thead>
                <tbody>
                  {payPaged.slice.map((p) => (
                    <tr key={p.id} className="border-t border-[var(--color-line)]">
                      <Td>{p.paidOn}</Td>
                      <Td>{p.institutionName}</Td>
                      <Td className={`whitespace-nowrap text-right tabular-nums ${p.cancelled ? "text-[var(--color-ink-faint)] line-through" : ""}`}>{money(p.amount)}</Td>
                      <Td className="font-mono text-xs">{p.reference}</Td>
                      <Td>{p.recordedBy ?? "—"}</Td>
                      <Td>
                        {p.proofUrl ? (
                          <a href={p.proofUrl} target="_blank" rel="noopener noreferrer" className="text-sm underline underline-offset-4">
                            {tr("View proof")}
                          </a>
                        ) : (
                          <span className="text-xs text-[var(--color-ink-faint)]">{tr("No proof attached")}</span>
                        )}
                        <div className="mt-1">
                          <AttachProof payoutId={p.id} hasProof={!!p.proofUrl} onDone={load} />
                        </div>
                      </Td>
                      <Td>{p.cancelled ? <ToneBadge tone="danger">{tr("Cancelled")}</ToneBadge> : <ToneBadge tone="success">{tr("Paid")}</ToneBadge>}</Td>
                      <Td>
                        {!p.cancelled && (
                          <button type="button" onClick={() => void cancel(p)} className="text-sm text-[var(--color-danger)] underline underline-offset-4">
                            {tr("Cancel")}
                          </button>
                        )}
                      </Td>
                    </tr>
                  ))}
                </tbody>
              </TableFrame>
              )}
              <Pager page={payPaged.page} pages={payPaged.pages} setPage={payPaged.setPage} pageSize={payPaged.pageSize} setPageSize={payPaged.setPageSize} total={payPaged.total} from={payPaged.from} to={payPaged.to} />
              </>
            )}
          </section>
        </>
      )}
    </div>
  );
}

/** The form for one payout to one institution, with its verified payout accounts to choose from. */
function RecordPayout({ balance, onClose, onDone }: { balance: Statement["balance"]; onClose: () => void; onDone: (notice: string) => void }) {
  const tr = useT();
  const { confirm: ask } = useConfirm();
  const [accounts, setAccounts] = useState<Statement["payoutAccounts"] | null>(null);
  const [unpaid, setUnpaid] = useState<Statement["earned"]>([]);
  const [paidAlready, setPaidAlready] = useState<{ e: Statement["earned"][number]; reference: string }[]>([]);
  const [loose, setLoose] = useState<{ reference: string; amount: number }[]>([]);
  const [mode, setMode] = useState<"amount" | "payments">("payments");
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [form, setForm] = useState({ amount: String(balance.owed), paidOn: today(), reference: "", payoutAccountId: "", note: "" });
  const [proof, setProof] = useState<{ id: string; name: string } | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    fetch(`/api/admin/payouts/institutions/${encodeURIComponent(balance.institutionId)}`, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((b) => {
        const list: Statement["payoutAccounts"] = b?.data?.payoutAccounts ?? [];
        setAccounts(list);
        const st = (b?.data ?? { earned: [], payouts: [] }) as Statement;
        setUnpaid(st.earned.filter((e) => !e.payoutId));
        setPaidAlready(st.earned.filter((e) => e.payoutId).map((e) => ({ e, reference: st.payouts.find((p) => p.id === e.payoutId)?.reference ?? "" })));
        setLoose(st.payouts.filter((p) => !p.cancelled && !p.items?.length).map((p) => ({ reference: p.reference, amount: p.amount })));
        if (list.length === 1) setForm((f) => ({ ...f, payoutAccountId: list[0].id }));
      })
      .catch(() => setAccounts([]));
  }, [balance.institutionId]);

  const set = (k: keyof typeof form, v: string) => {
    setForm((f) => ({ ...f, [k]: v }));
    setErrors((e) => ({ ...e, [k]: "" }));
  };

  const keyOf = (e: Statement["earned"][number]) => `${e.itemKind}:${e.id}`;
  const pickedTotal = unpaid.filter((e) => picked.has(keyOf(e))).reduce((t, e) => t + e.amount, 0);
  const byPayments = mode === "payments" && unpaid.length > 0;
  const togglePicked = (k: string) =>
    setPicked((p) => {
      const n = new Set(p);
      if (n.has(k)) n.delete(k);
      else n.add(k);
      return n;
    });

  async function save() {
    if (!(await ask({ message: tr("Record this payout to {institution}? It is shown to the institution and counted as paid.", { institution: balance.institutionName }), confirmLabel: "Record payout" }))) return;
    setSaving(true);
    setFormError(null);
    if (!proof) {
      setErrors({ proofFileId: tr("Attach the proof of payment (the receipt or transfer slip).") });
      setSaving(false);
      return;
    }
    if (byPayments && picked.size === 0) {
      setErrors({ items: "Tick the payments this transfer covers." });
      setSaving(false);
      return;
    }
    try {
      const res = await fetch("/api/admin/payouts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ institutionId: balance.institutionId, ...(byPayments ? { items: unpaid.filter((e) => picked.has(keyOf(e))).map((e) => ({ kind: e.itemKind, paymentId: e.id })) } : { amount: Number(form.amount.replace(/[\s,]/g, "")) }), paidOn: form.paidOn, reference: form.reference, payoutAccountId: form.payoutAccountId || null, note: form.note, proofFileId: proof.id }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErrors(body.fieldErrors ?? {});
        setFormError(body.fieldErrors ? null : (body.error ?? "The payout could not be recorded."));
      } else onDone(tr("Payout of {amount} to {institution} recorded. The institution has been notified.", { amount: money(byPayments ? pickedTotal : Number(form.amount.replace(/[\s,]/g, ""))), institution: balance.institutionName }));
    } catch {
      setFormError("The payout could not be recorded. Check your connection and try again.");
    }
    setSaving(false);
  }

  return (
    <Card>
      <p className="text-lg font-semibold tracking-tight text-[var(--color-ink)]">{tr("Record a payout to {institution}", { institution: balance.institutionName })}</p>
      <p className="mt-1 text-sm text-[var(--color-ink-soft)]">{tr("Cheeta owes {amount}. Record the payout once the money has been sent.", { amount: money(balance.owed) })}</p>
      <div className="mt-4 grid gap-4 sm:grid-cols-2">
        {unpaid.length > 0 && (
          <div className="sm:col-span-2">
            <div className="flex flex-wrap gap-4 text-sm text-[var(--color-ink)]" role="radiogroup" aria-label={tr("How the payout is made up")}>
              <label className="flex items-center gap-2">
                <input type="radio" checked={mode === "payments"} onChange={() => setMode("payments")} />
                {tr("One transfer for several students' payments")}
              </label>
              <label className="flex items-center gap-2">
                <input type="radio" checked={mode === "amount"} onChange={() => setMode("amount")} />
                {tr("An amount, not tied to payments")}
              </label>
            </div>
          </div>
        )}
        {byPayments && loose.length > 0 && (
          <p role="alert" className="sm:col-span-2 rounded-lg border border-[var(--color-line-strong)] bg-[var(--color-paper)] px-3 py-2 text-sm text-[var(--color-ink)]">
            {tr("Earlier payouts recorded as an amount ({list}) aren't tied to payments yet. Tie them to the payments they settled first (Payouts → Statement), so nothing is paid twice.", { list: loose.map((p) => `${p.reference}, ${money(p.amount)}`).join("; ") })}
          </p>
        )}
        {byPayments ? (
          <div className="sm:col-span-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm font-medium text-[var(--color-ink)]">{tr("Payments this transfer covers")}</p>
              <button type="button" className="text-sm underline underline-offset-4" onClick={() => setPicked(picked.size === unpaid.length ? new Set() : new Set(unpaid.map(keyOf)))}>
                {picked.size === unpaid.length ? tr("Clear all") : tr("Select all")}
              </button>
            </div>
            <div className="mt-2 max-h-72 overflow-y-auto rounded-xl border border-[var(--color-line)]">
              <table className="w-full text-sm">
                <tbody>
                  {paidAlready.map(({ e, reference }) => (
                    <tr key={keyOf(e)} className="border-b border-[var(--color-line)] text-[var(--color-ink-faint)] last:border-0">
                      <td className="w-10 px-3 py-2">
                        <input type="checkbox" disabled checked aria-label={`${e.student} ${e.reference}`} />
                      </td>
                      <td className="px-2 py-2">
                        {e.student}
                        <span className="block text-xs">{tr(e.kind)} · {e.reference} · {tr("Paid in")} {reference}</span>
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">{money(e.amount)}</td>
                    </tr>
                  ))}
                  {unpaid.map((e) => (
                    <tr key={keyOf(e)} className="border-b border-[var(--color-line)] last:border-0">
                      <td className="w-10 px-3 py-2">
                        <input type="checkbox" aria-label={`${e.student} ${e.reference}`} checked={picked.has(keyOf(e))} onChange={() => togglePicked(keyOf(e))} />
                      </td>
                      <td className="px-2 py-2 text-[var(--color-ink)]">
                        {e.student}
                        <span className="block text-xs text-[var(--color-ink-faint)]">{tr(e.kind)} · {e.reference}</span>
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">{money(e.amount)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="mt-2 text-sm text-[var(--color-ink)]">
              {tr("{count} selected, total {amount}", { count: picked.size, amount: money(pickedTotal) })}
            </p>
            {errors.items && <p className="mt-1 text-xs text-[var(--color-danger-strong)]">{tr(errors.items)}</p>}
            {errors.amount && <p className="mt-1 text-xs text-[var(--color-danger-strong)]">{tr(errors.amount)}</p>}
          </div>
        ) : (
          <Field label={tr("Amount (XAF)")} required error={errors.amount}>
            <TextInput inputMode="numeric" value={form.amount} onChange={(e) => set("amount", e.target.value)} />
          </Field>
        )}
        <Field label={tr("Paid on")} required error={errors.paidOn}>
          <TextInput type="date" max={today()} value={form.paidOn} onChange={(e) => set("paidOn", e.target.value)} />
        </Field>
        <Field label={tr("Paid into")} error={errors.payoutAccountId} hint={accounts && accounts.length === 0 ? tr("This institution has no verified payout account yet.") : undefined}>
          <SelectInput value={form.payoutAccountId} onChange={(e) => set("payoutAccountId", e.target.value)} disabled={!accounts?.length}>
            <option value="">{accounts === null ? tr("Loading…") : tr("Not specified")}</option>
            {accounts?.map((a) => (
              <option key={a.id} value={a.id}>
                {a.label} · {a.provider} · {a.accountNumber}
              </option>
            ))}
          </SelectInput>
        </Field>
        <Field label={tr("Transaction reference")} required error={errors.reference}>
          <TextInput value={form.reference} onChange={(e) => set("reference", e.target.value)} />
        </Field>
        <div className="sm:col-span-2">
          <Field label={tr("Proof of payment")} required error={errors.proofFileId} hint={tr("The bank receipt or transfer slip. The institution can open it.")}>
            <ProofField value={proof} onChange={setProof} />
          </Field>
        </div>
        <div className="sm:col-span-2">
          <Field label={tr("Note")} error={errors.note}>
            <TextArea rows={2} value={form.note} onChange={(e) => set("note", e.target.value)} />
          </Field>
        </div>
      </div>
      {formError && (
        <div className="mt-3">
          <FormError>{tr(formError)}</FormError>
        </div>
      )}
      <div className="mt-4 flex gap-2">
        <PrimaryButton disabled={saving} onClick={() => void save()}>
          {saving ? tr("Saving…") : tr("Record payout")}
        </PrimaryButton>
        <SecondaryButton onClick={onClose}>{tr("Cancel")}</SecondaryButton>
      </div>
    </Card>
  );
}
