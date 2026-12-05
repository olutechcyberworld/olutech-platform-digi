"use client";

import { usePathname, useRouter } from "next/navigation";
import { useEffect, useMemo, useState, useSyncExternalStore, useTransition } from "react";
import { submitRequestAction } from "@/app/services/[slug]/request/actions";
import { clearDraft, loadDraft, saveDraft } from "@/lib/forms/draft";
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
};

const input = "mt-1.5 w-full rounded-md border border-line bg-surface px-3 py-2.5";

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
  if (!client) return <p className="text-sm text-muted">{getMessages(props.language).services.form.loading}</p>;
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
    const draft = loadDraft(window.sessionStorage, slug);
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
    saveDraft(window.sessionStorage, { slug, submissionToken: token, values, touched: [...touched] });
  }, [slug, token, values, touched]);

  useEffect(() => {
    if (focusKey) document.getElementById(`q-${focusKey.key}`)?.focus();
  }, [focusKey]);

  const quote = useQuote(form, props.rules, props.prices, values);
  const sections = buildFormView({ form, translations, language, values, errors });
  const label = (key: string) => resolveText(translations, language, "labels", key)?.text ?? key;

  function change(key: string, value: unknown) {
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
    startTransition(async () => {
      try {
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

  return (
    <form onSubmit={submit} noValidate className="max-w-2xl">
      {message && (
        <p role="alert" className="mb-6 rounded-md border border-line bg-surface px-4 py-3 text-sm">
          {message}
        </p>
      )}

      {sections.map((section) => (
        <fieldset key={section.key} className="mb-8">
          <legend className="text-lg font-semibold tracking-tight">{section.title}</legend>
          {section.fields.map((f) => (
            <Question key={f.key} field={f} language={language} onChange={change} />
          ))}
        </fieldset>
      ))}

      {quote && (
        <section aria-label={m.form.totalLabel} className="mb-8 rounded-md border border-line bg-surface px-4 py-4">
          <ul className="space-y-1 text-sm">
            {quote.lines.map((l) => (
              <li key={l.key} className="flex justify-between gap-4">
                <span>{label(l.descriptionKey)}{l.quantity > 1 ? ` × ${l.quantity}` : ""}</span>
                <span>{formatMinor(l.amountMinor, quote.currency)}</span>
              </li>
            ))}
          </ul>
          <p className="mt-3 flex justify-between border-t border-line pt-3 font-medium">
            <span>{m.form.totalLabel}</span>
            <span>{formatMinor(quote.totalMinor, quote.currency)}</span>
          </p>
          <p className="mt-1 text-xs text-muted">{m.form.totalNote}</p>
        </section>
      )}

      <section className="mb-6 rounded-md border border-line px-4 py-4 text-sm">
        <h2 className="font-semibold">{m.scopeHeading}</h2>
        <p className="mt-2 whitespace-pre-line text-muted">{props.scopeStatement}</p>
        <h2 className="mt-4 font-semibold">{m.form.noticeHeading}</h2>
        <p className="mt-2 text-muted">{props.noticeSummary}</p>
      </section>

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
          {ackError(errorKey) && <p className="ml-7 mt-1 text-sm text-amber">{m.form.ackRequired}</p>}
        </div>
      ))}

      <button type="submit" disabled={pending} className="mt-4 rounded-md bg-signal px-5 py-3 text-base font-medium text-on-signal hover:opacity-90 disabled:opacity-60">
        {pending ? m.form.submitting : props.signedIn ? m.form.review : m.form.signInToSubmit}
      </button>
      {!props.signedIn && <p className="mt-3 text-sm text-muted">{m.form.signInNote}</p>}
    </form>
  );
}

function Question({ field: f, language, onChange }: { field: ViewField; language: Locale; onChange: (key: string, value: unknown) => void }) {
  const m = getMessages(language).services;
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
    control = <p className="mt-1.5 rounded-md border border-dashed border-line px-3 py-2.5 text-sm text-muted">{m.form.uploadLater}</p>;
  } else {
    const type = f.type === "email" ? "email" : f.type === "phone" ? "tel" : f.type === "date" ? "date" : "text";
    control = <input {...common} type={type} value={text} onChange={(e) => onChange(f.key, e.target.value)} className={input} />;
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
      {f.error && <p id={`${id}-error`} role="alert" className="mt-1 text-sm text-amber">{answerErrorMessage(f.error, language)}</p>}
    </div>
  );
}
