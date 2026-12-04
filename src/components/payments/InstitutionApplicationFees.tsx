"use client";

import { useEffect, useRef, useState } from "react";
import { Lock, Search } from "lucide-react";
import { EmptyState, TableFrame, Td, Th } from "@/components/ui";
import { Field, FormError, TextArea, TextInput } from "@/components/Form";
import { FilterBar, FilterSelect, Pager, ResultCount, SearchField, StatStrip, ToneBadge } from "@/components/admin/ui";
import { useMoneyFormat } from "@/lib/currency/useCurrencies";
import { BANK_CODE_HINT, normalizeBankCode } from "@/lib/payments/privacy";
import { findByBankCode, useInstitutionFees, type InstitutionFee } from "@/lib/payments/records";
import { confirmPayment, confirmationText, confirmationTone } from "@/lib/payments/confirmation";
import { useAuth } from "@/context/AuthContext";
import { buttonClass } from "@/lib/ui/button";
import { formatDate } from "@/lib/utils";
import { useT } from "@/lib/i18n/client";
import { useConfirm } from "@/components/ConfirmProvider";

type PaidFee = Extract<InstitutionFee, { state: "PAID" }>;

/**
 * Application fees as an institution sees them, from
 * /api/institution/fee-payments. The server sends only what the
 * institution may know: an applicant whose payment Cheeta administration
 * has approved, by name and bank code with the institution's own fee; and
 * for anyone still being checked, a masked name and nothing else.
 *
 * Cheeta pays the institution, and the institution confirms here that it has
 * received each applicant's payment ("Verified by <institution>"). That can be
 * done before or after the applicant submits, but an application can't be
 * acknowledged until it has been.
 */
