import React, { useState } from 'react';
import { Ic } from '../../../components/publicV2/chrome/chromeParts';
import { fromBrandPage, HEARD_FROM_CHOICES } from '../../../services/brandPage';
import { FIELD_LIMITS, PilotForm, SERVICE_CHOICES } from '../demoPilotModel';
import { DP } from './demoPilotStyles';

/**
 * The /demo-pilot fields in Aleem's markup (b-field, b-input, b-choice, b-error-text). Re-skin
 * only: every `name`, `id`, `aria-*` wiring and limit is the live form's, and the values come from
 * the page's one form state (DemoPilotV2). Nothing here validates or sends.
 */

export type FieldChange = (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => void;

export interface FieldKit {
  form: PilotForm;
  errors: Record<string, string>;
  onChange: FieldChange;
}

/** The red line under a field, his b-error-text with its alert icon. Same id the input points at. */
export function ErrText({ kit, name, id }: { kit: FieldKit; name: string; id: string }): React.ReactElement | null {
  const text = kit.errors[name];
  if (!text) return null;
  return (
    <p className="b-error-text" id={id}>
      <Ic name="i-alert" />
      <span>{text}</span>
    </p>
  );
}

export const Opt = (): React.ReactElement => <span className="b-label__opt">optional</span>;

export function TextField({ kit, name, id, label, extra = {} }: {
  kit: FieldKit;
  name: keyof PilotForm;
  id: string;
  label: React.ReactNode;
  extra?: React.InputHTMLAttributes<HTMLInputElement>;
}): React.ReactElement {
  const bad = Boolean(kit.errors[name]);
  return (
    <div className="b-field" style={DP.field}>
      <label htmlFor={id}>{label}</label>
      <input
        className="b-input"
        id={id}
        name={name}
        type="text"
        value={String(kit.form[name])}
        onChange={kit.onChange}
        aria-invalid={bad}
        aria-describedby={bad ? `${id}-err` : undefined}
        {...extra}
      />
      <ErrText kit={kit} name={name} id={`${id}-err`} />
    </div>
  );
}

export function SelectField({ kit, name, id, label, choices }: {
  kit: FieldKit;
  name: keyof PilotForm;
  id: string;
  label: React.ReactNode;
  choices: readonly { value: string; label: string }[];
}): React.ReactElement {
  return (
    <div className="b-field" style={DP.field}>
      <label htmlFor={id}>{label}</label>
      <select className="b-input" id={id} name={name} value={String(kit.form[name])} onChange={kit.onChange}>
        <option value="">Choose one</option>
        {choices.map((c) => (
          <option key={c.value} value={c.value}>{c.label}</option>
        ))}
      </select>
    </div>
  );
}

export const asChoices = (list: readonly string[]): { value: string; label: string }[] => list.map((v) => ({ value: v, label: v }));

const PROCESS_LIMIT = FIELD_LIMITS.process ?? 5000;

/** Characters used in the process box; turns red past the limit so the cause is visible before sending. */
export function ProcessCount({ length }: { length: number }): React.ReactElement {
  const over = length > PROCESS_LIMIT;
  return (
    <p id="dp-process-count" className={over ? 'b-error-text' : 'b-help'} style={DP.flush} aria-live="polite" data-testid="dp-process-count">
      {length.toLocaleString('en-US')} / {PROCESS_LIMIT.toLocaleString('en-US')} characters
      {over ? ' (too long, please shorten)' : ''}
    </p>
  );
}

export function ProcessField({ kit }: { kit: FieldKit }): React.ReactElement {
  const bad = Boolean(kit.errors.process);
  return (
    <div className="b-field" style={DP.field}>
      {/* His form has no count, so ours must not add height. The count shares the label's line where both fit
          (label 208 px + count 115 px); where they cannot (a phone), demoPilotV6.css tucks it into the box's
          bottom corner instead. Over the limit it stays in the flow, red, under the label. */}
      <div className="dp6-procbox">
        <div className="dp6-labelrow">
          <label htmlFor="dp-process">The process you would start with</label>
          <ProcessCount length={kit.form.process.trim().length} />
        </div>
        <textarea
          className="b-textarea"
          id="dp-process"
          name="process"
          placeholder="What happens today, who does it, and where it hurts."
          value={kit.form.process}
          onChange={kit.onChange}
          aria-invalid={bad}
          aria-describedby={`dp-process-count${bad ? ' dp-process-err' : ''}`}
        />
      </div>
      <ErrText kit={kit} name="process" id="dp-process-err" />
    </div>
  );
}

/**
 * R23 Phase 5: an answer is required and the stored value is the plan key. "Not sure yet" is a
 * real answer. `aria-describedby` points at the error only when there is one.
 */
export function ServiceChoices({ kit }: { kit: FieldKit }): React.ReactElement {
  const bad = Boolean(kit.errors.service);
  return (
    <fieldset style={DP.bareSet} aria-invalid={bad} aria-describedby={bad ? 'dp-service-err' : undefined}>
      <legend className="b-label" style={DP.legend}>Which service are you considering?</legend>
      <div style={DP.chips}>
        {SERVICE_CHOICES.map((choice) => {
          const id = `dp-service-${choice.value.replace(/[^a-z]+/g, '-')}`;
          return (
            <label key={choice.value} htmlFor={id} className="b-choice" style={DP.chip}>
              <input type="radio" id={id} name="service" value={choice.value} checked={kit.form.service === choice.value} onChange={kit.onChange} />
              {choice.label}
            </label>
          );
        })}
      </div>
      <ErrText kit={kit} name="service" id="dp-service-err" />
    </fieldset>
  );
}

/** BE7.2: "What brought you here?", asked only of visitors who came from the brand page. */
export function HeardFromField({ kit }: { kit: FieldKit }): React.ReactElement | null {
  const [ask] = useState(() => fromBrandPage());
  if (!ask) return null;
  return <SelectField kit={kit} name="heardFrom" id="dp-heard" label={<>What brought you here? <Opt /></>} choices={HEARD_FROM_CHOICES} />;
}
