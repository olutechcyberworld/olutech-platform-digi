"use client";

import { updateRequestAction } from "@/app/account/requests/[reference]/edit/actions";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useMemo, useState, useSyncExternalStore, useTransition } from "react";
import { submitRequestAction } from "@/app/services/[slug]/request/actions";
import { AgeGate } from "@/components/age-gate";
import { Receipt } from "@/components/receipt";
import { FormSkeleton } from "@/components/skeletons";
import { clearDraft, loadDraft, saveDraft } from "@/lib/forms/draft";
import { newToken } from "@/lib/forms/token";
import Link from "next/link";
import { answerErrorMessage, rejectionMessage } from "@/lib/forms/messages";
import { applyDefaults, buildFormView, type ViewField } from "@/lib/forms/view";
import { getMessages, type Locale } from "@/lib/i18n";
import { formatMinor } from "@/lib/money";
import { processAnswers, type AnswerError } from "@/lib/services/answers";
import type { FormSchema } from "@/lib/services/form-schema";
import { calculateQuote, type PriceTable, type PricingRules, type Quote } from "@/lib/services/pricing";
import { resolveText, type TranslationSet } from "@/lib/services/translations";

type Props = {
  slug: string;
  versionId: string;
  language: Locale;
  form: FormSchema;
  rules: PricingRules;
  prices: PriceTable;
  translations: TranslationSet;
  signedIn: boolean;
  scopeStatement: string;
  noticeSummary: string;
  /** Set when the customer is changing a request already submitted. */
  edit?: { reference: string; values: Record<string, unknown> };
};

const input = "field";

function useQuote(form: FormSchema, rules: PricingRules, prices: PriceTable, values: Record<string, unknown>): Quote | null {
  return useMemo(() => {
    try {
      return calculateQuote(rules, processAnswers(form, values).answers, prices);
    } catch {
      return null;
    }
  }, [form, rules, prices, values]);
}

const noop = () => () => {};
/** False while the server renders and during hydration, true afterwards. Lets browser-only data seed state without an effect. */
function useIsClient(): boolean {
  return useSyncExternalStore(noop, () => true, () => false);
}

export function RequestForm(props: Props) {
  const client = useIsClient();
  if (!client) return <FormSkeleton />;
  return <RequestFormInner {...props} />;
}

