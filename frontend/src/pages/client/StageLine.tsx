import React from 'react';
import type { StageView } from '../../services/orgApi';

/**
 * StageLine (SC9.3, R5_DESIGN_NOTE.md D6): where a card signup stands, from the server's stages: opened the card,
 * signed up, intake n of N (or sent), demo started. Done stages carry a check; the rest are muted.
 */
export default function StageLine({ stages }: { stages: StageView[] }): React.ReactElement {
  return (
    <ol data-testid="stage-line" aria-label="Where it stands"
      style={{ listStyle: 'none', margin: 'var(--space-3) 0 0', padding: 0, display: 'flex', flexWrap: 'wrap', gap: 'var(--space-2) var(--space-4)', fontSize: 'var(--fs-body-sm)' }}>
      {stages.map((s) => (
        <li key={s.key} data-done={s.done ? 'true' : 'false'} style={{ display: 'inline-flex', alignItems: 'center', gap: 4, color: s.done ? 'var(--text-strong)' : 'var(--text-muted)', fontWeight: s.done ? 600 : 400 }}>
          <i className={s.done ? 'ri-checkbox-circle-fill' : 'ri-checkbox-blank-circle-line'} aria-hidden="true" style={{ color: s.done ? 'var(--color-success, #1F6F5C)' : 'var(--border-default)' }} />
          {s.label}{s.done ? <span className="visually-hidden"> (done)</span> : null}
        </li>
      ))}
    </ol>
  );
}
