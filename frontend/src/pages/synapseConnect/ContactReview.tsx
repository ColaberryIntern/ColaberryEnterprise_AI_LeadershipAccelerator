import React from 'react';
import type { ContactFieldsInput } from '../../services/connectCaptureApi';

/**
 * Synapse Connect (SC5.5): "Contact identified". The fields read from a card or a voice note, each one marked when the
 * reader was not sure of it (amber, with the words "Check this", so it does not rely on color alone). Edit turns the
 * rows into inputs. The photo, when there is one, shows above the fields.
 */
export type ReviewField = keyof ContactFieldsInput;
export const REVIEW_FIELDS: { key: ReviewField; label: string; type: string }[] = [
  { key: 'name', label: 'Name', type: 'text' }, { key: 'title', label: 'Title', type: 'text' },
  { key: 'company', label: 'Company', type: 'text' }, { key: 'email', label: 'Email', type: 'email' },
  { key: 'phone', label: 'Phone', type: 'tel' }, { key: 'website', label: 'Website', type: 'url' },
  { key: 'city', label: 'City', type: 'text' },
];

interface Props {
  values: ContactFieldsInput;
  low: ReadonlySet<ReviewField>;
  editing: boolean;
  photoUrl: string | null;
  onChange: (key: ReviewField, value: string) => void;
}

export default function ContactReview({ values, low, editing, photoUrl, onChange }: Props): React.ReactElement {
  return (
    <div className="sc-review">
      {photoUrl && <img className="sc-photo" src={photoUrl} alt="The business card you photographed" />}
      <dl className="sc-fields">
        {REVIEW_FIELDS.map(({ key, label, type }) => {
          const unsure = low.has(key);
          const id = `sc-f-${key}`;
          return (
            <div key={key} className={unsure ? 'sc-fieldrow sc-low' : 'sc-fieldrow'} data-field={key} data-low={unsure ? 'true' : 'false'}>
              <dt>{editing ? <label htmlFor={id}>{label}</label> : label}{unsure && <span className="sc-check"><i className="ri-error-warning-line" aria-hidden="true" />Check this</span>}</dt>
              <dd>
                {editing
                  ? <input id={id} type={type} value={values[key] ?? ''} onChange={(e) => onChange(key, e.target.value)} />
                  : <span>{values[key] || <em>Not found</em>}</span>}
              </dd>
            </div>
          );
        })}
      </dl>
    </div>
  );
}
