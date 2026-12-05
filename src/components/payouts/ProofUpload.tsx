"use client";

import { useRef, useState } from "react";
import { useT } from "@/lib/i18n/client";

/** Uploads a receipt or transfer slip; resolves to the stored file's id and name, or an error message. */
async function uploadProof(file: File): Promise<{ id: string; name: string } | { error: string }> {
  const body = new FormData();
  body.set("file", file);
  try {
    const res = await fetch("/api/admin/payout-proofs", { method: "POST", body });
    const json = (await res.json().catch(() => ({}))) as { data?: { id: string; name: string }; error?: string; fieldErrors?: Record<string, string> };
    if (!res.ok || !json.data) return { error: json.fieldErrors?.file ?? json.error ?? "The file could not be uploaded." };
    return json.data;
  } catch {
    return { error: "The file could not be uploaded. Check your connection and try again." };
  }
}

/** The proof-of-payment picker on the "Record payout" form: choose the receipt or transfer slip (PDF, JPG or PNG, up to 5 MB). */
export function ProofField({ value, onChange }: { value: { id: string; name: string } | null; onChange: (v: { id: string; name: string } | null) => void }) {
  const tr = useT();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function pick(file: File) {
    setBusy(true);
    setError(null);
    const r = await uploadProof(file);
    if ("error" in r) setError(tr(r.error));
    else onChange(r);
    setBusy(false);
    if (input.current) input.current.value = "";
  }

  return (
    <div>
      <input ref={input} type="file" accept="application/pdf,image/png,image/jpeg" className="sr-only" tabIndex={-1} aria-hidden onChange={(e) => e.target.files?.[0] && void pick(e.target.files[0])} />
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" disabled={busy} onClick={() => input.current?.click()} className="rounded-lg border border-[var(--color-line-strong)] px-3 py-2 text-sm font-medium hover:bg-[var(--color-paper)] disabled:opacity-60">
          {busy ? tr("Uploading…") : value ? tr("Replace file") : tr("Choose file")}
        </button>
        {value ? <span className="text-sm text-[var(--color-ink)]">{value.name}</span> : <span className="text-sm text-[var(--color-ink-faint)]">{tr("PDF, JPG or PNG, up to 5 MB")}</span>}
      </div>
      {error && <p className="mt-1 text-xs text-[var(--color-danger-strong)]">{error}</p>}
    </div>
  );
}

/** For a payout recorded before proof was asked for (or one whose proof was wrong): pick the file and it is attached at once. */
export function AttachProof({ payoutId, hasProof, onDone }: { payoutId: string; hasProof: boolean; onDone: () => void }) {
  const tr = useT();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function pick(file: File) {
    setBusy(true);
    setError(null);
    const up = await uploadProof(file);
    if ("error" in up) {
      setError(tr(up.error));
      setBusy(false);
      return;
    }
    const res = await fetch(`/api/admin/payouts/${encodeURIComponent(payoutId)}/proof`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ proofFileId: up.id }) });
    const body = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) setError(tr(body.fieldErrors?.proofFileId ?? body.error ?? "The proof could not be attached."));
    else onDone();
    if (input.current) input.current.value = "";
  }

  return (
    <span>
      <input ref={input} type="file" accept="application/pdf,image/png,image/jpeg" className="sr-only" tabIndex={-1} aria-hidden onChange={(e) => e.target.files?.[0] && void pick(e.target.files[0])} />
      <button type="button" disabled={busy} onClick={() => input.current?.click()} className="text-sm underline underline-offset-4 disabled:opacity-60">
        {busy ? tr("Uploading…") : hasProof ? tr("Replace proof") : tr("Add proof")}
      </button>
      {error && <span className="mt-1 block max-w-48 text-xs text-[var(--color-danger-strong)]">{error}</span>}
    </span>
  );
}
