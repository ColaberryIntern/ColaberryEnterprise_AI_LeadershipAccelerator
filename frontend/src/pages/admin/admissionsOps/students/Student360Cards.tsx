import React from 'react';
import type { StatusCard, StatusKind, Student360 } from '../../../../services/admissionsOpsStudent360Api';
import { centralTime } from '../today/todayFormat';
import { SOURCE_NAME } from './StudentsTable';

/**
 * The four status cards (AO4.2). Each renders only its own card from the API: no card reads another, so a cancelled
 * contract beside an active academic status shows both. data-source and data-synced-at name the system and its last
 * good sync; a card whose system did not answer reads "Did not answer", never blank.
 */
const TITLE: Record<StatusKind, string> = { academic: 'Academic', contract: 'Contract', financial: 'Financial', placement: 'Placement' };
const STATE_LABEL: Record<StatusCard['state'], string | null> = {
  known: null, sample: 'Sample', down: 'Did not answer', not_connected: 'Not connected', not_linked: 'No linked record', not_recorded: 'Nothing recorded', not_applicable: 'Not applicable',
};
const ORDER: StatusKind[] = ['academic', 'contract', 'financial', 'placement'];

function Card({ card }: { card: StatusCard }): React.ReactElement {
  const label = STATE_LABEL[card.state];
  const src = card.source ? SOURCE_NAME[card.source] ?? card.source : null;
  return (
    <div className={`ops-360-card ops-360-card--${card.state}`} data-testid={`card-${card.kind}`} data-state={card.state}
      data-source={card.source ?? ''} data-synced-at={card.synced_at ?? ''}>
      <div className="d-flex justify-content-between align-items-start gap-2">
        <h3 className="ops-360-kind mb-1">{TITLE[card.kind]}</h3>
        {label && <span className="ops-status-chip" data-testid={`card-${card.kind}-state`}>{label}</span>}
      </div>
      {card.facts.map((f) => (
        <div key={`${f.system}-${f.value}`} className="mb-1">
          <span className="ops-360-value">{f.value}</span>
          {f.detail && <span className="ops-muted small d-block">{f.detail}</span>}
          {card.facts.length > 1 && <span className="ops-source-line small d-block">{SOURCE_NAME[f.system] ?? f.system}</span>}
        </div>
      ))}
      {card.note && <p className="small mb-1" data-testid={`card-${card.kind}-note`}>{card.note}</p>}
      <p className="ops-source-line small mb-0" data-testid={`card-${card.kind}-source`}>
        {src ? `Source: ${src}. Last synced ${centralTime(card.synced_at)}.` : 'No system records this.'}
      </p>
    </div>
  );
}

export default function Student360Cards({ cards }: { cards: Student360['cards'] }): React.ReactElement {
  return (
    <div className="ops-360-cards" data-testid="student360-cards">
      {ORDER.map((k) => <Card key={k} card={cards[k]} />)}
      <p className="ops-muted small mb-0 ops-360-caption">These four are tracked separately. A cancelled contract is not an academic withdrawal, and a settled balance is not a completion.</p>
    </div>
  );
}
