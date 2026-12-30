"use client";

import { useEffect, useRef, useState } from "react";
import { Field, TextArea } from "@/components/Form";
import { ToneBadge } from "@/components/admin/ui";
import type { Statement } from "@/components/payouts/PayoutStatement";
import { useConfirm } from "@/components/ConfirmProvider";
import { useT } from "@/lib/i18n/client";
import { confirmPayment, confirmationTone } from "@/lib/payments/confirmation";
import { buttonClass } from "@/lib/ui/button";

/**
 * The institution's confirmation of one application fee under Pay-ins: received, or not.
 * Nothing can be confirmed until Cheeta lists the fee in a pay-in. Tuition has its own screen.
 */
export function PayInConfirmation({ e, onDone }: { e: Statement["earned"][number]; onDone: () => void }) {
  const tr = useT();
  const { confirm: ask } = useConfirm();
  const dialog = useRef<HTMLDialogElement>(null);
  const [reporting, setReporting] = useState(false);
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const d = dialog.current;
    if (reporting && d && !d.open) d.showModal();
  }, [reporting]);

  const id = e.applicationInstitutionId;
  if (!id || !e.confirmation) return null;
  const status = e.confirmation.status;

  async function send(decision: "verify" | "not_received") {
    if (decision === "not_received" && !note.trim()) return setError(tr("Say what is wrong with the payment."));
    if (decision === "verify" && !(await ask({ message: tr("Confirm that you received this application fee from Cheeta AOSA?"), confirmLabel: "Confirm received" }))) return;
    setBusy(true);
    setError(null);
    const r = await confirmPayment(id!, decision, decision === "not_received" ? note.trim() : undefined);
    setBusy(false);
    if (!r.ok) return setError(tr(r.error));
    setReporting(false);
    setNote("");
    onDone();
  }

  return (
    <div className="flex flex-col items-start gap-1.5">
      <ToneBadge tone={confirmationTone(status)}>{tr(status === "VERIFIED" ? "Confirmed" : status === "NOT_RECEIVED" ? "Reported not received" : "To confirm")}</ToneBadge>
      {status === "NOT_RECEIVED" && e.confirmation.note && <p className="max-w-[14rem] whitespace-normal text-xs text-[var(--color-danger-strong)]">“{e.confirmation.note}”</p>}
      {!e.payoutId ? (
        <p className="max-w-[14rem] whitespace-normal text-xs text-[var(--color-ink-soft)]">{tr("You can confirm once Cheeta records the pay-in.")}</p>
      ) : (
        <>
          {status !== "VERIFIED" && (
            <button type="button" disabled={busy} onClick={() => void send("verify")} className={buttonClass("primary")}>
              {busy ? tr("Confirming…") : tr("Confirm payment received")}
            </button>
          )}
          {status !== "NOT_RECEIVED" && (
            <button type="button" onClick={() => setReporting(true)} className="text-sm text-[var(--color-ink)] underline underline-offset-4">
              {status === "VERIFIED" ? tr("Change to not received") : tr("Not received")}
            </button>
          )}
        </>
      )}
      {error && !reporting && <p className="text-xs text-[var(--color-danger-strong)]">{error}</p>}
      {reporting && (
        <dialog ref={dialog} aria-label={tr("Payment not received")} onClose={() => (setReporting(false), setError(null))} className="m-auto w-[calc(100%-2rem)] max-w-md whitespace-normal rounded-2xl border border-[var(--color-line)] bg-[var(--color-surface)] p-0 text-left text-[var(--color-ink)] shadow-xl backdrop:bg-black/40">
          <form
            data-no-confirm
            className="p-5 sm:p-6"
            onSubmit={(event) => {
              event.preventDefault();
              void send("not_received");
            }}
          >
            <h2 className="text-lg font-semibold tracking-tight">{tr("Payment not received")}</h2>
            <p className="mt-1 text-sm text-[var(--color-ink-soft)]">{e.student} · {e.reference}</p>
            <p className="mt-3 text-sm text-[var(--color-ink-soft)]">{tr("Cheeta AOSA will be told. You can't acknowledge this application until the payment has been sorted out and you have confirmed that you received it.")}</p>
            <div className="mt-4">
              <Field label={tr("What is wrong?")} required error={error ?? undefined}>
                <TextArea rows={3} value={note} maxLength={500} onChange={(event) => setNote(event.target.value)} placeholder={tr("e.g. The amount has not reached our account.")} />
              </Field>
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <button type="button" onClick={() => setReporting(false)} disabled={busy} className={buttonClass("secondary")}>
                {tr("Cancel")}
              </button>
              <button type="submit" disabled={busy} className={buttonClass("primary")}>
                {busy ? tr("Sending…") : tr("Report not received")}
              </button>
            </div>
          </form>
        </dialog>
      )}
    </div>
  );
}
