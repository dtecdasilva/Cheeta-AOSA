"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { useT } from "@/lib/i18n/client";
import { buttonClass } from "@/lib/ui/button";

type Tone = "primary" | "danger";

export interface ConfirmOptions {
  title?: string;
  /** What is about to happen, in plain words. */
  message: string;
  confirmLabel?: string;
  tone?: Tone;
}

export interface ReasonOptions extends ConfirmOptions {
  /** Label of the text box, e.g. "Reason". The answer is required. */
  reasonLabel?: string;
}

interface Ctx {
  /** Resolves true when the person confirms, false when they cancel. */
  confirm: (o: ConfirmOptions) => Promise<boolean>;
  /** Like confirm, but also asks for a reason. Resolves with the reason, or null when cancelled. */
  askReason: (o: ReasonOptions) => Promise<string | null>;
}

const ConfirmContext = createContext<Ctx | null>(null);

type Pending = { opts: ReasonOptions; withReason: boolean; resolve: (v: string | boolean | null) => void };

/**
 * One confirmation dialog for the whole app. Every action that changes
 * something asks "are you sure?" before it happens: buttons call
 * `useConfirm()`, and every form that saves something is stopped on submit,
 * confirmed, then submitted. A form that should not ask (signing in, a search)
 * carries `data-no-confirm`; one can say what it does with `data-confirm="…"`.
 */
export function ConfirmProvider({ children }: { children: React.ReactNode }) {
  const tr = useT();
  const [pending, setPending] = useState<Pending | null>(null);
  const [reason, setReason] = useState("");
  const [missing, setMissing] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const queue = useRef<Pending[]>([]);

  const show = useCallback((p: Pending) => {
    setReason("");
    setMissing(false);
    setPending(p);
  }, []);

  const ask = useCallback(
    (opts: ReasonOptions, withReason: boolean) =>
      new Promise<string | boolean | null>((resolve) => {
        const p: Pending = { opts, withReason, resolve };
        setPending((cur) => {
          if (cur) {
            queue.current.push(p);
            return cur;
          }
          return p;
        });
        setReason("");
        setMissing(false);
      }),
    [],
  );

  const api = useMemo<Ctx>(
    () => ({
      confirm: (o) => ask(o, false).then((v) => v === true),
      askReason: (o) => ask(o, true).then((v) => (typeof v === "string" ? v : null)),
    }),
    [ask],
  );

  function finish(value: string | boolean | null) {
    pending?.resolve(value);
    const next = queue.current.shift();
    if (next) show(next);
    else setPending(null);
  }

  useEffect(() => {
    const d = dialog.current;
    if (!d) return;
    if (pending && !d.open) d.showModal();
    if (!pending && d.open) d.close();
  }, [pending]);

  // Forms that save something: stop the submit, ask, then submit for real.
  useEffect(() => {
    const approved = new WeakSet<HTMLFormElement>();
    function onSubmit(e: SubmitEvent) {
      const form = e.target as HTMLFormElement | null;
      if (!form || form.closest("[data-no-confirm]") || approved.has(form)) {
        if (form) approved.delete(form);
        return;
      }
      const method = (form.getAttribute("method") ?? "").toLowerCase();
      if (method === "dialog" || method === "get") return;
      e.preventDefault();
      e.stopImmediatePropagation();
      const submitter = e.submitter as HTMLElement | null;
      const label = (submitter?.textContent ?? "").trim();
      const message = form.getAttribute("data-confirm") || (label ? tr("{action}: are you sure?", { action: label.replace(/…$/, "") }) : tr("Save these changes?"));
      void api.confirm({ message, confirmLabel: label || undefined }).then((ok) => {
        if (!ok) return;
        approved.add(form);
        form.requestSubmit(submitter && "form" in submitter ? (submitter as HTMLButtonElement) : undefined);
      });
    }
    document.addEventListener("submit", onSubmit, true);
    return () => document.removeEventListener("submit", onSubmit, true);
  }, [api, tr]);

  const o = pending?.opts;
  return (
    <ConfirmContext.Provider value={api}>
      {children}
      <dialog
        ref={dialog}
        aria-labelledby="confirm-title"
        onCancel={(e) => {
          e.preventDefault();
          finish(pending?.withReason ? null : false);
        }}
        className="m-auto w-[calc(100%-2rem)] max-w-md rounded-2xl border border-[var(--color-line)] bg-[var(--color-surface)] p-0 text-[var(--color-ink)] shadow-xl backdrop:bg-black/40"
      >
        {pending && o && (
          <div data-no-confirm className="p-5 sm:p-6">
            <h2 id="confirm-title" className="text-lg font-semibold tracking-tight">
              {tr(o.title ?? "Please confirm")}
            </h2>
            <p className="mt-2 text-sm text-[var(--color-ink-soft)]">{o.message}</p>
            {pending.withReason && (
              <label className="mt-4 block text-sm">
                <span className="mb-1 block font-medium">{tr(o.reasonLabel ?? "Reason")}</span>
                <textarea
                  autoFocus
                  rows={3}
                  maxLength={500}
                  value={reason}
                  onChange={(e) => (setReason(e.target.value), setMissing(false))}
                  className="w-full rounded-lg border border-[var(--color-line)] bg-[var(--color-surface)] px-3 py-2 text-sm"
                />
                {missing && <span className="mt-1 block text-xs text-[var(--color-danger-strong)]">{tr("A reason is required.")}</span>}
              </label>
            )}
            <div className="mt-5 flex justify-end gap-2">
              <button type="button" autoFocus={!pending.withReason} onClick={() => finish(pending.withReason ? null : false)} className={buttonClass("secondary")}>
                {tr("Cancel")}
              </button>
              <button
                type="button"
                onClick={() => {
                  if (pending.withReason) {
                    if (!reason.trim()) return setMissing(true);
                    return finish(reason.trim());
                  }
                  finish(true);
                }}
                className={`${buttonClass("primary")} ${o.tone === "danger" ? "!bg-[var(--color-danger)] !border-[var(--color-danger)]" : ""}`}
              >
                {o.confirmLabel ? tr(o.confirmLabel) : tr("Confirm")}
              </button>
            </div>
          </div>
        )}
      </dialog>
    </ConfirmContext.Provider>
  );
}

export function useConfirm(): Ctx {
  const c = useContext(ConfirmContext);
  if (!c) throw new Error("useConfirm must be used inside <ConfirmProvider>");
  return c;
}
