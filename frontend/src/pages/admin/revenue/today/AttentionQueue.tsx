import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { SectionCard } from '../../../../components/admin/shell';
import type { SectionKey } from '../screens';
import type { AttentionItem, Lens, Load } from './todayApi';
import { filterByLens, lensCount, usd, visibleLenses } from './todayModel';

/**
 * RV2.4: lens buttons with counts over the one Needs-attention queue (RV2.3). A lens count is always the length of
 * the queue that lens shows (the same filter), and the queue keeps the server's order: today first, then money.
 */
function Row({ item }: { item: AttentionItem }): React.ReactElement {
  const today = item.when === 'today';
  return (
    <li className="rev-q" data-testid="rev-queue-item">
      <div className="rev-q-w">
        <span className={`badge ${item.rule === 'couldNotCheck' ? 'text-bg-warning' : today ? 'text-bg-danger' : 'text-bg-light'} me-2`}>{today ? 'Today' : 'This week'}</span>
        <b className="rev-q-title">{item.title}</b>
        {item.moneyAtStake !== null && <span className="rev-q-money">{usd(item.moneyAtStake)} at stake</span>}
        <p className="mb-1">{item.why}</p>
        {item.sources.length > 0 && <p className="rev-muted mb-0">Checked in {item.sources.join(', ')}</p>}
      </div>
      <Link to={item.href} className="btn btn-sm btn-outline-primary rev-q-open">Open</Link>
    </li>
  );
}

export default function AttentionQueue({ state, held }: { state: Load<{ items: AttentionItem[] }>; held: readonly SectionKey[] }): React.ReactElement | null {
  const [lens, setLens] = useState<Lens | 'all'>('all');
  if (state.status === 'off' || state.status === 'denied') return null;
  const items = state.status === 'ready' ? state.data.items : [];
  const lenses = visibleLenses(held);
  const shown = filterByLens(items, lens);
  const label = lens === 'all' ? 'everything' : lenses.find((l) => l.id === lens)?.label ?? lens;
  const btn = (id: Lens | 'all', text: string, systems: string) => (
    <button key={id} type="button" className={`rev-lens${lens === id ? ' on' : ''}`} aria-pressed={lens === id} onClick={() => setLens(id)} data-testid={`rev-lens-${id}`}>
      <b>{text}<span className="rev-lens-n" data-testid={`rev-lens-count-${id}`}>{state.status === 'ready' ? lensCount(items, id) : ''}</span></b>
      <small>{systems}</small>
    </button>
  );
  return (
    <>
      <div className="rev-lenses" role="group" aria-label="Filter the queue">
        {btn('all', 'Everything', 'Every check')}
        {lenses.map((l) => btn(l.id, l.label, l.systems))}
      </div>
      <SectionCard title={`Needs attention: ${label}`} subtitle={state.status === 'ready' ? `${shown.length} ${shown.length === 1 ? 'item' : 'items'}, most urgent first` : undefined}>
        {state.status === 'loading' && <p className="rev-muted mb-0" data-testid="rev-queue-status">Loading</p>}
        {state.status === 'error' && <p className="rev-muted mb-0" data-testid="rev-queue-status">Unavailable: the attention list did not load. Each section still shows its own records.</p>}
        {state.status === 'ready' && (shown.length === 0
          ? <p className="rev-muted mb-0" data-testid="rev-queue-empty">Nothing here.</p>
          : <ul className="rev-queue" data-testid="rev-queue">{shown.map((i) => <Row key={`${i.rule}-${i.title}`} item={i} />)}</ul>)}
      </SectionCard>
    </>
  );
}
