"use client";

import { useEffect, useState } from "react";
import { AlertTriangle, FileText, Info } from "lucide-react";
import { EmptyState, TableFrame, Td, Th } from "@/components/ui";
import { FormError, PrimaryButton, SecondaryButton, SelectInput, TextArea } from "@/components/Form";
import { DateRangeFilter, FilterBar, FilterSelect, Pager, ResultCount, SearchField, StatStrip, ToneBadge } from "@/components/admin/ui";
import { useMoneyFormat } from "@/lib/currency/useCurrencies";
import { EMPTY_RANGE, type DateRange } from "@/lib/admin/filters";
import { useOptions } from "@/lib/institution/api";
import { confirmationText, confirmationTone } from "@/lib/payments/confirmation";
import { VERIFICATION_META, usePaymentRecords, type Decision, type PaymentFilters, type PaymentRecord } from "@/lib/payments/records";
import { formatDate, formatDateTime } from "@/lib/utils";
import { useT } from "@/lib/i18n/client";
import { useConfirm } from "@/components/ConfirmProvider";

/**
 * Cheeta administration's desk for verifying the payments applicants
 * have recorded, from /api/admin/fee-payments.
 *
 * A payment arrives here as "Awaiting verification" and stays that way
 * until someone at this desk approves or rejects it; the platform never
 * marks one as paid by itself. Each row has what is needed to check the
 * payment against the bank or operator statement: the account it went
 * into, the reference, the date, who sent it and the evidence uploaded.
 * The server records who decided and when.
 */

type Pending = { id: string; action: "approve" | "reject" | "reopen" } | null;
type Reason = { id: string; label: string; attrs: { appliesTo?: string } };

const OTHER = "other";
const NO_FILTERS: PaymentFilters = { approval: "AWAITING", confirmation: "", institutionId: "", method: "", from: "", to: "", q: "" };

