import React, { useCallback, useEffect, useState } from 'react';
import { card, muted } from '../../portal/company/companyUi';
import { getDiscovery, handDiscoverySection, type DiscoveryScreenData } from '../../../services/clientDiscoveryApi';
import { SectionCard, SectionEditor } from './discoveryParts';

/**
 * EP2.1 Discovery questions: answer online, save as you go, and hand each section to the right person. Replaces
 * the questionnaire that went out as an attachment and came back as another one, split across teams.
 */
const grid: React.CSSProperties = { display: 'grid', gap: 'var(--space-4)', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 220px), 1fr))' };

export default function DiscoveryScreen(): React.ReactElement {
  const [data, setData] = useState<DiscoveryScreenData | null>(null);
  const [failed, setFailed] = useState(false);
  const [picked, setPicked] = useState<string | null>(null);
  const load = useCallback(() => { getDiscovery().then(setData).catch(() => setFailed(true)); }, []);
  useEffect(() => { load(); }, [load]);
  if (failed) return <p role="alert" style={muted} data-testid="discovery-error">We could not load your questions just now. Please refresh in a minute.</p>;
  if (!data) return <p style={muted} aria-busy="true">Loading...</p>;
  if (data.questionnaires.length === 0) {
    return <div data-testid="client-discovery"><section style={card} data-testid="discovery-empty"><p style={muted}>Your discovery questions will appear here when your Colaberry team sends them.</p></section></div>;
  }
  // A closed questionnaire's sections arrive with canEdit false, so they show read only.
  const sections = data.questionnaires.flatMap((q) => q.sections);
  // Start on the first section that still has open questions and is yours to answer, else the first one.
  const current = sections.find((s) => s.id === picked) || sections.find((s) => s.canEdit && s.answered < s.total) || sections[0];
  const hand = async (to: string | null) => { if (current) { await handDiscoverySection(current.id, to); load(); } };
  return (
    // minmax(0, 1fr): the column never grows past the screen to fit a long name in the hand-to select (390 px check).
    <div data-testid="client-discovery" style={{ display: 'grid', gap: 'var(--space-5)', gridTemplateColumns: 'minmax(0, 1fr)' }}>
      <p style={muted}>Answer online, save as you go, and hand each section to the right person on your team.</p>
      <div style={grid}>{sections.map((s) => <SectionCard key={s.id} s={s} selected={s.id === current.id} onPick={() => setPicked(s.id)} />)}</div>
      {current ? <SectionEditor key={current.id} s={current} people={data.people} onHand={hand} /> : null}
    </div>
  );
}