export function InstitutionApplicationFees() {
  const tr = useT();
  const { confirm: ask } = useConfirm();
  const money = useMoneyFormat();
  const [search, setSearch] = useState("");
  const [q, setQ] = useState("");
  const [state, setState] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [payout, setPayout] = useState("");
  const [page, setPage] = useState(1);
  const { fees, summary, total, pages, error, reload } = useInstitutionFees({ state, confirmation, payout, q }, page);
  const { user } = useAuth();
  const institutionName = user?.institutionName ?? tr("your institution");
  const [working, setWorking] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const [reporting, setReporting] = useState<PaidFee | null>(null);

  async function confirm(fee: PaidFee) {
    if (!(await ask({ message: tr("Confirm that {name}'s application fee reached your account? You can't acknowledge the application without this.", { name: fee.displayName }), confirmLabel: "Confirm received" }))) return;
    setWorking(fee.id);
    setNotice(null);
    const r = await confirmPayment(fee.id, "verify");
    setWorking(null);
    if (r.ok) {
      setNotice({ tone: "ok", text: tr("Payment confirmed for {name}.", { name: fee.displayName }) });
      reload();
    } else setNotice({ tone: "error", text: tr(r.error) });
  }

  useEffect(() => {
    const timer = setTimeout(() => {
      setQ(search.trim());
      setPage(1);
    }, 300);
    return () => clearTimeout(timer);
  }, [search]);

  const all = summary ? summary.awaiting + summary.paid : 0;

  return (
    <>
      <StatStrip
        columns={4}
        stats={[
          { label: tr("Not paid"), value: summary?.awaiting ?? "…", detail: tr("Being checked by AOSA") },
          { label: tr("Paid"), value: summary?.paid ?? "…", detail: tr("Approved by AOSA") },
          { label: tr("To confirm"), value: summary?.toConfirm ?? "…", detail: tr("Waiting for you to confirm receipt") },
          { label: tr("Application fees approved"), value: summary ? money(summary.applicationFees, summary.currency) : "…" },
        ]}
      />
      <div className="mt-6">
        <FeeBankCodeLookup />
      </div>
      <div className="mt-6">
        <FilterBar
          active={!!(search || state || confirmation || payout)}
          onClear={() => {
            setSearch("");
            setState("");
            setConfirmation("");
            setPayout("");
            setPage(1);
          }}
        >
          <SearchField value={search} onChange={setSearch} placeholder={tr("Applicant, application or bank code")} />
          <FilterSelect
            label={tr("Status")}
            value={state}
            onChange={(v) => (setState(v), setPage(1))}
            options={[
              { value: "AWAITING", label: tr("Not paid") },
              { value: "PAID", label: tr("Paid") },
            ]}
          />
          <FilterSelect
            label={tr("Cheeta payout")}
            value={payout}
            onChange={(v) => (setPayout(v), setPage(1))}
            options={[
              { value: "SENT", label: tr("Sent by Cheeta") },
              { value: "WAITING", label: tr("Waiting for Cheeta") },
            ]}
          />
          <FilterSelect
            label={tr("Your confirmation")}
            value={confirmation}
            onChange={(v) => (setConfirmation(v), setPage(1))}
            options={[
              { value: "PENDING", label: tr("To confirm") },
              { value: "VERIFIED", label: tr("Confirmed") },
              { value: "NOT_RECEIVED", label: tr("Reported not received") },
            ]}
          />
        </FilterBar>
      </div>
      {error && (
        <div className="mt-4">
          <FormError>{tr(error)}</FormError>
        </div>
      )}
      {notice && (
        <p role="status" className={`mt-4 rounded-lg border px-3 py-2 text-sm ${notice.tone === "ok" ? "border-[var(--color-line)] bg-[var(--color-paper)] text-[var(--color-ink)]" : "border-[var(--color-danger)] text-[var(--color-danger-strong)]"}`}>
          {notice.text}
        </p>
      )}
      <ResultCount shown={total} total={all} noun={tr("applicants")} />
      {!fees ? (
        !error && <p className="text-sm text-[var(--color-ink-soft)]">{tr("Loading application fees…")}</p>
      ) : fees.length === 0 ? (
        <EmptyState message={all === 0 ? tr("No application fee payments yet.") : tr("No applicants match these filters.")} />
      ) : (
        <TableFrame>
          <thead>
            <tr>
              <Th>{tr("Applicant")}</Th>
              <Th>{tr("Status")}</Th>
              <Th>{tr("Application")}</Th>
              <Th>{tr("Bank code")}</Th>
              <Th className="text-right">{tr("Application fee")}</Th>
              <Th>{tr("Approved")}</Th>
              <Th>{tr("Your confirmation")}</Th>
              <Th>
                <span className="sr-only">{tr("Actions")}</span>
              </Th>
            </tr>
          </thead>
          <tbody>
            {fees.map((fee) =>
              fee.state === "AWAITING" ? (
                <tr key={fee.id}>
                  <Td>
                    <span className="inline-flex items-center gap-2 text-[var(--color-ink)]">
                      <Lock className="h-3.5 w-3.5 text-[var(--color-ink-faint)]" strokeWidth={1.75} aria-hidden />
                      {tr(fee.displayName)}
                    </span>
                  </Td>
                  <Td colSpan={7}>
                    <ToneBadge tone="info">{tr("Not paid")}</ToneBadge>
                  </Td>
                </tr>
              ) : (
                <tr key={fee.id}>
                  <Td className="text-[var(--color-ink)]">{fee.displayName}</Td>
                  <Td>
                    <ToneBadge tone="success">{tr("Paid")}</ToneBadge>
                  </Td>
                  <Td>
                    <p className="text-[var(--color-ink)]">{tr(fee.applicationReference)}</p>
                    {fee.programName && <p className="mt-0.5 text-xs text-[var(--color-ink-faint)]">{tr(fee.programName)}</p>}
                  </Td>
                  <Td className="whitespace-nowrap font-mono text-xs text-[var(--color-ink)]">{fee.bankCode}</Td>
                  <Td className="whitespace-nowrap text-right tabular-nums">{money(fee.applicationFee, fee.currency)}</Td>
                  <Td className="whitespace-nowrap">{formatDate(fee.approvedAt)}</Td>
                  <Td>
                    <ToneBadge tone={confirmationTone(fee.confirmation.status)}>{confirmationText(tr, fee.confirmation.status, institutionName)}</ToneBadge>
                    {fee.confirmation.status === "NOT_RECEIVED" && fee.confirmation.note && <p className="mt-1 max-w-[14rem] whitespace-normal text-xs text-[var(--color-danger-strong)]">“{fee.confirmation.note}”</p>}
                    {fee.confirmation.at && fee.confirmation.status !== "PENDING" && <p className="mt-0.5 text-xs text-[var(--color-ink-faint)]">{formatDate(fee.confirmation.at)}</p>}
                  </Td>
                  <Td className="whitespace-nowrap">
                    <div className="flex flex-col items-start gap-1.5">
                      {!fee.sent && fee.confirmation.status === "PENDING" && <p className="max-w-[12rem] whitespace-normal text-xs text-[var(--color-ink-soft)]">{tr("Cheeta hasn't paid this out yet.")}</p>}
                      {fee.confirmation.status !== "VERIFIED" && (
                        <button type="button" disabled={working === fee.id || !fee.sent} title={fee.sent ? undefined : tr("You can confirm once Cheeta records the payout.")} onClick={() => void confirm(fee)} className={buttonClass("primary")}>
                          {working === fee.id ? tr("Confirming…") : tr("Confirm received")}
                        </button>
                      )}
                      {fee.confirmation.status !== "NOT_RECEIVED" && fee.sent && (
                        <button type="button" onClick={() => setReporting(fee)} className="text-sm text-[var(--color-ink)] underline underline-offset-4">
                          {fee.confirmation.status === "VERIFIED" ? tr("Change to not received") : tr("Not received")}
                        </button>
                      )}
                    </div>
                  </Td>
                </tr>
              )
            )}
          </tbody>
        </TableFrame>
      )}
      <Pager page={page} pages={pages} setPage={setPage} />
      <NotReceivedDialog
        key={reporting?.id ?? "none"}
        fee={reporting}
        onClose={() => setReporting(null)}
        onDone={(name) => {
          setReporting(null);
          setNotice({ tone: "ok", text: tr("Reported to Cheeta AOSA: payment not received for {name}.", { name }) });
          reload();
        }}
      />
    </>
  );
}