function RequestFormInner(props: Props) {
  const { slug, form, language, translations } = props;
  const m = getMessages(language).services;
  const router = useRouter();
  const pathname = usePathname();
  const [pending, startTransition] = useTransition();

  // The draft lives only in this browser tab. It is read once, when the form first appears in the browser.
  const [boot] = useState(() => {
    const draft = props.edit ? { values: props.edit.values, touched: Object.keys(props.edit.values), submissionToken: newToken() } : loadDraft(window.sessionStorage, slug);
    const start = new Set(draft?.touched ?? []);
    return { touched: start, values: applyDefaults(form, draft?.values ?? {}, start), token: draft?.submissionToken ?? newToken() };
  });
  const [values, setValues] = useState<Record<string, unknown>>(boot.values);
  const [touched, setTouched] = useState<ReadonlySet<string>>(boot.touched);
  const token = boot.token;
  const [errors, setErrors] = useState<AnswerError[]>([]);
  const [ack, setAck] = useState({ scopeStatement: false, deletionTerms: false });
  const [message, setMessage] = useState<string | null>(null);
  const [focusKey, setFocusKey] = useState<{ key: string; n: number } | null>(null);

  useEffect(() => {
    if (!props.edit) saveDraft(window.sessionStorage, { slug, submissionToken: token, values, touched: [...touched] });
  }, [slug, token, values, touched, props.edit]);

  useEffect(() => {
    if (focusKey) document.getElementById(`q-${focusKey.key}`)?.focus();
  }, [focusKey]);

  const quote = useQuote(form, props.rules, props.prices, values);
  const sections = buildFormView({ form, translations, language, values, errors });
  const label = (key: string) => resolveText(translations, language, "labels", key)?.text ?? key;

  const [confirming, setConfirming] = useState(false);
  const [step, setStep] = useState(0);
  const steps = sections.length; // the last step index is "submit" (its own tab on phones, the side panel on wide screens)
  const it = getMessages(language).intake;
  const stepOf = (field: string) => { const i = sections.findIndex((s) => s.fields.some((f) => f.key === field)); return i < 0 ? steps : i; };
  const go = (i: number) => { setStep(i); window.scrollTo({ top: 0 }); };
  /** Moves on only when this step's questions are in order. */
  function next() {
    const found = processAnswers(form, values).errors.filter((e) => stepOf(e.field) === step);
    if (found.length === 0) return go(step + 1);
    setErrors(found);
    setFocusKey((k) => ({ key: found[0].field, n: (k?.n ?? 0) + 1 }));
  }

  function change(key: string, value: unknown) {
    setConfirming(false);
    const nextTouched = new Set(touched).add(key);
    const next = { ...values };
    if (value === undefined || value === "") delete next[key];
    else next[key] = value;
    setTouched(nextTouched);
    setValues(applyDefaults(form, next, nextTouched));
    setErrors((e) => e.filter((x) => x.field !== key));
    setMessage(null);
  }

  function submit(event: React.FormEvent) {
    event.preventDefault();
    const found: AnswerError[] = [...processAnswers(form, values).errors];
    if (!ack.scopeStatement) found.push({ field: "ack_scope_statement", code: "required" });
    if (!ack.deletionTerms) found.push({ field: "ack_deletion_terms", code: "required" });
    if (found.length > 0) {
      setErrors(found);
      setMessage(m.form.checkAnswers);
      setStep(stepOf(found[0].field));
      setFocusKey((k) => ({ key: found[0].field, n: (k?.n ?? 0) + 1 }));
      return;
    }
    if (!props.signedIn) {
      saveDraft(window.sessionStorage, { slug, submissionToken: token, values, touched: [...touched] });
      router.push(`/signin?next=${encodeURIComponent(pathname)}`);
      return;
    }
    if (!confirming) {
      setConfirming(true);
      return;
    }
    startTransition(async () => {
      try {
        if (props.edit) {
          const saved = await updateRequestAction({ reference: props.edit.reference, answers: values, acknowledged: ack });
          if (saved.status === "ok") router.push(`/account/requests/${encodeURIComponent(props.edit.reference)}`);
          else if (saved.status === "invalid") {
            setErrors(saved.errors);
            setMessage(m.form.checkAnswers);
          } else setMessage(saved.message);
          return;
        }
        const result = await submitRequestAction({ slug, versionId: props.versionId, submissionToken: token, answers: values, acknowledged: ack });
        if (result.status === "ok") {
          clearDraft(window.sessionStorage, slug);
          router.push(`/account/requests/${encodeURIComponent(result.reference)}`);
        } else if (result.status === "signin") {
          router.push(`/signin?next=${encodeURIComponent(pathname)}`);
        } else if (result.status === "invalid") {
          setErrors(result.errors);
          setMessage(m.form.checkAnswers);
          setStep(stepOf(result.errors[0]?.field ?? ""));
          setFocusKey((k) => ({ key: result.errors[0]?.field ?? "", n: (k?.n ?? 0) + 1 }));
        } else {
          setMessage(rejectionMessage(result.code, language));
        }
      } catch {
        setMessage(m.form.saveFailed);
      }
    });
  }

  const ackError = (field: string) => errors.some((e) => e.field === field);

  const answered = (v: unknown) => v !== undefined && v !== "" && !(Array.isArray(v) && v.length === 0);
  const receiptLines = quote?.lines.map((l) => ({ key: l.key, text: `${label(l.descriptionKey)}${l.quantity > 1 ? ` × ${l.quantity}` : ""}`, amount: formatMinor(l.amountMinor, quote.currency) })) ?? [];
  const total = quote ? formatMinor(quote.totalMinor, quote.currency) : null;

  return (
    <form onSubmit={submit} noValidate className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_23rem] lg:items-start lg:gap-x-8">
      {!props.edit && <AgeGate slug={slug} language={language} notice={props.noticeSummary} />}

      <div className="grid min-w-0 content-start gap-3">
      <ol className="grid min-w-0 auto-cols-fr grid-flow-col gap-1 rounded-control border border-line bg-surface p-1">
        {[...sections, null].map((sec, i) => {
          const last = i === steps - 1;
          const active = i === step;
          const wideActive = last && step === steps;
          return (
            <li key={sec?.key ?? "submit"} className={`min-w-0 ${sec ? "" : "lg:hidden"}`}>
              <button type="button" title={sec?.title ?? it.submit} aria-current={active ? "step" : undefined} onClick={() => go(i)} className={`min-h-11 w-full truncate rounded-control px-2 text-sm font-semibold ${active ? "bg-signal text-on-signal" : wideActive ? "text-muted lg:bg-signal lg:text-on-signal" : "text-muted hover:bg-wash"}`}>
                {i + 1}. <span className="lg:hidden">{sec ? (it.short[sec.key] ?? sec.title) : it.submit}</span>
                <span className="hidden lg:inline">{sec?.title}{last && ` ${it.andSubmit}`}</span>
              </button>
            </li>
          );
        })}
      </ol>
        {message && <p role="alert" className="notice">{message}</p>}
        {sections.map((section, si) => {
          const files = section.fields.every((f) => f.uploadLater);
          const show = si === step ? "block" : si === steps - 1 && step === steps ? "hidden lg:block" : "hidden";
          return (
            <fieldset key={section.key} id={`section-${section.key}`} className={`stack-card min-w-0 p-5 lg:max-h-[calc(100dvh-14rem)] lg:overflow-y-auto ${show}`}>
              <legend className="sr-only">{section.title}</legend>
              <p aria-hidden className="section-title">{section.title}</p>
              {files ? (
                <>
                  <p className="mt-3 text-muted">{it.filesNext}</p>
                  <ul className="mt-3 grid gap-3 sm:grid-cols-2">
                    {section.fields.map((f) => (
                      <li key={f.key} className="rounded-control border border-line bg-paper px-4 py-3">
                        <span className="font-semibold">{f.label}</span>
                        {f.help && <span className="mt-1 block text-sm text-muted">{f.help}</span>}
                      </li>
                    ))}
                  </ul>
                </>
              ) : (
                <div className="mt-3 grid items-start gap-x-5 gap-y-3 sm:grid-cols-2">
                  {section.fields.map((f) => <Question fee={props.prices.express?.offerMinor} key={f.key} field={f} language={language} onChange={change} />)}
                </div>
              )}
              <div className="mt-4 flex justify-between gap-3">
                {si > 0 ? <button type="button" onClick={() => go(si - 1)} className="btn btn-secondary">{it.back}</button> : <span />}
                <button type="button" onClick={next} className={`btn btn-primary press ${si === steps - 1 ? "lg:hidden" : ""}`}>{it.next}</button>
              </div>
            </fieldset>
          );
        })}
      </div>

      <aside aria-label={m.request.linesHeading} className={`content-start gap-2 lg:grid ${props.edit ? "" : "lg:-mt-[4.25rem]"} ${step === steps ? "grid" : "hidden"}`}>
        {quote && <Receipt compact heading={m.request.linesHeading} totalLabel={m.form.totalLabel} total={total ?? undefined} lines={receiptLines} note={m.form.totalNote} />}
        <section id="review" aria-labelledby="review-h" className="stack-card p-5">
          <h2 id="review-h" className="lg:sr-only section-title">{m.form.reviewHeading}</h2>
          <button type="button" popoverTarget="terms-pop" className="link mt-2 text-sm font-semibold">{m.scopeHeading}</button>
          <div id="terms-pop" popover="auto" className="m-auto max-h-[85dvh] w-[min(34rem,calc(100%-2rem))] overflow-y-auto rounded-card border border-line bg-surface p-6 text-sm text-ink shadow-lift backdrop:bg-forest/60">
            <h3 className="font-semibold">{m.scopeHeading}</h3>
            <p className="mt-2 whitespace-pre-line text-muted">{props.scopeStatement}</p>
            <h3 className="mt-4 font-semibold">{m.form.noticeHeading}</h3>
            <p className="mt-2 text-muted">{props.noticeSummary}</p>
            <button type="button" popoverTarget="terms-pop" popoverTargetAction="hide" className="btn btn-secondary mt-5 w-full">{it.close}</button>
          </div>

          <div className="mt-3">
            {([
              ["scopeStatement", "ack_scope_statement", m.form.ackScope],
              ["deletionTerms", "ack_deletion_terms", m.form.ackDeletion],
            ] as const).map(([stateKey, errorKey, text]) => (
              <div key={stateKey} className="mb-2">
                <label className="flex items-start gap-3 text-sm">
                  <input
                    id={`q-${errorKey}`}
                    type="checkbox"
                    checked={ack[stateKey]}
                    onChange={(e) => {
                      setAck((a) => ({ ...a, [stateKey]: e.target.checked }));
                      setErrors((x) => x.filter((y) => y.field !== errorKey));
                    }}
                    aria-invalid={ackError(errorKey)}
                    className="mt-1"
                  />
                  <span>{text}</span>
                </label>
                {ackError(errorKey) && <p className="ml-7 mt-1 text-sm text-danger">{m.form.ackRequired}</p>}
              </div>
            ))}
          </div>

          {confirming && !message && (
            <dialog ref={(d) => { if (d && !d.open) d.showModal(); }} onCancel={() => setConfirming(false)} aria-labelledby="confirm-h" className="m-auto max-h-[90dvh] w-[min(40rem,calc(100%-2rem))] overflow-y-auto rounded-card border border-line bg-surface p-6 text-sm text-ink shadow-lift backdrop:bg-forest/70">
              <h3 id="confirm-h" className="section-title">{m.form.checkDetails}</h3>
              <dl className="mt-3 grid gap-3 sm:grid-cols-2">
                {sections.flatMap((sec) => sec.fields).filter((f) => !f.uploadLater && answered(f.value)).map((f) => (
                  <div key={f.key} className="min-w-0">
                    <dt className="text-muted">{f.label}</dt>
                    <dd className="break-words font-medium">{shown(f)}</dd>
                  </div>
                ))}
              </dl>
              <div className="mt-5 flex flex-wrap justify-between gap-3">
                <button type="button" className="btn btn-secondary" onClick={() => { setConfirming(false); go(0); }}>{m.form.editDetails}</button>
                <button type="submit" disabled={pending} aria-busy={pending} className="btn btn-primary press">{pending ? m.form.submitting : m.form.confirmSubmit}</button>
              </div>
            </dialog>
          )}

          <button type="submit" disabled={pending} aria-busy={pending} className="btn btn-primary press mt-2 w-full">
            {pending ? m.form.submitting : props.signedIn ? m.form.review : m.form.signInToSubmit}
          </button>
          {!props.signedIn && <p className="mt-2 text-xs text-muted">{m.form.signInNote}</p>}
        </section>
        <p className="hidden justify-center gap-5 text-xs text-muted lg:flex"><Link href="/terms" className="link">Terms</Link><Link href="/privacy" className="link">Privacy</Link></p>
      </aside>
    </form>
  );
}

