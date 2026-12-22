import React, { useState } from 'react';
import * as resultsApi from '../../../../services/brandResultsApi';
import type { Choice, PostTags as Tags, ResultRow, TagChoices } from '../../../../services/brandResultsApi';
import { errorText } from './queueView';

/**
 * Release 5 (W1): one-tap tags for a live post: what kind of post it is, and its pillar and format. The "what's working"
 * step groups posts by these. Each choice saves on its own: only that key is sent, so two quick taps never undo each other.
 * The lists come from the server, so a value the server would refuse is never offered.
 */
const FIELDS: Array<[keyof Tags, string, keyof TagChoices]> = [['post_kind', 'Kind', 'post_kinds'], ['pillar', 'Pillar', 'pillars'], ['format', 'Format', 'formats']];

export default function PostTags({ brandId, row, choices, onSaved }: { brandId: string; row: ResultRow; choices: TagChoices; onSaved: () => Promise<void> }) {
  const [busy, setBusy] = useState<keyof Tags | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);

  const choose = async (key: keyof Tags, value: string) => {
    setBusy(key); setError(null); setSaved(null);
    try {
      await resultsApi.saveTags(brandId, row.id, { [key]: value === '' ? null : value });
      setSaved('Saved.');
      await onSaved();
    } catch (err) { setError(errorText(err, 'That tag did not save. Try again.')); }
    finally { setBusy(null); }
  };

  return (
    <div className="be-cells mt-2" data-testid={`tags-${row.id}`}>
      {FIELDS.map(([key, label, list]) => {
        const offered: Choice[] = choices[list];
        // A value stored before the lists changed (or a slot's own pillar) is still shown as itself, never as "None".
        const current = row[key];
        const options = current && !offered.some((o) => o.key === current) ? [...offered, { key: current, label: current }] : offered;
        return (
          <label key={key} className="small">{label}
            <select className="form-select be-tap" value={row[key] ?? ''} data-key={key} disabled={busy !== null || offered.length === 0}
              onChange={(e) => choose(key, e.target.value)}>
              <option value="">{key === 'post_kind' ? 'Not tagged' : 'None'}</option>
              {options.map((o) => <option key={o.key} value={o.key}>{o.label}</option>)}
            </select>
          </label>
        );
      })}
      {saved && !error && <div className="small text-secondary" role="status">{saved}</div>}
      {error && <div className="small text-danger" role="alert">{error}</div>}
    </div>
  );
}