/**
 * Reporting that a payment Cheeta approved hasn't reached the institution.
 * Cheeta is told, and the application can't be acknowledged until it has been
 * sorted out and confirmed. A reason is required.
 */
function NotReceivedDialog({ fee, onClose, onDone }: { fee: PaidFee | null; onClose: () => void; onDone: (name: string) => void }) {
  const tr = useT();
  const dialog = useRef<HTMLDialogElement>(null);
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const d = dialog.current;
    if (!d) return;
    if (fee && !d.open) d.showModal();
    if (!fee && d.open) d.close();
  }, [fee]);

  async function submit() {
    if (!fee) return;
    if (!note.trim()) return setError(tr("Say what is wrong with the payment."));
    setBusy(true);
    setError(null);
    const r = await confirmPayment(fee.id, "not_received", note.trim());
    setBusy(false);
    if (r.ok) onDone(fee.displayName);
    else setError(tr(r.error));
  }

  return (
    <dialog ref={dialog} aria-labelledby="not-received-title" onClose={onClose} className="m-auto w-[calc(100%-2rem)] max-w-md rounded-2xl border border-[var(--color-line)] bg-[var(--color-surface)] p-0 text-[var(--color-ink)] shadow-xl backdrop:bg-black/40">
      {fee && (
        <form data-no-confirm
          className="p-5 sm:p-6"
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          <h2 id="not-received-title" className="font-semibold tracking-tight text-lg">
            {tr("Payment not received")}
          </h2>
          <p className="mt-1 text-sm text-[var(--color-ink-soft)]">
            {fee.displayName} · {fee.applicationReference}
          </p>
          <p className="mt-3 text-sm text-[var(--color-ink-soft)]">{tr("Cheeta AOSA will be told. You can't acknowledge this application until the payment has been sorted out and you have confirmed that you received it.")}</p>
          <div className="mt-4">
            <Field label={tr("What is wrong?")} required error={error ?? undefined}>
              <TextArea rows={3} value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} placeholder={tr("e.g. The amount has not reached our account.")} />
            </Field>
          </div>
          <div className="mt-5 flex justify-end gap-2">
            <button type="button" onClick={onClose} disabled={busy} className={buttonClass("secondary")}>
              {tr("Cancel")}
            </button>
            <button type="submit" disabled={busy} className={buttonClass("primary")}>
              {busy ? tr("Sending…") : tr("Report not received")}
            </button>
          </div>
        </form>
      )}
    </dialog>
  );
}

