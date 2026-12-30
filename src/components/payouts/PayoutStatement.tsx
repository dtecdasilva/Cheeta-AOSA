"use client";

import { useMemo, useState } from "react";
import { DateRangeFilter, FilterBar, FilterSelect, Pager, ResultCount, SearchField, StatStrip, ToneBadge, usePaged } from "@/components/admin/ui";
import { AttachProof } from "@/components/payouts/ProofUpload";
import { PayInConfirmation } from "@/components/payouts/PayInConfirmation";
import type { PaymentConfirmationStatus } from "@/lib/payments/confirmation";
import { EMPTY_RANGE, inRange, type DateRange } from "@/lib/admin/filters";
import { EmptyState, TableFrame, Td, Th } from "@/components/ui";
import { formatAmount } from "@/lib/currency/data";
import { useT } from "@/lib/i18n/client";

export interface PayoutRow {
  id: string;
  institutionId: string;
  institutionName: string;
  amount: number;
  currency: string;
  paidOn: string;
  reference: string;
  note: string;
  payoutAccount: { label: string; provider: string; accountNumber: string } | null;
  recordedBy: string | null;
  /** Cheeta's proof of payment (the receipt or transfer slip); null when none was attached. */
  proofUrl?: string | null;
  recordedAt: string;
  cancelled: { at: string; reason: string } | null;
  /** The payments this payout lists, when it was recorded against specific payments. */
  items?: { kind: "FEE" | "TUITION"; paymentId: string; amount: number }[];
}

export interface Statement {
  currency: string;
  balance: { institutionId: string; institutionName: string; applicationFees: number; tuition: number; earned: number; paidOut: number; owed: number; lastPaidOn: string | null };
  earned: { id: string; kind: "Application fee" | "Tuition"; itemKind: "FEE" | "TUITION"; payoutId: string | null; at: string | null; bankCode: string; reference: string; student: string; amount: number; applicationInstitutionId?: string | null; confirmation?: { status: PaymentConfirmationStatus; note: string } | null }[];
  payouts: PayoutRow[];
  payoutAccounts: { id: string; type: string; label: string; provider: string; accountName: string; accountNumber: string }[];
}

/** The transaction Pay-ins was opened on, from an application review. */
export interface PayInFocus {
  reference: string;
  applicationId: string;
}

export const money = (n: number) => formatAmount(n, "XAF");
const day = (iso: string | null) => (iso ? iso.slice(0, 10) : "—");

/**
 * What Cheeta owes one institution and how that figure is made up: every
 * payment that counts towards it (approved application fees, verified
 * tuition) and every payout. Shown to Cheeta administration and to the
 * institution itself.
 */
