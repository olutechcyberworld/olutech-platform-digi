"use client";

import { updateRequestAction } from "@/app/account/requests/[reference]/edit/actions";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useMemo, useState, useSyncExternalStore, useTransition } from "react";
import { submitRequestAction } from "@/app/services/[slug]/request/actions";
import { Icon } from "@/components/icons";
import { Receipt } from "@/components/receipt";
import { FormSkeleton } from "@/components/skeletons";
import { clearDraft, loadDraft, saveDraft } from "@/lib/forms/draft";
import { answerErrorMessage, rejectionMessage } from "@/lib/forms/messages";
import { applyDefaults, buildFormView, type ViewField } from "@/lib/forms/view";
import { getMessages, type Locale } from "@/lib/i18n";
import { fill } from "@/lib/i18n/fill";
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
    const draft = props.edit ? { values: props.edit.values, touched: Object.keys(props.edit.values), submissionToken: crypto.randomUUID() } : loadDraft(window.sessionStorage, slug);
    const start = new Set(draft?.touched ?? []);
    return { touched: start, values: applyDefaults(form, draft?.values ?? {}, start), token: draft?.submissionToken ?? crypto.randomUUID() };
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
      setFocusKey({ key: found[0].field, n: Date.now() });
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
          setFocusKey({ key: result.errors[0]?.field ?? "", n: Date.now() });
        } else {
          setMessage(rejectionMessage(result.code, language));
        }
      } catch {
        setMessage(m.form.saveFailed);
      }
    });
  }

  const ackError = (field: string) => errors.some((e) => e.field === field);

  // A section is done when every question in it that must be answered has an answer.
  const answered = (v: unknown) => v !== undefined && v !== "" && !(Array.isArray(v) && v.length === 0);
  // Only sections with a question that must be answered count toward progress; the rest are optional and are marked so.
  const mustAnswer = sections.map((sec) => sec.fields.filter((f) => f.required && !f.uploadLater));
  const needed = mustAnswer.map((q) => q.length > 0);
  const sectionDone = mustAnswer.map((q) => q.length > 0 && q.every((f) => answered(f.value)));
  const totalNeeded = needed.filter(Boolean).length;
  const doneCount = sectionDone.filter(Boolean).length;
  const receiptLines = quote?.lines.map((l) => ({ key: l.key, text: `${label(l.descriptionKey)}${l.quantity > 1 ? ` × ${l.quantity}` : ""}`, amount: formatMinor(l.amountMinor, quote.currency) })) ?? [];
  const total = quote ? formatMinor(quote.totalMinor, quote.currency) : null;

  return (
    <form onSubmit={submit} noValidate className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_21rem] lg:items-start lg:gap-12">
      <div className="grid min-w-0 gap-6">
        {message && <p role="alert" className="notice">{message}</p>}

        {sections.map((section, si) => (
          <fieldset key={section.key} id={`section-${section.key}`} className="stack-card scroll-mt-6 p-5 sm:p-7">
            <legend className="sr-only">{section.title}</legend>
            <div aria-hidden className="mb-1 flex items-center gap-3">
              <span className={`grid size-8 shrink-0 place-items-center rounded-full border-2 text-sm font-semibold transition-colors duration-300 ${sectionDone[si] ? "border-signal bg-signal text-on-signal" : needed[si] ? "border-edge bg-surface text-muted" : "border-dashed border-edge bg-surface text-muted"}`}>
                {sectionDone[si] ? <Icon name="check" size={15} strokeWidth={3} /> : si + 1}
              </span>
              <span className="section-title">{section.title}{!needed[si] && <span className="font-sans text-sm font-normal text-muted"> ({m.form.optional})</span>}</span>
            </div>
            {section.fields.map((f) => (
              <Question fee={props.prices.express?.offerMinor} key={f.key} field={f} language={language} onChange={change} />
            ))}
          </fieldset>
        ))}

        <section id="review" aria-labelledby="review-h" className="stack-card scroll-mt-6 p-5 sm:p-7">
          <h2 id="review-h" className="section-title">{m.form.reviewHeading}</h2>
          <div className="mt-4 rounded-control bg-wash px-4 py-4 text-sm">
            <h3 className="font-semibold">{m.scopeHeading}</h3>
            <p className="mt-2 whitespace-pre-line text-muted">{props.scopeStatement}</p>
            <h3 className="mt-4 font-semibold">{m.form.noticeHeading}</h3>
            <p className="mt-2 text-muted">{props.noticeSummary}</p>
          </div>

          <div className="mt-5">
            {([
              ["scopeStatement", "ack_scope_statement", m.form.ackScope],
              ["deletionTerms", "ack_deletion_terms", m.form.ackDeletion],
            ] as const).map(([stateKey, errorKey, text]) => (
              <div key={stateKey} className="mb-3">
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

          {confirming && (
            <div role="status" className="mt-4 rounded-control border border-edge px-4 py-4 text-sm">
              <h3 className="font-semibold">{m.form.checkDetails}</h3>
              <dl className="mt-3 grid gap-2">
                {sections.flatMap((sec) => sec.fields).filter((f) => !f.uploadLater && answered(f.value)).map((f) => (
                  <div key={f.key}>
                    <dt className="text-muted">{f.label}</dt>
                    <dd className="break-words font-medium">{shown(f)}</dd>
                  </div>
                ))}
              </dl>
              <button type="button" className="link mt-3" onClick={() => { setConfirming(false); window.scrollTo({ top: 0 }); }}>{m.form.editDetails}</button>
            </div>
          )}

          <button type="submit" disabled={pending} aria-busy={pending} className="btn btn-primary press mt-4 w-full sm:w-auto">
            {pending ? m.form.submitting : props.signedIn ? (confirming ? m.form.confirmSubmit : m.form.review) : m.form.signInToSubmit}
          </button>
          {!props.signedIn && <p className="mt-3 text-sm text-muted">{m.form.signInNote}</p>}
        </section>
      </div>

      <aside aria-label={m.request.linesHeading} className="grid gap-6 lg:sticky lg:top-6">
        <section aria-labelledby="progress-h" className="stack-card hidden p-5 lg:block">
          <h2 id="progress-h" className="section-title">{m.form.progressHeading}</h2>
          <p className="mt-1 text-sm text-muted">{fill(m.form.progressCount, { done: String(doneCount), total: String(totalNeeded) })}</p>
          <div aria-hidden className="mt-3 h-1.5 overflow-hidden rounded-full bg-line"><div className="h-full origin-left rounded-full bg-signal transition-transform duration-500" style={{ transform: `scaleX(${totalNeeded ? doneCount / totalNeeded : 0})` }} /></div>
          <ol className="mt-4 grid gap-1 text-sm">
            {sections.map((sec, i) => (
              <li key={sec.key}>
                <a href={`#section-${sec.key}`} className="flex items-center gap-3 rounded-control px-2 py-1.5 hover:bg-wash">
                  <span aria-hidden className={`grid size-5 shrink-0 place-items-center rounded-full border-2 text-xs ${sectionDone[i] ? "border-signal bg-signal text-on-signal" : needed[i] ? "border-edge text-muted" : "border-dashed border-edge text-muted"}`}>{sectionDone[i] ? <Icon name="check" size={11} strokeWidth={3.5} /> : null}</span>
                  <span className={sectionDone[i] ? "text-muted" : "font-medium"}>{sec.title}{sectionDone[i] && <span className="sr-only"> ({m.form.sectionDone})</span>}{!needed[i] && <span className="font-normal text-muted"> ({m.form.optional})</span>}</span>
                </a>
              </li>
            ))}
          </ol>
        </section>
        {quote && (
          <Receipt heading={m.request.linesHeading} totalLabel={m.form.totalLabel} total={total ?? undefined} lines={receiptLines} note={m.form.totalNote} />
        )}
      </aside>

      {quote && total && (
        <div className="fixed inset-x-0 bottom-0 z-30 flex items-center justify-between gap-4 border-t border-line bg-surface/95 px-5 py-3 backdrop-blur lg:hidden" style={{ paddingBottom: "max(0.75rem, env(safe-area-inset-bottom))" }}>
          <p className="leading-tight"><span className="block text-xs text-muted">{m.form.totalLabel}</span><span key={total} className="rise block font-mono text-xl font-semibold tabular-nums">{total}</span></p>
          <a href="#review" className="btn btn-primary btn-sm press">{m.form.reviewLink}</a>
        </div>
      )}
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
    <div className="mt-5">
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