function shown(f: ViewField): string {
  const one = (v: unknown) => f.options?.find((o) => o.value === v)?.label ?? (v === true ? "Yes" : v === false ? "No" : String(v));
  return Array.isArray(f.value) ? f.value.map(one).join(", ") : one(f.value);
}

function Question({ field: raw, fee, language, onChange }: { fee?: number; field: ViewField; language: Locale; onChange: (key: string, value: unknown) => void }) {
  const m = getMessages(language).services;
  // The express question states its own fee, taken from the current price.
  const f = raw.key === "express" && fee ? { ...raw, label: `${raw.label} (+₦${(fee / 100).toLocaleString("en-NG")})` } : raw;
  const id = `q-${f.key}`;
  const describedBy = [f.help ? `${id}-help` : null, f.error ? `${id}-error` : null].filter(Boolean).join(" ") || undefined;
  const text = typeof f.value === "string" ? f.value : "";
  const common = { id, "aria-invalid": f.error ? true : undefined, "aria-describedby": describedBy } as const;

  let control: React.ReactNode;
  if (f.type === "multi_select") {
    const chosen = Array.isArray(f.value) ? f.value : [];
    control = (
      <div id={id} tabIndex={-1} className="mt-2 space-y-2" aria-describedby={describedBy}>
        {f.options?.map((o) => (
          <label key={o.value} className="flex items-center gap-3 text-sm">
            <input type="checkbox" checked={chosen.includes(o.value)} onChange={(e) => onChange(f.key, e.target.checked ? [...chosen, o.value] : chosen.filter((v) => v !== o.value))} />
            {o.label}
          </label>
        ))}
      </div>
    );
  } else if (f.type === "checkbox") {
    control = (
      <label className="mt-2 flex items-center gap-3 text-sm">
        <input {...common} type="checkbox" checked={f.value === true} onChange={(e) => onChange(f.key, e.target.checked)} />
        {f.label}
      </label>
    );
  } else if (f.type === "select") {
    control = (
      <select {...common} value={text} onChange={(e) => onChange(f.key, e.target.value)} className={input}>
        <option value="">{m.form.choose}</option>
        {f.options?.map((o) => (
          <option key={o.value} value={o.value}>{o.label}</option>
        ))}
      </select>
    );
  } else if (f.type === "long_text") {
    control = <textarea {...common} rows={5} value={text} onChange={(e) => onChange(f.key, e.target.value)} className={input} />;
  } else if (f.type === "number") {
    control = <input {...common} type="number" inputMode="numeric" value={typeof f.value === "number" ? String(f.value) : ""} onChange={(e) => onChange(f.key, e.target.value === "" ? undefined : Number(e.target.value))} className={input} />;
  } else if (f.type === "file") {
    control = <p className="mt-1.5 rounded-control border border-dashed border-edge px-3.5 py-2.5 text-sm text-muted">{m.form.uploadLater}</p>;
  } else {
    const type = f.type === "email" ? "email" : f.type === "phone" ? "tel" : f.type === "date" ? "date" : "text";
    control = <input {...common} type={type} inputMode={f.digits ? "numeric" : undefined} maxLength={f.digits} value={text} onChange={(e) => onChange(f.key, e.target.value)} className={input} />;
  }

  return (
    <div className={`min-w-0 ${f.type === "long_text" || f.type === "multi_select" ? "sm:col-span-2" : ""}`}>
      {f.type !== "checkbox" && (
        <label htmlFor={id} className="block text-sm font-medium">
          {f.label}
          {!f.required && f.type !== "file" && <span className="ml-1 font-normal text-muted">({m.form.optional})</span>}
        </label>
      )}
      {f.help && <p id={`${id}-help`} className="mt-1 text-sm text-muted">{f.help}</p>}
      {control}
      {f.sensitive && f.type !== "file" && <p className="mt-1 text-xs text-muted">{m.form.sensitiveNote}</p>}
      {f.error && <p id={`${id}-error`} role="alert" className="mt-1 text-sm text-danger">{answerErrorMessage(f.error, language)}</p>}
    </div>
  );
}