export function PayoutStatement({ s, onCancel, onAllocate, onProofChanged, onConfirmed, focus, admin = false }: { onConfirmed?: () => void; focus?: PayInFocus; admin?: boolean; s: Statement; onCancel?: (p: PayoutRow) => void; onAllocate?: (p: PayoutRow) => void; onProofChanged?: () => void }) {
  const tr = useT();
  const pw = (adminText: string, institutionText: string, vars?: Record<string, string | number>) => tr(admin ? adminText : institutionText, vars);
  const b = s.balance;
  // Filters for the payouts table and, separately, for the payments that count towards the balance.
  const [pq, setPq] = useState(focus?.reference ?? "");
  const [pstatus, setPstatus] = useState("");
  const [prange, setPrange] = useState<DateRange>(EMPTY_RANGE);
  const [eq, setEq] = useState(focus?.reference ?? "");
  const [ekind, setEkind] = useState("");
  const [epaid, setEpaid] = useState("");
  const [erange, setErange] = useState<DateRange>(EMPTY_RANGE);
  const payouts = useMemo(() => {
    const q = pq.trim().toLowerCase();
    return s.payouts.filter((p) => {
      if (q && !`${p.reference} ${p.note} ${p.recordedBy ?? ""} ${p.payoutAccount?.label ?? ""} ${p.payoutAccount?.accountNumber ?? ""}`.toLowerCase().includes(q)) return false;
      if (pstatus === "paid" && p.cancelled) return false;
      if (pstatus === "cancelled" && !p.cancelled) return false;
      return inRange(p.paidOn, prange);
    });
  }, [s.payouts, pq, pstatus, prange]);
  const earned = useMemo(() => {
    const q = eq.trim().toLowerCase();
    return s.earned.filter((e) => {
      if (q && !`${e.student} ${e.reference} ${e.bankCode} ${s.payouts.find((p) => p.id === e.payoutId)?.reference ?? ""}`.toLowerCase().includes(q)) return false;
      if (ekind && e.itemKind !== ekind) return false;
      if (epaid === "paid" && !e.payoutId) return false;
      if (epaid === "unpaid" && e.payoutId) return false;
      return inRange(e.at ?? "", erange);
    });
  }, [s.earned, s.payouts, eq, ekind, epaid, erange]);
  const payoutPaged = usePaged(payouts, 15);
  const earnedPaged = usePaged(earned, 25);
  return (
    <div className="space-y-6">
      <StatStrip
        stats={[
          { label: tr("Owed now"), value: money(b.owed), detail: b.lastPaidOn ? pw("Last payout {date}", "Last pay-in {date}", { date: b.lastPaidOn }) : pw("No payout yet", "No pay-in yet") },
          { label: tr("Application fees"), value: money(b.applicationFees), detail: tr("Approved by Cheeta") },
          { label: tr("Tuition"), value: money(b.tuition), detail: tr("Verified by Cheeta") },
          { label: pw("Paid out", "Received"), value: money(b.paidOut) },
        ]}
      />

      <section className="space-y-3">
        <div>
          <p className="text-lg font-semibold tracking-tight text-[var(--color-ink)]">{pw("Payouts", "Pay-ins")}</p>
          <p className="mt-0.5 text-sm text-[var(--color-ink-soft)]">{pw("Money Cheeta has sent. A cancelled payout stays listed and no longer counts.", "Money Cheeta has sent you. A cancelled pay-in stays listed and no longer counts.")}</p>
        </div>
        {s.payouts.length === 0 ? (
          <EmptyState message={pw("No payouts yet.", "No pay-ins yet.")} />
        ) : (
          <>
          <FilterBar active={!!(pq || pstatus || prange.from || prange.to)} onClear={() => (setPq(""), setPstatus(""), setPrange(EMPTY_RANGE))}>
            <SearchField value={pq} onChange={setPq} placeholder="Reference, account or note" />
            <FilterSelect label="Status" value={pstatus} onChange={setPstatus} options={[{ value: "paid", label: "Paid" }, { value: "cancelled", label: "Cancelled" }]} />
            <DateRangeFilter value={prange} onChange={setPrange} label="Paid on" />
          </FilterBar>
          <ResultCount shown={payouts.length} total={s.payouts.length} noun={pw("payouts", "pay-ins")} />
          {payouts.length === 0 ? <EmptyState message={pw("No payout matches these filters.", "No pay-in matches these filters.")} /> : (
          <TableFrame>
            <thead>
              <tr>
                <Th>{tr("Paid on")}</Th>
                <Th>{tr("Amount")}</Th>
                <Th>{tr("Reference")}</Th>
                <Th>{tr("Paid into")}</Th>
                <Th>{tr("Proof")}</Th>
                <Th>{tr("Status")}</Th>
                {onCancel && <Th />}
              </tr>
            </thead>
            <tbody>
              {payoutPaged.slice.map((p) => (
                <tr key={p.id} className={`border-t border-[var(--color-line)] align-top ${focus && p.reference === focus.reference ? "bg-[var(--color-paper)]" : ""}`}>
                  <Td>{p.paidOn}</Td>
                  <Td className={`whitespace-nowrap tabular-nums ${p.cancelled ? "text-[var(--color-ink-faint)] line-through" : ""}`}>{money(p.amount)}</Td>
                  <Td>
                    <span className="font-mono text-xs">{p.reference}</span>
                    {!!p.items?.length && (
                      <details className="mt-1 text-xs text-[var(--color-ink-soft)]">
                        <summary className="cursor-pointer underline underline-offset-4">{tr("{count} payments included", { count: p.items.length })}</summary>
                        <ul className="mt-1 space-y-0.5">
                          {p.items.map((i) => {
                            const e = s.earned.find((x) => x.id === i.paymentId && x.itemKind === i.kind);
                            return (
                              <li key={`${i.kind}:${i.paymentId}`} className="flex justify-between gap-4">
                                <span>{e ? `${e.student} · ${e.reference}` : i.paymentId}</span>
                                <span className="tabular-nums">{money(i.amount)}</span>
                              </li>
                            );
                          })}
                        </ul>
                      </details>
                    )}
                    {p.note && <p className="mt-0.5 text-xs text-[var(--color-ink-soft)]">{p.note}</p>}
                  </Td>
                  <Td>{p.payoutAccount ? `${p.payoutAccount.label} · ${p.payoutAccount.accountNumber}` : "—"}</Td>
                  <Td>
                    {p.proofUrl ? (
                      <a href={p.proofUrl} target="_blank" rel="noopener noreferrer" className="text-sm underline underline-offset-4">
                        {tr("View proof")}
                      </a>
                    ) : (
                      <span className="text-xs text-[var(--color-ink-faint)]">{tr("No proof attached")}</span>
                    )}
                    {onProofChanged && (
                      <div className="mt-1">
                        <AttachProof payoutId={p.id} hasProof={!!p.proofUrl} onDone={onProofChanged} />
                      </div>
                    )}
                  </Td>
                  <Td>
                    {p.cancelled ? (
                      <>
                        <ToneBadge tone="danger">{tr("Cancelled")}</ToneBadge>
                        <p className="mt-1 max-w-56 text-xs text-[var(--color-ink-soft)]">{p.cancelled.reason}</p>
                      </>
                    ) : (
                      <ToneBadge tone="success">{tr("Paid")}</ToneBadge>
                    )}
                  </Td>
                  {onCancel && (
                    <Td>
                      {!p.cancelled && onAllocate && !p.items?.length && (
                        <button type="button" onClick={() => onAllocate(p)} className="mr-4 text-sm underline underline-offset-4">
                          {tr("Tie to payments")}
                        </button>
                      )}
                      {!p.cancelled && (
                        <button type="button" onClick={() => onCancel(p)} className="text-sm text-[var(--color-danger)] underline underline-offset-4">
                          {tr("Cancel")}
                        </button>
                      )}
                    </Td>
                  )}
                </tr>
              ))}
            </tbody>
          </TableFrame>
          )}
          <Pager page={payoutPaged.page} pages={payoutPaged.pages} setPage={payoutPaged.setPage} pageSize={payoutPaged.pageSize} setPageSize={payoutPaged.setPageSize} total={payoutPaged.total} from={payoutPaged.from} to={payoutPaged.to} />
          </>
        )}
      </section>

      <section className="space-y-3">
        <div>
          <p className="text-lg font-semibold tracking-tight text-[var(--color-ink)]">{tr("What counts towards it")}</p>
          <p className="mt-0.5 text-sm text-[var(--color-ink-soft)]">{tr("The application fee of every payment Cheeta approved (the web fee is Cheeta's) and every tuition payment Cheeta verified.")}</p>
        </div>
        {s.earned.length === 0 ? (
          <EmptyState message={tr("No approved payments yet.")} />
        ) : (
          <>
          <FilterBar active={!!(eq || ekind || epaid || erange.from || erange.to)} onClear={() => (setEq(""), setEkind(""), setEpaid(""), setErange(EMPTY_RANGE))}>
            <SearchField value={eq} onChange={setEq} placeholder={admin ? "Student, application or bank code" : "Student, application, reference or Cheeta Code"} />
            <FilterSelect label="Kind" value={ekind} onChange={setEkind} options={[{ value: "FEE", label: "Application fee" }, { value: "TUITION", label: "Tuition" }]} />
            <FilterSelect label={admin ? "Payout" : "Pay-in"} value={epaid} onChange={setEpaid} options={[{ value: "paid", label: admin ? "Listed in a payout" : "Listed in a pay-in" }, { value: "unpaid", label: admin ? "Not listed in a payout" : "Not listed in a pay-in" }]} />
            <DateRangeFilter value={erange} onChange={setErange} label="Approved" />
          </FilterBar>
          <ResultCount shown={earned.length} total={s.earned.length} noun={tr("payments")} />
          {earned.length === 0 ? <EmptyState message={tr("No payment matches these filters.")} /> : (
          <TableFrame>
            <thead>
              <tr>
                <Th>{tr("Approved")}</Th>
                <Th>{tr("Kind")}</Th>
                <Th>{tr("Student")}</Th>
                <Th>{tr("Application")}</Th>
                <Th>{pw("Bank code", "Cheeta Code")}</Th>
                <Th>{tr("Paid in")}</Th>
                <Th className="text-right">{tr("Amount")}</Th>
                {!admin && <Th>{tr("Your confirmation")}</Th>}
              </tr>
            </thead>
            <tbody>
              {earnedPaged.slice.map((e) => (
                <tr key={e.id} className={`border-t border-[var(--color-line)] ${focus && e.applicationInstitutionId === focus.applicationId ? "bg-[var(--color-paper)]" : ""}`}>
                  <Td>{day(e.at)}</Td>
                  <Td>{tr(e.kind)}</Td>
                  <Td>{e.student}</Td>
                  <Td className="font-mono text-xs">{e.reference}</Td>
                  <Td className="font-mono text-xs">{e.bankCode}</Td>
                  <Td className="text-xs">{e.payoutId ? <span className="font-mono">{s.payouts.find((p) => p.id === e.payoutId)?.reference ?? tr("Paid")}</span> : <span className="text-[var(--color-ink-faint)]">{pw("Not listed in a payout", "Not listed in a pay-in")}</span>}</Td>
                  <Td className="whitespace-nowrap text-right tabular-nums">{money(e.amount)}</Td>
                  {!admin && <Td>{onConfirmed && <PayInConfirmation e={e} onDone={onConfirmed} />}</Td>}
                </tr>
              ))}
            </tbody>
          </TableFrame>
          )}
          <Pager page={earnedPaged.page} pages={earnedPaged.pages} setPage={earnedPaged.setPage} pageSize={earnedPaged.pageSize} setPageSize={earnedPaged.setPageSize} total={earnedPaged.total} from={earnedPaged.from} to={earnedPaged.to} />
          </>
        )}
      </section>
    </div>
  );
}
