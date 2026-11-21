/**
 * The institution's confirmation of a payment. Applicants pay Cheeta AOSA,
 * which approves the payment and pays the institution; the institution then
 * confirms that it has received it. It is separate from Cheeta's approval and
 * can happen before or after the applicant submits, but an application can't
 * be acknowledged until the institution has confirmed it.
 */

export type PaymentConfirmationStatus = "PENDING" | "VERIFIED" | "NOT_RECEIVED";

export interface PaymentConfirmation {
  status: PaymentConfirmationStatus;
  /** What the institution said, for "not received" in particular. */
  note: string;
  /** When it last confirmed or reported. */
  at: string | null;
}

type Translate = (key: string, values?: Record<string, string | number>) => string;

/** The status in words, naming the institution: "Verified by Mont Fébé University". */
export function confirmationText(tr: Translate, status: PaymentConfirmationStatus, institution: string): string {
  if (status === "VERIFIED") return tr("Verified by {institution}", { institution });
  if (status === "NOT_RECEIVED") return tr("Not received by {institution}", { institution });
  return tr("Awaiting confirmation by {institution}", { institution });
}

/** Colour of its badge: green once confirmed, red when reported not received, amber while waiting. */
export function confirmationTone(status: PaymentConfirmationStatus): "success" | "danger" | "amber" {
  return status === "VERIFIED" ? "success" : status === "NOT_RECEIVED" ? "danger" : "amber";
}

export type ConfirmationOutcome = { ok: true } | { ok: false; error: string };

/** The institution confirms (or reports it has not received) the payment for one application. */
export async function confirmPayment(applicationInstitutionId: string, decision: "verify" | "not_received", note?: string): Promise<ConfirmationOutcome> {
  try {
    const res = await fetch(`/api/institution/applications/${encodeURIComponent(applicationInstitutionId)}/payment-verification`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ decision, ...(note ? { note } : {}) }),
    });
    if (res.ok) return { ok: true };
    const body = (await res.json().catch(() => ({}))) as { error?: string; fieldErrors?: Record<string, string> };
    return { ok: false, error: Object.values(body.fieldErrors ?? {})[0] ?? body.error ?? "The payment could not be confirmed." };
  } catch {
    return { ok: false, error: "The payment could not be confirmed. Check your connection and try again." };
  }
}
