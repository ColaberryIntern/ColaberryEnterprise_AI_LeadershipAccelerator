import React, { useEffect, useState } from 'react';
import { muted } from '../../portal/company/companyUi';
import { getClientHome, type ClientHome } from '../../../services/clientPortalApi';
import { NeededCard, MeetingCard, StageCard, DemoCard, TeamCard, ActivityCard } from './homeCards';

/** EP1.2 Home: "what do you need from me, and by when" first, as in the approved mockup. */

const grid2: React.CSSProperties = { display: 'grid', gap: 'var(--space-5)', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 320px), 1fr))' };
const grid3: React.CSSProperties = { ...grid2, gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 260px), 1fr))' };

export default function HomeScreen({ onCompany }: { onCompany?: (name: string | null) => void }): React.ReactElement {
  const [home, setHome] = useState<ClientHome | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let live = true;
    getClientHome()
      .then((h) => { if (live) { setHome(h); onCompany?.(h.company); } })
      .catch(() => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [onCompany]);

  if (failed) return <p role="alert" style={muted} data-testid="home-error">We could not load your page just now. Please refresh in a minute.</p>;
  if (!home) return <p style={muted} aria-busy="true">Loading...</p>;

  return (
    <div data-testid="client-home" style={{ display: 'grid', gap: 'var(--space-5)' }}>
      <div style={grid2}><NeededCard needed={home.needed} /><MeetingCard meeting={home.nextMeeting} /></div>
      <StageCard stage={home.stage} />
      <div style={grid3}><DemoCard demo={home.demo} /><TeamCard team={home.team} /><ActivityCard activity={home.activity} /></div>
    </div>
  );
}
