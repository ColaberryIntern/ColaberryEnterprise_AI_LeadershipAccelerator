import React, { useCallback, useEffect, useRef, useState } from 'react';

/**
 * Shared form states for the v6 public pages, from Aleem's kit (src/js/site.js "Demo pilot
 * form": validate(), submit()). site.js builds this markup by hand for one form; the mechanics
 * are generic, so they live here for the page tickets that port each form. Nothing is wired yet.
 *
 * The states, as the kit defines them (HANDOFF "States and interactions"):
 *   idle      the form
 *   loading   the submit button is disabled and aria-busy, its label says what is happening
 *   failure   an alert above the button says the request was not sent and that the answers are
 *             still there; it takes focus
 *   success   the form is replaced by its confirmation (the page owns that block); its heading
 *             takes focus
 *   invalid   each bad field gets aria-invalid and a message under it; a summary at the top lists
 *             every problem as a link to its field and takes focus; a message clears as soon as
 *             its field becomes valid
 *
 * The page supplies the validation rules (field name -> message or null), so this file holds no
 * copy and no field names.
 */

export type FormPhase = 'idle' | 'loading' | 'failure' | 'success';
export type FieldErrors = Readonly<Record<string, string>>;
export type Validator<V> = (values: V) => FieldErrors;

export interface FormStates<V> {
  phase: FormPhase;
  errors: FieldErrors;
  /** Put on the error summary; it takes focus when a submit finds problems. */
  summaryRef: React.RefObject<HTMLDivElement>;
  /** Put on the failure alert; it takes focus when the request fails. */
  failureRef: React.RefObject<HTMLDivElement>;
  /** Validate, then run `send`. A second submit while one is in flight is ignored. */
  submit: (values: V, send: (values: V) => Promise<void>) => Promise<void>;
  /** Re-check one field as it changes; its message clears once it is valid (never added here). */
  recheck: (values: V, name: string) => void;
  reset: () => void;
}

export function useFormStates<V>(validate: Validator<V>): FormStates<V> {
  const [phase, setPhase] = useState<FormPhase>('idle');
  const [errors, setErrors] = useState<FieldErrors>({});
  const inFlight = useRef(false);
  const summaryRef = useRef<HTMLDivElement>(null);
  const failureRef = useRef<HTMLDivElement>(null);
  const [focusTick, setFocusTick] = useState<{ on: 'summary' | 'failure'; n: number } | null>(null);

  useEffect(() => {
    if (!focusTick) return;
    (focusTick.on === 'summary' ? summaryRef : failureRef).current?.focus();
  }, [focusTick]);

  const submit = useCallback(async (values: V, send: (values: V) => Promise<void>) => {
    if (inFlight.current) return;
    const found = validate(values);
    setErrors(found);
    if (Object.keys(found).length) {
      setPhase('idle');
      setFocusTick((t) => ({ on: 'summary', n: (t?.n ?? 0) + 1 }));
      return;
    }
    inFlight.current = true;
    setPhase('loading');
    try {
      await send(values);
      setPhase('success');
    } catch {
      // The caller logs the error class; the visitor sees the failure state with answers kept.
      setPhase('failure');
      setFocusTick((t) => ({ on: 'failure', n: (t?.n ?? 0) + 1 }));
    } finally {
      inFlight.current = false;
    }
  }, [validate]);

  const recheck = useCallback((values: V, name: string) => {
    setErrors((prev) => {
      if (!(name in prev) || validate(values)[name]) return prev;
      const next = { ...prev };
      delete next[name];
      return next;
    });
  }, [validate]);

  const reset = useCallback(() => { setPhase('idle'); setErrors({}); }, []);

  return { phase, errors, summaryRef, failureRef, submit, recheck, reset };
}

/** site.js's summary title, with the action named by the page ("book your demo pilot"). */
export function summaryTitle(count: number, action: string): string {
  return count === 1 ? `Fix 1 field to ${action}.` : `Fix ${count} fields to ${action}.`;
}

/** The error summary, Aleem's markup (b-alert b-alert--danger b-errsum). Renders nothing when valid. */
export function FormErrorSummary({ errors, action, fieldId, summaryRef }: {
  readonly errors: FieldErrors;
  readonly action: string;
  readonly fieldId: (name: string) => string;
  readonly summaryRef: React.RefObject<HTMLDivElement>;
}): React.ReactElement | null {
  const names = Object.keys(errors);
  if (!names.length) return null;
  return (
    <div className="b-alert b-alert--danger b-errsum" role="alert" tabIndex={-1} ref={summaryRef}>
      <strong className="b-alert__title">{summaryTitle(names.length, action)}</strong>
      <ul>
        {names.map((n) => (
          <li key={n}><a href={`#${fieldId(n)}`}>{errors[n]}</a></li>
        ))}
      </ul>
    </div>
  );
}

/** One field's message, Aleem's markup (p.b-error-text#err-name). Give the field aria-describedby. */
export function FieldError({ name, message }: { readonly name: string; readonly message?: string }): React.ReactElement | null {
  if (!message) return null;
  return (
    <p className="b-error-text" id={`err-${name}`}>
      <svg className="b-icon" aria-hidden="true"><use href="#i-alert" /></svg>
      <span>{message}</span>
    </p>
  );
}