export function PaymentVerificationDesk() {
  const tr = useT();
  const { confirm: ask } = useConfirm();
  const money = useMoneyFormat();
  const [filters, setFilters] = useState<PaymentFilters>(NO_FILTERS);
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const { records, summary, total, pages, error, decide } = usePaymentRecords(filters, page);
  const reasons = useOptions<Reason>("/api/reference/parameters?category=rejection-reasons").filter((r) => r.attrs.appliesTo === "payment");

  const [pending, setPending] = useState<Pending>(null);
  const [reasonId, setReasonId] = useState("");
  const [text, setText] = useState("");
  const [problem, setProblem] = useState("");
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState("");

  // The search box is typed into; the list follows a moment after the typing stops.
  useEffect(() => {
    const timer = setTimeout(() => {
      setFilters((f) => (f.q === search.trim() ? f : { ...f, q: search.trim() }));
      setPage(1);
    }, 300);
    return () => clearTimeout(timer);
  }, [search]);

  function filter(patch: Partial<PaymentFilters>) {
    setFilters((f) => ({ ...f, ...patch }));
    setPage(1);
  }

  function open(id: string, action: NonNullable<Pending>["action"]) {
    setPending({ id, action });
    setReasonId("");
    setText("");
    setProblem("");
    setNotice("");
  }

  function close() {
    setPending(null);
    setProblem("");
  }

  async function confirm(p: PaymentRecord) {
    if (!pending || saving) return;
    let decision: Decision;
    if (pending.action === "approve") decision = { decision: "approve", note: text.trim() || undefined };
    else if (pending.action === "reopen") decision = { decision: "reopen" };
    else {
      const standard = reasonId && reasonId !== OTHER ? reasonId : undefined;
      if (!reasonId) return setProblem(tr("Choose why the payment is rejected. The applicant sees this."));
      if (!standard && !text.trim()) return setProblem(tr("Say why the payment is rejected. The applicant sees this."));
      decision = { decision: "reject", reasonId: standard, reason: text.trim() || undefined };
    }
    if (!(await ask({ message: pending.action === "approve" ? tr("Approve {applicantName}'s payment? The bank code is issued and the institution can see them as paid.", { applicantName: p.applicantName }) : pending.action === "reject" ? tr("Reject {applicantName}'s payment? They are told why.", { applicantName: p.applicantName }) : tr("Put {applicantName}'s payment back in the queue?", { applicantName: p.applicantName }), confirmLabel: pending.action === "approve" ? "Approve" : pending.action === "reject" ? "Reject" : "Reopen", tone: pending.action === "reject" ? "danger" : "primary" }))) return;
    setSaving(true);
    const result = await decide(p.id, decision);
    setSaving(false);
    if (!result.ok) return setProblem(Object.values(result.fieldErrors)[0] ?? result.error);
    if (pending.action === "approve") setNotice(tr("Approved {applicantName}'s payment. Bank code {bankCode} issued; {institutionName} can now see this applicant as paid.", { applicantName: p.applicantName, bankCode: result.record.bankCode, institutionName: p.institutionName }));
    else if (pending.action === "reject") setNotice(tr("Rejected {applicantName}'s payment. They have been told why and can record a payment again. {institutionName} still sees them as awaiting payment.", { applicantName: p.applicantName, institutionName: p.institutionName }));
    else setNotice(tr("{applicantName}'s payment is back in the queue{value}.", { applicantName: p.applicantName, value: p.bankCode ? ". Its bank code was withdrawn" : "" }));
    close();
  }

  const range: DateRange = { from: filters.from, to: filters.to };
  const filtering = !!(search || filters.institutionId || filters.approval !== "AWAITING" || filters.method || filters.from || filters.to);
  const all = summary ? summary.awaiting.count + summary.approved.count + summary.rejected.count : 0;
  const base = summary?.currency ?? "XAF";

  return (
    <>
      <p className="mb-6 flex items-start gap-2 rounded-lg border border-[var(--color-line)] bg-[var(--color-info-soft)] px-4 py-3 text-sm text-[var(--color-ink)]">
        <Info className="mt-0.5 h-4 w-4 shrink-0 text-[var(--color-info)]" strokeWidth={1.75} />
        {tr("A payment is never marked as paid automatically. It waits here until you check it against the account statement and approve or reject it. Only Cheeta administration sees these details and the web fee; approving issues the bank code the institution identifies the paid applicant by.")}
      </p>

      <StatStrip
        columns={4}
        stats={[
          { label: tr("Awaiting verification"), value: summary?.awaiting.count ?? "…", detail: summary ? money(summary.awaiting.amount, base) : undefined },
          { label: tr("Approved"), value: summary?.approved.count ?? "…", detail: summary ? tr("{value} in application fees", { value: money(summary.approved.applicationFee, base) }) : undefined },
          { label: tr("Web fees approved"), value: summary ? money(summary.approved.webFee, base) : "…", detail: tr("Not visible to institutions") },
          { label: tr("Rejected"), value: summary?.rejected.count ?? "…" },
        ]}
      />

      {notice && (
        <p role="status" className="mt-4 rounded-lg border border-[var(--color-success-soft)] bg-[var(--color-success-soft)] px-3 py-2 text-sm text-[var(--color-success-strong)]">
          {tr(notice)}
        </p>
      )}

      <div className="mt-6">
        <FilterBar
          active={filtering}
          onClear={() => {
            setSearch("");
            setFilters(NO_FILTERS);
            setPage(1);
          }}
        >
          <SearchField value={search} onChange={setSearch} placeholder={tr("Applicant, application, payment reference or bank code")} />
          <FilterSelect label={tr("Verification")} value={filters.approval} onChange={(approval) => filter({ approval })} options={Object.entries(VERIFICATION_META).map(([value, m]) => ({ value, label: m.label }))} />
          <FilterSelect
            label={tr("Institution's confirmation")}
            value={filters.confirmation}
            // It only applies to approved payments, so choosing one shows those.
            onChange={(confirmation) => filter({ confirmation, ...(confirmation ? { approval: "APPROVED" } : {}) })}
            options={[
              { value: "PENDING", label: tr("Awaiting the institution") },
              { value: "VERIFIED", label: tr("Verified by the institution") },
              { value: "NOT_RECEIVED", label: tr("Not received by the institution") },
            ]}
          />
          <FilterSelect label={tr("Institution")} value={filters.institutionId} onChange={(institutionId) => filter({ institutionId })} options={(summary?.institutions ?? []).map((i) => ({ value: i.id, label: i.name }))} />
          <FilterSelect label={tr("Method")} value={filters.method} onChange={(method) => filter({ method })} options={(summary?.methods ?? []).map((m) => ({ value: m.id, label: m.label }))} />
          <DateRangeFilter value={range} onChange={(r) => filter({ from: r.from, to: r.to })} label={tr("Recorded")} />
        </FilterBar>
      </div>

      {error && (
        <div className="mt-4">
          <FormError>{tr(error)}</FormError>
        </div>
      )}
      <ResultCount shown={total} total={all} noun={tr("payment records")} />
      {!records ? (
        !error && <p className="text-sm text-[var(--color-ink-soft)]">{tr("Loading payment records…")}</p>
      ) : records.length === 0 ? (
        <EmptyState message={filters.approval === "AWAITING" && !filtering ? tr("Nothing waiting to be verified.") : tr("No payment records match these filters.")} />
      ) : (
        <TableFrame>
          <thead>
            <tr>
              <Th>{tr("Applicant")}</Th>
              <Th>{tr("Institution and program")}</Th>
              <Th>{tr("Payment")}</Th>
              <Th className="text-right">{tr("Amount")}</Th>
              <Th>{tr("Verification")}</Th>
              <Th />
            </tr>
          </thead>
          <tbody>
            {records.map((p) => {
              const meta = VERIFICATION_META[p.approval];
              const isOpen = pending?.id === p.id;
              return (
                <tr key={p.id} className="align-top">
                  <Td>
                    <p className="text-[var(--color-ink)]">{tr(p.applicantName)}</p>
                    <p className="mt-0.5 text-xs text-[var(--color-ink-faint)]">{tr(p.applicationReference)}</p>
                    <p className="mt-0.5 break-all text-xs text-[var(--color-ink-faint)]">{p.applicantEmail}</p>
                  </Td>
                  <Td>
                    <p className="text-[var(--color-ink)]">{tr(p.institutionName)}</p>
                    <p className="mt-0.5 text-xs text-[var(--color-ink-faint)]">{p.programName ?? tr("No program chosen yet")}</p>
                  </Td>
                  <Td className="min-w-[14rem]">
                    <p className="text-[var(--color-ink)]">{tr(p.methodLabel)}</p>
                    {p.paymentAccount && (
                      <p className="mt-0.5 text-xs text-[var(--color-ink-soft)]">
                        {tr("Into {label}: {provider}, {accountNumber}", { label: tr(p.paymentAccount.label), provider: p.paymentAccount.provider, accountNumber: p.paymentAccount.accountNumber })}
                      </p>
                    )}
                    <p className="mt-0.5 break-all font-mono text-xs text-[var(--color-ink)]">{p.reference}</p>
                    {p.sameReferenceElsewhere > 0 && (
                      <p className="mt-0.5 flex items-start gap-1 text-xs text-[var(--color-warning-strong)]">
                        <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" strokeWidth={1.75} aria-hidden />
                        {tr("This reference is on {sameReferenceElsewhere} other application", { sameReferenceElsewhere: p.sameReferenceElsewhere })}{p.sameReferenceElsewhere === 1 ? "" : "s"}.
                      </p>
                    )}
                    <p className="mt-0.5 text-xs text-[var(--color-ink-faint)]">
                      {tr("Paid {value}, recorded {value2}", { value: formatDate(p.paidAt), value2: formatDateTime(p.submittedAt) })}
                    </p>
                    {p.paidFrom && <p className="mt-0.5 text-xs text-[var(--color-ink-faint)]">{tr("Sent from {paidFrom}", { paidFrom: p.paidFrom })}</p>}
                    <p className="mt-1 text-xs">
                      {p.evidence ? (
                        <a href={p.evidence.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 font-medium text-[var(--color-ink)] underline underline-offset-4">
                          <FileText className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden />
                          {tr("View receipt")}
                          <span className="sr-only">
                            {" "}{tr("for {reference} ({name})", { reference: p.reference, name: tr(p.evidence.name) })}
                          </span>
                        </a>
                      ) : (
                        <span className="text-[var(--color-warning-strong)]">{tr("No receipt uploaded")}</span>
                      )}
                    </p>
                  </Td>
                  <Td className="text-right tabular-nums">
                    <p className="whitespace-nowrap text-[var(--color-ink)]">{money(p.amount, p.currency)}</p>
                    <p className="mt-0.5 text-xs text-[var(--color-ink-faint)]">
                      {tr("{value} + {value2} web", { value: money(p.applicationFee, p.currency), value2: money(p.webFee, p.currency) })}
                    </p>
                    {/* Conversions are the ones stored with the payment when it was recorded; today's rates play no part. */}
                    {p.feeConversion && (
                      <p className="mt-0.5 text-xs text-[var(--color-ink-faint)]">
                        {tr("Fee set at {value}", { value: money(p.feeConversion.fromAmount, p.feeConversion.fromCurrency) })}
                      </p>
                    )}
                    {p.displayConversion && (
                      <p className="mt-0.5 text-xs text-[var(--color-ink-faint)]">
                        {tr("Shown to the applicant as {value}", { value: money(p.displayConversion.toAmount, p.displayConversion.toCurrency) })}
                      </p>
                    )}
                  </Td>
                  <Td>
                    <ToneBadge tone={meta.tone}>{tr(meta.label)}</ToneBadge>
                    {p.bankCode && <p className="mt-1 whitespace-nowrap font-mono text-xs text-[var(--color-ink)]">{p.bankCode}</p>}
                    {p.institutionConfirmation && (
                      <div className="mt-1.5">
                        <ToneBadge tone={confirmationTone(p.institutionConfirmation.status)}>{confirmationText(tr, p.institutionConfirmation.status, p.institutionName)}</ToneBadge>
                        {p.institutionConfirmation.status === "NOT_RECEIVED" && p.institutionConfirmation.note && <p className="mt-1 max-w-[16rem] whitespace-normal text-xs text-[var(--color-danger-strong)]">“{p.institutionConfirmation.note}”</p>}
                        {p.institutionConfirmation.at && p.institutionConfirmation.status !== "PENDING" && <p className="mt-0.5 text-xs text-[var(--color-ink-faint)]">{formatDate(p.institutionConfirmation.at)}</p>}
                      </div>
                    )}
                    {p.verifiedAt && (
                      <p className="mt-0.5 text-xs text-[var(--color-ink-faint)]">
                        {p.verifiedBy?.name ? tr("By {name}, ", { name: tr(p.verifiedBy.name) }) : ""}
                        {formatDate(p.verifiedAt)}
                      </p>
                    )}
                    {p.rejectionReason && <p className="mt-1 max-w-[16rem] text-xs text-[var(--color-ink-soft)]">{tr("Reason: {rejectionReason}", { rejectionReason: p.rejectionReason })}</p>}
                    {p.note && <p className="mt-1 max-w-[16rem] text-xs text-[var(--color-ink-soft)]">{tr("Note: {note}", { note: p.note })}</p>}
                  </Td>
                  {/* Narrow until a decision is being made in it, so the payment details keep the room. */}
                  <Td className={isOpen ? "min-w-[14rem] text-right" : "whitespace-nowrap text-right"}>
                    {isOpen ? (
                      <div className="space-y-2 text-left">
                        <p className="text-sm font-medium text-[var(--color-ink)]">
                          {pending.action === "approve" ? tr("Approve and issue a bank code?") : pending.action === "reject" ? tr("Reject this payment") : p.approval === "APPROVED" ? tr("Reopen and withdraw the bank code?") : tr("Reopen this payment?")}
                        </p>
                        {pending.action === "reject" && (
                          <SelectInput value={reasonId} onChange={(e) => (setReasonId(e.target.value), setProblem(""))} aria-label={tr("Reason for rejecting")}>
                            <option value="">{tr("Choose a reason…")}</option>
                            {reasons.map((r) => (
                              <option key={r.id} value={r.id}>
                                {tr(r.label)}
                              </option>
                            ))}
                            <option value={OTHER}>{tr("Another reason")}</option>
                          </SelectInput>
                        )}
                        {pending.action !== "reopen" && (
                          <TextArea
                            rows={2}
                            value={text}
                            onChange={(e) => (setText(e.target.value), setProblem(""))}
                            maxLength={500}
                            placeholder={pending.action === "approve" ? tr("Note for the record (optional)") : reasonId === OTHER ? tr("Reason, shown to the applicant") : tr("Anything to add (optional)")}
                            aria-label={pending.action === "approve" ? tr("Note") : tr("Reason in your own words")}
                          />
                        )}
                        {pending.action === "reopen" && <p className="text-xs text-[var(--color-ink-soft)]">{tr("It goes back to awaiting verification. The decision made so far stays in the audit trail.")}</p>}
                        {problem && <FormError>{tr(problem)}</FormError>}
                        <div className="flex flex-wrap gap-2">
                          <PrimaryButton type="button" onClick={() => confirm(p)} disabled={saving}>
                            {saving ? tr("Saving…") : pending.action === "approve" ? tr("Approve") : pending.action === "reject" ? tr("Reject") : tr("Reopen")}
                          </PrimaryButton>
                          <SecondaryButton type="button" onClick={close} disabled={saving}>
                            {tr("Cancel")}
                          </SecondaryButton>
                        </div>
                      </div>
                    ) : p.approval === "AWAITING" ? (
                      <span className="inline-flex gap-4 text-sm">
                        <button type="button" onClick={() => open(p.id, "approve")} className="font-medium text-[var(--color-success-strong)] underline underline-offset-4">
                          {tr("Approve")}
                        </button>
                        <button type="button" onClick={() => open(p.id, "reject")} className="text-[var(--color-danger)] underline underline-offset-4">
                          {tr("Reject")}
                        </button>
                      </span>
                    ) : p.canReopen ? (
                      <button type="button" onClick={() => open(p.id, "reopen")} className="text-sm text-[var(--color-ink-soft)] underline underline-offset-4 hover:text-[var(--color-ink)]">
                        {tr("Reopen")}
                      </button>
                    ) : null}
                  </Td>
                </tr>
              );
            })}
          </tbody>
        </TableFrame>
      )}
      <Pager page={page} pages={pages} setPage={setPage} />
    </>
  );
}
