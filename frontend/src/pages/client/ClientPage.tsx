import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import ClientLayout, { TRAINING_HOME } from './ClientLayout';
import DemoPreview from './portal/DemoPreview';
import ClientIntake from './ClientIntake';
import { card, h2, muted, pillBtn, sub, inputStyle } from '../portal/company/companyUi';
import CommandCenterLink from '../portal/company/CommandCenterLink';
import { getOrgClientOverview, OrgClientOverview, ClientStep, inviteMembers } from '../../services/orgApi';

/**
 * ClientPage (/ai-project, W45 + W48) - an Enterprise Client's home, on the client site (ClientLayout),
 * outside the training portal. /portal/client redirects here.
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

/** W48: invite a colleague from the client site, without going into the portal. */
function InviteForm(): React.ReactElement {
  const [email, setEmail] = useState('');
  const [sending, setSending] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const send = useCallback(async () => {
    const e = email.trim();
    if (!/\S+@\S+\.\S+/.test(e)) { setMsg({ ok: false, text: 'Enter a valid work email.' }); return; }
    setSending(true); setMsg(null);
    try {
      await inviteMembers({ emails: [e] });
      setEmail('');
      setMsg({ ok: true, text: `Invite sent to ${e}.` });
    } catch {
      setMsg({ ok: false, text: 'Could not send that invite. Please try again.' });
    } finally { setSending(false); }
  }, [email]);
  return (
    <div data-testid="client-invite">
      <div style={{ display: 'flex', gap: 'var(--space-3)', flexWrap: 'wrap' }}>
        <label htmlFor="cp-invite-email" style={{ position: 'absolute', left: -9999 }}>Colleague's work email</label>
        <input id="cp-invite-email" type="email" placeholder="colleague@company.com" value={email} disabled={sending}
          onChange={(ev) => setEmail(ev.target.value)} onKeyDown={(ev) => { if (ev.key === 'Enter') void send(); }}
          style={{ ...inputStyle, flex: 1, minWidth: 200, minHeight: 44 }} />
        <button type="button" onClick={() => void send()} disabled={sending} style={{ ...linkBtn, opacity: sending ? 0.7 : 1 }}>
          {sending ? 'Sending…' : 'Send invite'}
        </button>
      </div>
      {msg ? <p role="status" style={{ ...muted, marginTop: 'var(--space-2)', color: msg.ok ? 'var(--text-body)' : 'var(--color-danger, #B3261E)' }}>{msg.text}</p> : null}
    </div>
  );
}

const ClientPage: React.FC = () => {
  const [state, setState] = useState<'loading' | 'ready' | 'none' | 'error'>('loading');
  const [o, setO] = useState<OrgClientOverview | null>(null);

  const live = React.useRef(true);
  const load = useCallback(() => {
    getOrgClientOverview()
      .then((v) => { if (!live.current) return; setO(v); setState(v ? 'ready' : 'none'); })
      .catch(() => { if (live.current) setState('error'); });
  }, []);
  useEffect(() => {
    live.current = true;
    load();
    return () => { live.current = false; };
  }, [load]);

  if (state === 'loading') {
    return <ClientLayout><div style={{ ...muted, padding: 'var(--space-8)', textAlign: 'center' }}>Loading your AI project…</div></ClientLayout>;
  }
  if (state !== 'ready' || !o) {
    const noProject = (
        <div data-testid="client-none" style={{ ...card, maxWidth: 560, margin: 'var(--space-8) auto', textAlign: 'center' }}>
          <h1 style={h2}>{state === 'error' ? 'We couldn’t load your AI project' : 'No AI project on this account'}</h1>
          <p style={{ ...muted, marginBottom: 'var(--space-4)' }}>
            {state === 'error' ? 'Please try again in a minute.' : 'This page is for companies that booked a demo pilot with Colaberry.'}
          </p>
          <Link to={TRAINING_HOME} style={linkBtn}>Go to your training</Link>
        </div>
    );
    // SC9.2: no AI project yet. Someone who signed up on Ali's card has a draft intake to finish here; anyone else
    // (or when the draft cannot be read, or Synapse Connect is off) sees the card above, as before.
    return <ClientLayout>{state === 'none' ? <ClientIntake fallback={noProject} onSent={load} /> : noProject}</ClientLayout>;
  }

  const { client, demo, meeting, steps } = o;
  // 2026-12-11: a client sees only their demo. CommandCenterLink shows only when the server sends a link.
  const ready = demo.state === 'ready' && demo.demoUrl;
  return (
    <ClientLayout company={client.company}>
      <div data-testid="client-page" style={{ display: 'grid', gap: 'var(--space-6)' }}>
        <header>
          <div style={{ ...sub, color: 'var(--brand-accent)' }}>Your AI project</div>
          <h1 style={{ ...h2, fontSize: 'var(--fs-h2)', fontWeight: 900 }}>{client.company}</h1>
          <p style={muted}>Everything about your demo pilot in one place: where it stands, what we are building, and your meeting with Business Development.</p>
        </header>

        <div style={grid}>
          <section data-testid="client-demo" style={{ ...card, borderTop: '4px solid var(--brand-accent)' }} aria-labelledby="cp-demo">
            <h2 id="cp-demo" style={h2}>Your demo</h2>
            <p style={{ ...muted, marginBottom: ready ? 'var(--space-4)' : 0 }}>{demo.message}</p>
            {ready && demo.demoUrl ? (
              <DemoPreview url={demo.demoUrl} videoUrl={demo.videoUrl} />
            ) : null}
            <CommandCenterLink demo={demo} />
          </section>

          <section data-testid="client-meeting" style={card} aria-labelledby="cp-meet">
            <h2 id="cp-meet" style={h2}>Your meeting with Business Development</h2>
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
            <InviteForm />
          </section>
          <section style={card} aria-labelledby="cp-train">
            <h2 id="cp-train" style={h2}>Your AI training</h2>
            <p style={{ ...muted, marginBottom: 'var(--space-4)' }}>Your account includes Colaberry&rsquo;s AI training, for you and everyone you invite.</p>
            <Link to={TRAINING_HOME} style={lineBtn}>Open the training</Link>
          </section>
        </div>
      </div>
    </ClientLayout>
  );
};

export default ClientPage;
