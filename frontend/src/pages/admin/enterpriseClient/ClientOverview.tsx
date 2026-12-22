import React from 'react';
import { SectionCard } from '../../../components/admin/shell';
import EnterpriseClientMeetingCard from '../EnterpriseClientMeetingCard';
import ClientGlance from './ClientGlance';
import { activity, centralTime, nextStep, topHoursBack, type ClientTab } from './clientStages';
import type { ClientDetail } from './clientTypes';

/** 2026-12-22 redesign: the Overview tab. Decide from here; every card links to the tab with the detail. */

function NextStepBox({ c, onTab }: { c: ClientDetail; onTab: (t: ClientTab) => void }): React.ReactElement {
  const n = nextStep(c);
  return (
    <div className="ecp-next" data-testid="next-step">
      <div>
        <div className="ecp-next__k">Next step</div>
        <h2>{n.title}</h2>
        <p>{n.detail}</p>
      </div>
      {n.tab ? <button type="button" className="btn btn-primary btn-sm" onClick={() => onTab(n.tab as ClientTab)}>{n.action}</button> : null}
    </div>
  );
}

function Kpis({ c }: { c: ClientDetail }): React.ReactElement {
  const back = topHoursBack(c);
  const kpis: Array<[string, string]> = [
    [c.peopleCount !== null ? String(c.peopleCount) : '?', 'People on this process'],
    [c.hoursPerWeek !== null ? String(c.hoursPerWeek) : '?', 'Hours per week today'],
    [c.hoursPerYear ? c.hoursPerYear.toLocaleString('en-US') : '?', 'Hours per year today'],
    ...(back ? [[back, 'Hours back a year, top option'] as [string, string]] : []),
    [c.startTiming || 'Not stated', 'Wants to start'],
  ];
  return (
    <div className="ecp-kpis" data-testid="kpis">
      {kpis.map(([v, l]) => (
        <div key={l} className="ecp-kpi"><div className="ecp-kpi__v">{v}</div><div className="ecp-kpi__l">{l}</div></div>
      ))}
    </div>
  );
}

const firstOf = (c: ClientDetail, dim: string): string | undefined => c.writeup.find((w) => w.dimension === dim)?.value;
const go = (onTab: (t: ClientTab) => void, t: ClientTab, label: string) => (
  <button type="button" className="btn btn-link btn-sm p-0" onClick={() => onTab(t)}>{label}</button>
);

function NeedCard({ c, onTab }: { c: ClientDetail; onTab: (t: ClientTab) => void }): React.ReactElement {
  const hurts = firstOf(c, 'pain_points');
  return (
    <SectionCard title="What they need" icon="focus-3-line" actions={go(onTab, 'interview', 'Full interview')}>
      <dl className="ecp-kv">
        <dt>The process</dt><dd>{firstOf(c, 'current_workflow') || c.process}</dd>
        {hurts ? <><dt>What hurts</dt><dd>{hurts}</dd></> : null}
        <dt>AI must return</dt><dd>{c.requiredReturn || 'Not stated'}</dd>
        <dt>Service asked for</dt><dd>{c.service || 'Not stated'}</dd>
        <dt>Also decides</dt><dd>{c.otherDeciders || 'Not stated'}</dd>
      </dl>
    </SectionCard>
  );
}

function BriefCard({ c, onTab }: { c: ClientDetail; onTab: (t: ClientTab) => void }): React.ReactElement {
  return (
    <SectionCard title="Company in brief" icon="building-line" actions={c.research ? go(onTab, 'research', 'All research') : undefined}>
      {c.research ? (
        <>
          <p className="ecp-lead">{c.research.summary}</p>
          <ClientGlance c={c} />
        </>
      ) : <p className="small text-muted mb-0">The AI researches the company a few minutes after the interview.</p>}
    </SectionCard>
  );
}

function PilotCard({ c, onTab }: { c: ClientDetail; onTab: (t: ClientTab) => void }): React.ReactElement | null {
  const top = c.pilotOptions?.[0];
  if (!top) return null;
  const back = topHoursBack(c);
  return (
    <SectionCard title="Recommended pilot" icon="lightbulb-line" actions={go(onTab, 'options', `Compare all ${c.pilotOptions!.length}`)}>
      <span className={`ecp-svc ecp-svc--${top.service.toLowerCase()}`}>{top.service}</span>
      <div className="fw-semibold mt-2" style={{ color: '#1E293B' }}>{top.title}</div>
      <p className="small mb-2">{top.what_it_does}</p>
      {back ? <div className="ecp-roi mb-0"><div className="ecp-roi__row"><span className="text-muted">Hours back a year (internal)</span><b>{back}</b></div></div> : null}
    </SectionCard>
  );
}

/** The links we show on the call. The Demo and build tab has the build state, account and expiry. */
function DemoLinks({ c, onTab }: { c: ClientDetail; onTab: (t: ClientTab) => void }): React.ReactElement | null {
  const d = c.demo;
  if (!d) return null;
  const links: Array<[string, string | null | undefined]> = [
    ['Command Center', d.commandCenterUrl], ['Mgmt demo', d.demoUrl], ['Product demo', d.productDemoUrl], ['Walkthrough video', d.walkthroughVideoUrl],
  ];
  const live = links.filter(([, u]) => u);
  return (
    <SectionCard title="Demo and links" icon="window-line" actions={go(onTab, 'demo', 'Build details')}>
      {live.length ? (
        <div className="d-flex flex-wrap gap-2" data-testid="overview-links">
          {live.map(([label, u]) => <a key={label} className="btn btn-outline-primary btn-sm" href={u as string} target="_blank" rel="noopener noreferrer">{label}</a>)}
        </div>
      ) : <p className="small text-muted mb-0">{d.message}</p>}
    </SectionCard>
  );
}

function ActivityCard({ c }: { c: ClientDetail }): React.ReactElement {
  return (
    <SectionCard title="Activity" icon="time-line">
      <ul className="ecp-timeline" data-testid="activity">
        {activity(c).map((a, i) => <li key={i}><span className="ecp-timeline__at">{centralTime(a.at)}</span>{a.text}</li>)}
      </ul>
    </SectionCard>
  );
}

export default function ClientOverview({ c, onTab }: { c: ClientDetail; onTab: (t: ClientTab) => void }): React.ReactElement {
  return (
    <div data-testid="tab-overview">
      <NextStepBox c={c} onTab={onTab} />
      <Kpis c={c} />
      <div className="row g-3">
        <div className="col-lg-7">
          <NeedCard c={c} onTab={onTab} />
          <BriefCard c={c} onTab={onTab} />
        </div>
        <div className="col-lg-5">
          <PilotCard c={c} onTab={onTab} />
          <DemoLinks c={c} onTab={onTab} />
          <EnterpriseClientMeetingCard plan={c.plan} interviewed={Boolean(c.interviewedAt)} />
          <ActivityCard c={c} />
        </div>
      </div>
    </div>
  );
}
