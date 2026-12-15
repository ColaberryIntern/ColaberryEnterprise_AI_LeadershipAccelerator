import React from 'react';
import { Link } from 'react-router-dom';
import { SectionCard, StatusBadge } from '../../components/admin/shell';
import type { Tone } from '../../components/admin/shell/StatusBadge';
import SeeClientScreenButton from './enterpriseClient/SeeClientScreenButton';

/**
 * EnterpriseClientDemoCard - the client's Command Center and demo, for us to show on the call
 * (L13.7). Never sent to the client from here. The links are signed and last 12 hours; the page
 * gets new ones on every load, so the card says when these stop working.
 */
export interface ClientDemo {
  state: 'no_interview' | 'waiting' | 'refused' | 'planning' | 'building' | 'ready' | 'failed' | 'unknown';
  message: string;
  commandCenterUrl: string | null;
  demoUrl: string | null;
  /** The product demo (STORY-950), when the build made one. Optional so older payloads still type. */
  productDemoUrl?: string | null;
  /** The narrated walkthrough (2026-12-14), when this engagement has one. */
  walkthroughVideoUrl?: string | null;
  linkExpiresAt: string | null;
}

/** W41: the client's business account (training login and coworkers). Null until it is linked. */
export interface ClientBusinessAccount {
  id: string;
  name: string;
  status: string;
  members: number;
  adminUrl: string;
}

const BADGE: Record<ClientDemo['state'], { label: string; tone: Tone }> = {
  no_interview: { label: 'Waiting for the interview', tone: 'neutral' },
  waiting: { label: 'Not started yet', tone: 'neutral' },
  refused: { label: 'Not started', tone: 'warning' },
  planning: { label: 'Planning', tone: 'info' },
  building: { label: 'Building', tone: 'info' },
  ready: { label: 'Ready', tone: 'success' },
  failed: { label: 'Failed', tone: 'danger' },
  unknown: { label: 'Unknown', tone: 'warning' },
};

export function EnterpriseClientDemoCard({ demo, businessAccount, clientId }: { demo?: ClientDemo | null; businessAccount?: ClientBusinessAccount | null; clientId?: string }): React.ReactElement | null {
  if (!demo) return null;
  const badge = BADGE[demo.state] || BADGE.unknown;
  return (
    <SectionCard title="Command Center, demos and account" icon="window-line">
      <div data-testid="demo-card" className="small">
        <div className="mb-2">
          <StatusBadge label={badge.label} tone={badge.tone} />
        </div>
        <p className="mb-2">{demo.message}</p>
        {demo.commandCenterUrl || demo.demoUrl || demo.productDemoUrl || demo.walkthroughVideoUrl ? (
          <>
            <div className="d-flex flex-wrap gap-2 mb-2">
              {demo.commandCenterUrl ? (
                <a className="btn btn-primary btn-sm" href={demo.commandCenterUrl} target="_blank" rel="noopener noreferrer">
                  Open Command Center
                </a>
              ) : null}
              {demo.demoUrl ? (
                <a className="btn btn-outline-primary btn-sm" href={demo.demoUrl} target="_blank" rel="noopener noreferrer">
                  Mgmt Demo
                </a>
              ) : null}
              {demo.productDemoUrl ? (
                <a className="btn btn-outline-primary btn-sm" href={demo.productDemoUrl} target="_blank" rel="noopener noreferrer">
                  Open product demo
                </a>
              ) : null}
              {demo.walkthroughVideoUrl ? (
                <a className="btn btn-outline-primary btn-sm" href={demo.walkthroughVideoUrl} target="_blank" rel="noopener noreferrer" data-testid="admin-watch-walkthrough">
                  Watch walkthrough
                </a>
              ) : null}
            </div>
            {/* 2026-12-14: a ready build with no walkthrough says so. An engagement that is
                missing one should be visible from here, not discovered by a client not seeing
                a Watch button on their own page. */}
            {demo.state === 'ready' && !demo.walkthroughVideoUrl ? (
              <p className="text-muted mb-2" data-testid="no-walkthrough">
                No walkthrough video on this engagement yet. The client sees Open, but no Watch button.
              </p>
            ) : null}
            {demo.linkExpiresAt ? (
              <p className="text-muted mb-0">
                These links work until {new Date(demo.linkExpiresAt).toLocaleString('en-US', { timeZone: 'America/Chicago', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })} CT. Reload this page for new ones.
              </p>
            ) : null}
          </>
        ) : null}
        <div className="border-top pt-2 mt-2" data-testid="business-account">
          {businessAccount ? (
            <>
              <Link className="btn btn-outline-secondary btn-sm" to={businessAccount.adminUrl}>
                Business account
              </Link>
              <span className="text-muted ms-2">
                {businessAccount.name} &middot; {businessAccount.members} {businessAccount.members === 1 ? 'person' : 'people'} &middot; {businessAccount.status}
              </span>
              {/* EI2.1: their own Enterprise site as they see it, read only (like a student's screen). */}
              {clientId ? <div className="mt-2"><SeeClientScreenButton clientId={clientId} /></div> : null}
            </>
          ) : (
            <span className="text-muted">No business account linked. One is made when the form arrives and retried for 7 days; older clients predate this.</span>
          )}
        </div>
      </div>
    </SectionCard>
  );
}

export default EnterpriseClientDemoCard;
