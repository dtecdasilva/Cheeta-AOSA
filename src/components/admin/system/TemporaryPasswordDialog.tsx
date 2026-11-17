"use client";

import { useEffect, useRef, useState } from "react";
import { Check, Copy, X } from "lucide-react";
import { FormError } from "@/components/Form";
import { setAccountTemporaryPassword, type PlatformAccount } from "@/lib/admin/access";
import { useT } from "@/lib/i18n/client";

/**
 * Sets a temporary password for an account and shows it once. It asks first,
 * because the person's current password stops working and they are signed out
 * everywhere. The code is only ever held here, on screen, until the dialog is
 * closed: the server does not keep it.
 */
export function TemporaryPasswordDialog({ account, onClose }: { account: PlatformAccount | null; onClose: () => void }) {
  const tr = useT();
  const dialog = useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [code, setCode] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  // (The caller gives it a `key` per account, so each one starts fresh: no code from a previous account can linger.)
  useEffect(() => {
    const d = dialog.current;
    if (!d) return;
    if (account && !d.open) d.showModal();
    if (!account && d.open) d.close();
  }, [account]);

  async function issue() {
    if (!account) return;
    setBusy(true);
    setError(null);
    const r = await setAccountTemporaryPassword(account.id);
    setBusy(false);
    if ("error" in r) setError(tr(r.error));
    else setCode(r.password);
  }

  async function copy() {
    if (!code) return;
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
    } catch {
      // Not allowed here: the code is on screen to read out or select.
    }
  }

  const titleId = "temporary-password-title";
  return (
    <dialog
      ref={dialog}
      aria-labelledby={titleId}
      onClose={onClose}
      // Not while the code is being created, and a click on the dimmed area closes it otherwise.
      onCancel={(e) => busy && e.preventDefault()}
      onClick={(e) => e.target === dialog.current && !busy && onClose()}
      className="m-auto w-[calc(100%-2rem)] max-w-md rounded-2xl border border-[var(--color-line)] bg-[var(--color-surface)] p-0 text-[var(--color-ink)] shadow-xl backdrop:bg-black/40"
    >
      {account && (
        <div className="p-5 sm:p-6">
          <div className="flex items-start justify-between gap-3">
            <h2 id={titleId} className="font-semibold tracking-tight text-lg">
              {code ? tr("Temporary password") : tr("Set a temporary password")}
            </h2>
            <button type="button" onClick={onClose} disabled={busy} aria-label={tr("Close")} className="-mr-1 -mt-1 rounded-lg p-1.5 text-[var(--color-ink-soft)] hover:bg-[var(--color-paper)] hover:text-[var(--color-ink)]">
              <X className="h-5 w-5" strokeWidth={1.75} />
            </button>
          </div>
          <p className="mt-1 text-sm text-[var(--color-ink-soft)]">
            {tr(account.fullName)} · {account.email}
          </p>

          {code ? (
            <>
              <div className="mt-4 flex items-center justify-between gap-3 rounded-xl border border-[var(--color-line-strong)] bg-[var(--color-paper)] px-4 py-3">
                <code className="select-all font-mono text-xl tracking-wider text-[var(--color-ink)]" data-testid="temporary-password">
                  {code}
                </code>
                <button type="button" onClick={copy} className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--color-line-strong)] bg-[var(--color-surface)] px-2.5 py-1.5 text-sm font-medium text-[var(--color-ink)] hover:border-[var(--color-ink)]">
                  {copied ? <Check className="h-4 w-4" aria-hidden /> : <Copy className="h-4 w-4" aria-hidden />}
                  {copied ? tr("Copied") : tr("Copy")}
                </button>
              </div>
              <ul className="mt-4 list-disc space-y-1.5 pl-5 text-sm text-[var(--color-ink-soft)]">
                <li>{tr("This is shown once and is not kept. Close this and it can't be shown again; set another if it is lost.")}</li>
                <li>{tr("Give it to them directly, not in a public message.")}</li>
                <li>{tr("They sign in with it, and are then asked to choose their own password.")}</li>
              </ul>
              <div className="mt-6 flex justify-end">
                <button type="button" onClick={onClose} className="rounded-lg bg-[var(--color-brand)] px-3.5 py-2 text-sm font-medium text-white hover:bg-[var(--color-brand-hover)]">
                  {tr("Done")}
                </button>
              </div>
            </>
          ) : (
            <>
              <p className="mt-4 text-sm text-[var(--color-ink-soft)]">{tr("Their current password will stop working and they will be signed out everywhere. You will get a one-time temporary password to give them; they must choose their own at their next sign-in.")}</p>
              {error && <div className="mt-3"><FormError>{error}</FormError></div>}
              <div className="mt-6 flex justify-end gap-2">
                <button type="button" onClick={onClose} disabled={busy} className="rounded-lg border border-[var(--color-line-strong)] px-3.5 py-2 text-sm font-medium text-[var(--color-ink)] hover:border-[var(--color-ink)]">
                  {tr("Cancel")}
                </button>
                <button type="button" onClick={issue} disabled={busy} className="rounded-lg bg-[var(--color-brand)] px-3.5 py-2 text-sm font-medium text-white hover:bg-[var(--color-brand-hover)] disabled:opacity-60">
                  {busy ? tr("Setting…") : tr("Set temporary password")}
                </button>
              </div>
            </>
          )}
        </div>
      )}
    </dialog>
  );
}
