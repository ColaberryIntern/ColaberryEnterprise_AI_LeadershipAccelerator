import React from 'react';
import { Link } from 'react-router-dom';
import { engagementLabel } from './EngagementCard';
import { CLIENT_TABS, factTotal, stageSteps, type ClientTab } from './clientStages';
import type { ClientDetail } from './clientTypes';

/**
 * 2026-12-22 redesign: one header that says where the deal stands. Company and contact, the stage
 * line (Form to Signed, each with its Central time), the links out, and the tabs.
 */

const hostOf = (url: string): string => {
  try { return new URL(/^https?:\/\//i.test(url) ? url : `https://${url}`).hostname.replace(/^www\./, ''); } catch { return url; }
};
const webHref = (url: string): string | null => {
  const u = /^https?:\/\//i.test(url) ? url : `https://${url}`;
  try { return /^https?:$/.test(new URL(u).protocol) ? u : null; } catch { return null; }
};

function StageLine({ c }: { c: ClientDetail }): React.ReactElement {
  return (
    <ol className="ecp-steps" data-testid="stage-line">
      {stageSteps(c).map((s, i) => (
        <li key={s.label} className={`ecp-step ecp-step--${s.state}`} aria-current={s.state === 'now' ? 'step' : undefined}>
          <span className="ecp-step__dot" aria-hidden="true">{s.state === 'done' ? '\u2713' : s.state === 'lost' ? '\u2715' : i + 1}</span>
          <span className="ecp-step__label">{s.label}</span>
          <span className="ecp-step__note">{s.note}</span>
        </li>
      ))}
    </ol>
  );
}

function tabCount(c: ClientDetail, key: ClientTab): number | null {
  if (key === 'research' && c.research?.dossier) return factTotal(c.research.dossier);
  if (key === 'options' && c.pilotOptions?.length) return c.pilotOptions.length;
  return null;
}

export default function ClientPageHeader({ c, tab, onTab }: { c: ClientDetail; tab: ClientTab; onTab: (t: ClientTab) => void }): React.ReactElement {
  const site = c.website ? webHref(c.website) : null;
  const d = c.research?.dossier;
  const industry = d?.industry || c.research?.industry;
  return (
    <header className="ecp-head">
      <nav aria-label="Breadcrumb" className="small text-muted mb-1">
        <Link to="/admin/enterprise-clients">Enterprise Clients</Link> / {c.company}
      </nav>
      <div className="ecp-head__top">
        <div>
          <h1>{c.company}</h1>
          <div className="ecp-who">
            <b>{c.fullName}</b>{c.role ? ` · ${c.role}` : ''} · {c.email}{c.phone ? ` · ${c.phone}` : ''}
            {site ? <> · <a href={site} target="_blank" rel="noopener noreferrer">{hostOf(c.website)}</a></> : null}
          </div>
          <div className="ecp-tags">
            {industry ? <span className="ecp-tag">{industry}</span> : null}
            {d?.location ? <span className="ecp-tag">{d.location}</span> : null}
            {c.department ? <span className="ecp-tag">{c.department} department</span> : null}
            <span className="ecp-tag">{engagementLabel(c.engagement)} engagement</span>
          </div>
        </div>
        <div className="ecp-actions">
          {c.businessAccount ? <Link className="btn btn-outline-secondary btn-sm" to={c.businessAccount.adminUrl}>Business account</Link> : null}
          {c.basecampUrl ? <a className="btn btn-outline-secondary btn-sm" href={c.basecampUrl} target="_blank" rel="noreferrer">Basecamp list</a> : null}
          {c.projectUrl ? <a className="btn btn-outline-success btn-sm" href={c.projectUrl} target="_blank" rel="noreferrer">Client project</a> : null}
        </div>
      </div>
      <StageLine c={c} />
      <div className="ecp-tabs" role="tablist" aria-label="Client sections">
        {CLIENT_TABS.map((t) => {
          const n = tabCount(c, t.key);
          return (
            <button key={t.key} type="button" role="tab" aria-selected={tab === t.key} className={`ecp-tab${tab === t.key ? ' ecp-tab--on' : ''}`} onClick={() => onTab(t.key)}>
              {t.label}{n !== null ? <span className="ecp-tab__n">{n}</span> : null}
            </button>
          );
        })}
      </div>
    </header>
  );
}
