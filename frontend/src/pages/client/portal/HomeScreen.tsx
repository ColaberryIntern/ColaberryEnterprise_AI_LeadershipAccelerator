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

  // EV1.2: Home says what they signed up for. A Train client has no pilot to stage; only a Build client has a demo.
  const engagement = home.engagement || 'build';
  return (
    <div data-testid="client-home" data-engagement={engagement} style={{ display: 'grid', gap: 'var(--space-5)' }}>
      {home.promise && <p style={{ margin: 0, fontSize: 'var(--fs-body-lg, 1.125rem)', color: 'var(--text-body)' }} data-testid="home-promise">{home.promise}</p>}
      <div style={grid2}><NeededCard needed={home.needed} /><MeetingCard meeting={home.nextMeeting} /></div>
      {engagement !== 'train' && <StageCard stage={home.stage} title={engagement === 'guide' ? 'Where your program stands' : undefined} />}
      <div style={grid3}>{home.demo && <DemoCard demo={home.demo} />}<TeamCard team={home.team} /><ActivityCard activity={home.activity} /></div>
    </div>
  );
}
