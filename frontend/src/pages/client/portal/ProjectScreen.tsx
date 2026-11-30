import React, { useEffect, useState } from 'react';
import { card, h2, muted } from '../../portal/company/companyUi';
import { getClientProject, type ClientProject, type MilestoneStatus } from '../../../services/clientPortalApi';
import { DemoCard } from './homeCards';
import { fmtDay } from './clientPortalFormat';

/**
 * EP1.3 Project and demo: the dated plan staff keep current ("dates move here, not in email"), and the
 * client's Command Center and demo. Each milestone is a stacked row rather than a wide table, so it reads
 * on a phone without sideways scrolling.
 */

const STATUS: Record<MilestoneStatus, { word: string; bg: string; fg: string }> = {
  done: { word: 'Done', bg: 'var(--success-50, #E8F5EE)', fg: 'var(--success-700, #1F6F5C)' },
  in_progress: { word: 'In progress', bg: 'var(--blue-50, #EAF2F6)', fg: 'var(--blue-700, #265A72)' },
  at_risk: { word: 'At risk', bg: 'var(--warning-50, #FFF6DF)', fg: 'var(--warning-700, #8A5A00)' },
  planned: { word: 'Next', bg: 'var(--surface-subtle, #EEF2F6)', fg: 'var(--text-body)' },
};

function Milestones({ items }: { items: ClientProject['milestones'] }): React.ReactElement {
  if (items.length === 0) return <p style={muted}>Your plan will appear here once your Colaberry team sets the dates.</p>;
  return (
    <ol data-testid="milestones" style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: 'var(--space-3)' }}>
      {items.map((m) => {
        const s = STATUS[m.status] || STATUS.planned;
        return (
          <li key={m.id} data-status={m.status} style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) auto', gap: 'var(--space-1) var(--space-3)', paddingBottom: 'var(--space-3)', borderBottom: 'var(--border-1) solid var(--border-subtle)' }}>
            <div style={{ fontWeight: 700, color: 'var(--text-strong)', overflowWrap: 'anywhere' }}>{m.title}</div>
            <span style={{ fontSize: 'var(--fs-caption, 12px)', fontWeight: 700, padding: '2px 10px', borderRadius: 'var(--radius-pill)', background: s.bg, color: s.fg, whiteSpace: 'nowrap', alignSelf: 'start' }}>{s.word}</span>
            <div style={{ ...muted, gridColumn: '1 / -1' }}>
              {[m.dueOn ? `By ${fmtDay(m.dueOn)}` : 'Date to be set', m.whatYouSee ? `You will see: ${m.whatYouSee}` : null].filter(Boolean).join(' · ')}
            </div>
          </li>
        );
      })}
    </ol>
  );
}

export default function ProjectScreen({ onCompany }: { onCompany?: (name: string | null) => void }): React.ReactElement {
  const [project, setProject] = useState<ClientProject | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let live = true;
    getClientProject().then((p) => { if (live) { setProject(p); onCompany?.(p.company); } }).catch(() => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [onCompany]);

  if (failed) return <p role="alert" style={muted} data-testid="project-error">We could not load your plan just now. Please refresh in a minute.</p>;
  if (!project) return <p style={muted} aria-busy="true">Loading...</p>;
  return (
    <div data-testid="client-project" style={{ display: 'grid', gap: 'var(--space-5)' }}>
      <section style={card} aria-labelledby="plan-h">
        <h2 id="plan-h" style={{ ...h2, marginBottom: 'var(--space-4)' }}>Your plan</h2>
        <Milestones items={project.milestones} />
      </section>
      <DemoCard demo={project.demo} />
    </div>
  );
}