/**
 * Identify a paid applicant by the bank code issued when their payment
 * was approved. The server only ever finds an approved payment at the
 * signed-in institution; a code for anything else finds nothing, and the
 * answer doesn't say which, so the lookup can't be used to probe.
 */
function FeeBankCodeLookup() {
  const tr = useT();
  const money = useMoneyFormat();
  const [input, setInput] = useState("");
  const [looking, setLooking] = useState(false);
  const [result, setResult] = useState<{ code: string; fee: PaidFee | null; error?: string } | null>(null);

  async function find() {
    const code = normalizeBankCode(input);
    if (!code || looking) return;
    setLooking(true);
    const answer = await findByBankCode(code);
    setLooking(false);
    setResult(answer.ok ? { code, fee: answer.fee } : { code, fee: null, error: answer.error });
  }

  return (
    <section className="rounded-xl border border-[var(--color-line)] bg-[var(--color-surface)] p-4 sm:p-5" aria-labelledby="bank-code-lookup">
      <h2 id="bank-code-lookup" className="font-semibold text-base text-[var(--color-ink)]">
        {tr("Find a paid applicant by bank code")}
      </h2>
      <form data-no-confirm
        className="mt-3 flex flex-wrap items-end gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          void find();
        }}
      >
        <label className="block min-w-[14rem] flex-1">
          <span className="mb-1 block text-xs text-[var(--color-ink-soft)]">{tr(BANK_CODE_HINT)}</span>
          <TextInput value={input} onChange={(e) => setInput(e.target.value)} placeholder={tr("BK26-A7KQ-M9TX")} className="font-mono uppercase" autoComplete="off" spellCheck={false} />
        </label>
        <button type="submit" className={buttonClass("primary")} disabled={looking}>
          <Search className="h-4 w-4" strokeWidth={1.75} />
          {looking ? tr("Looking…") : tr("Find applicant")}
        </button>
      </form>

      {result && (
        <div className="mt-4 border-t border-[var(--color-line)] pt-4" role="status" aria-live="polite">
          {result.error ? (
            <FormError>{tr(result.error)}</FormError>
          ) : result.fee ? (
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <p className="text-sm font-medium text-[var(--color-ink)]">{tr(result.fee.displayName)}</p>
                <p className="mt-0.5 text-sm text-[var(--color-ink-soft)]">
                  {tr("Application fee")}{result.fee.programName ? ` for ${result.fee.programName}` : ""}{tr(", application {applicationReference}", { applicationReference: result.fee.applicationReference })}
                </p>
                <p className="mt-0.5 text-xs text-[var(--color-ink-faint)]">{tr("Approved by AOSA {value}", { value: formatDate(result.fee.approvedAt) })}</p>
              </div>
              <div className="text-right">
                <ToneBadge tone="success">{tr("Paid")}</ToneBadge>
                <p className="mt-1 text-sm tabular-nums text-[var(--color-ink)]">{money(result.fee.applicationFee, result.fee.currency)}</p>
              </div>
            </div>
          ) : (
            <p className="text-sm text-[var(--color-ink-soft)]">
              {tr("No approved payment at your institution has the bank code")}{" "}<span className="font-mono text-[var(--color-ink)]">{result.code}</span>. Check the code against the approval notice. Payments AOSA hasn&apos;t approved yet don&apos;t have a code.
            </p>
          )}
        </div>
      )}
    </section>
  );
}
