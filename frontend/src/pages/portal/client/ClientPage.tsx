import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import PortalShell from '../today/PortalShell';
import { card, h2, muted, pillBtn, sub } from '../company/companyUi';
import { getOrgClientOverview, OrgClientOverview, ClientStep } from '../../../services/orgApi';

/**
 * ClientPage (/portal/client, W45) - an Enterprise Client's home.
 *
 * Ali, 2026-11-29: "by default we should have a dashboard that shows them their information, the
 * command center and demo." Where it stands, their Command Center and demo, their meeting with Ali,
 * what they told us, and the two ways onward: invite their team, or open the free AI training.
 *
 * Links to the Command Center and demo are short-lived and fetched fresh on every visit.
 * An account that never booked a demo pilot sees a short note pointing to the training instead.
 */

const fmtWhen = (iso: string): string =>
  new Date(iso).toLocaleString('en-US', { timeZone: 'America/Chicago', weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) + ' CT';
const fmtDay = (iso: string): string => new Date(iso).toLocaleDateString('en-US', { timeZone: 'America/Chicago', month: 'short', day: 'numeric' });

const STEP_TONE: Record<ClientStep['state'], { dot: string; text: string; word: string }> = {
  done: { dot: 'var(--color-success, #1F6F5C)', text: 'var(--text-body)', word: 'Done' },
  current: { dot: 'var(--brand-accent)', text: 'var(--text-strong)', word: 'Now' },
  next: { dot: 'var(--border-default)', text: 'var(--text-muted)', word: 'Next' },
};

const linkBtn: React.CSSProperties = { ...pillBtn, textDecoration: 'none', display: 'inline-flex', alignItems: 'center', minHeight: 44 };
const lineBtn: React.CSSProperties = { ...linkBtn, background: 'transparent', color: 'var(--text-link)', border: 'var(--border-1) solid var(--border-default)' };
const grid: React.CSSProperties = { display: 'grid', gap: 'var(--space-5)', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 320px), 1fr))' };

function Steps({ steps }: { steps: ClientStep[] }): React.ReactElement {
  return (
    <ol data-testid="client-steps" style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: 'var(--space-3)' }}>
      {steps.map((s) => {
        const t = STEP_TONE[s.state];
        return (
          <li key={s.key} data-state={s.state} style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-3)' }}>
            <span aria-hidden="true" style={{ width: 12, height: 12, borderRadius: '50%', flex: 'none', background: s.state === 'next' ? 'transparent' : t.dot, border: `2px solid ${t.dot}` }} />
            <span style={{ flex: 1, color: t.text, fontWeight: s.state === 'current' ? 700 : 500 }}>{s.label}</span>
            <span style={{ ...muted, whiteSpace: 'nowrap' }}>{s.at ? fmtDay(s.at) : t.word}</span>
          </li>
        );
      })}
    </ol>
  );
}

const ClientPage: React.FC = () => {
  const [state, setState] = useState<'loading' | 'ready' | 'none' | 'error'>('loading');
  const [o, setO] = useState<OrgClientOverview | null>(null);

  useEffect(() => {
    let live = true;
    getOrgClientOverview()
      .then((v) => { if (!live) return; setO(v); setState(v ? 'ready' : 'none'); })
      .catch(() => { if (live) setState('error'); });
    return () => { live = false; };
  }, []);

  if (state === 'loading') {
    return <PortalShell><div style={{ ...muted, padding: 'var(--space-8)', textAlign: 'center' }}>Loading your AI project…</div></PortalShell>;
  }
  if (state !== 'ready' || !o) {
    return (
      <PortalShell>
        <div data-testid="client-none" style={{ ...card, maxWidth: 560, margin: 'var(--space-8) auto', textAlign: 'center' }}>
          <h1 style={h2}>{state === 'error' ? 'We couldn’t load your AI project' : 'No AI project on this account'}</h1>
          <p style={{ ...muted, marginBottom: 'var(--space-4)' }}>
            {state === 'error' ? 'Please try again in a minute.' : 'This page is for companies that booked a demo pilot with Colaberry.'}
          </p>
          <Link to="/portal/today" style={linkBtn}>Go to your training</Link>
        </div>
      </PortalShell>
    );
  }

  const { client, demo, meeting, steps } = o;
  const ready = demo.state === 'ready' && (demo.commandCenterUrl || demo.demoUrl);
  return (
    <PortalShell>
      <div data-testid="client-page" style={{ display: 'grid', gap: 'var(--space-6)' }}>
        <header>
          <div style={{ ...sub, color: 'var(--brand-accent)' }}>Your AI project</div>
          <h1 style={{ ...h2, fontSize: 'var(--fs-h2)', fontWeight: 900 }}>{client.company}</h1>
          <p style={muted}>Everything about your demo pilot in one place: where it stands, what we are building, and your meeting with Ali.</p>
        </header>

        <div style={grid}>
          <section data-testid="client-demo" style={{ ...card, borderTop: '4px solid var(--brand-accent)' }} aria-labelledby="cp-demo">
            <h2 id="cp-demo" style={h2}>Your Command Center and demo</h2>
            <p style={{ ...muted, marginBottom: ready ? 'var(--space-4)' : 0 }}>{demo.message}</p>
            {ready ? (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 'var(--space-3)' }}>
                {demo.commandCenterUrl ? <a href={demo.commandCenterUrl} target="_blank" rel="noopener noreferrer" style={linkBtn}>Open Command Center</a> : null}
                {demo.demoUrl ? <a href={demo.demoUrl} target="_blank" rel="noopener noreferrer" style={lineBtn}>Open demo</a> : null}
              </div>
            ) : null}
          </section>

          <section data-testid="client-meeting" style={card} aria-labelledby="cp-meet">
            <h2 id="cp-meet" style={h2}>Your meeting with Ali</h2>
            {meeting ? (
              <>
                <p style={{ fontWeight: 700, margin: '0 0 var(--space-3)' }}>{fmtWhen(meeting.start)}</p>
                {meeting.link ? <a href={meeting.link} target="_blank" rel="noopener noreferrer" style={lineBtn}>Join link</a> : null}
              </>
            ) : (
              <p style={muted}>Not booked yet.</p>
            )}
          </section>
        </div>

        <div style={grid}>
          <section style={card} aria-labelledby="cp-steps">
            <h2 id="cp-steps" style={{ ...h2, marginBottom: 'var(--space-4)' }}>Where it stands</h2>
            <Steps steps={steps} />
          </section>

          <section data-testid="client-told" style={card} aria-labelledby="cp-told">
            <h2 id="cp-told" style={h2}>What you told us</h2>
            {client.process ? <p style={{ margin: 'var(--space-2) 0 var(--space-4)' }}>{client.process}</p> : null}
            <dl style={{ display: 'grid', gridTemplateColumns: 'max-content 1fr', gap: 'var(--space-2) var(--space-4)', margin: 0 }}>
              {client.people !== null ? (<><dt style={muted}>People on it</dt><dd style={{ margin: 0 }}>{client.people}</dd></>) : null}
              {client.hoursPerWeek !== null ? (<><dt style={muted}>Hours a week</dt><dd style={{ margin: 0 }}>{client.hoursPerWeek}</dd></>) : null}
              {client.hoursPerYear !== null ? (<><dt style={muted}>Hours a year</dt><dd style={{ margin: 0, fontWeight: 700 }}>{client.hoursPerYear.toLocaleString('en-US')}</dd></>) : null}
              {client.startTiming ? (<><dt style={muted}>Start</dt><dd style={{ margin: 0 }}>{client.startTiming}</dd></>) : null}
            </dl>
          </section>
        </div>

        <div style={grid}>
          <section style={card} aria-labelledby="cp-team">
            <h2 id="cp-team" style={h2}>Your team</h2>
            <p style={{ ...muted, marginBottom: 'var(--space-4)' }}>Invite colleagues so they can follow the pilot and take the AI training too.</p>
            <Link to="/portal/company#invite" style={lineBtn}>Invite your team</Link>
          </section>
          <section style={card} aria-labelledby="cp-train">
            <h2 id="cp-train" style={h2}>Free AI training</h2>
            <p style={{ ...muted, marginBottom: 'var(--space-4)' }}>Your account includes Colaberry&rsquo;s AI training, for you and everyone you invite.</p>
            <Link to="/portal/today" style={lineBtn}>Open the training</Link>
          </section>
        </div>
      </div>
    </PortalShell>
  );
};

export default ClientPage;
