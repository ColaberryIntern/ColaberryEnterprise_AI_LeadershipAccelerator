import React from 'react';
import { AgentDetail } from '../../../services/agentDetailApi';
import { ManagerInboxItem } from '../../../services/managerInboxApi';
import AgentOverviewV2MainColumn from './AgentOverviewV2MainColumn';
import AgentOverviewV2Sidebar from './AgentOverviewV2Sidebar';
import AgentOverviewV2Hero from './AgentOverviewV2Hero';
import AgentOverviewV2Metrics from './AgentOverviewV2Metrics';
import AgentOverviewV2NeedsAli from './AgentOverviewV2NeedsAli';
import AgentOverviewV2WorkExplained from './AgentOverviewV2WorkExplained';
import AgentOverviewV2OperationalState from './AgentOverviewV2OperationalState';
import AgentOverviewV2BuilderAgreements from './AgentOverviewV2BuilderAgreements';
import type { TabKey } from './AgentDetailV2Header';

// Agent Detail V2, Overview (2026-09-11) — Ali pasted a full mockup and
// asked to match its format: one flowing two-column page (main content +
// sidebar), replacing the sub-tabbed Overview from Checkpoint H earlier
// this session. Same real content as that version — nothing dropped, see
// the two column components for exactly where each field landed.
//
// Dashboard redesign, Slice 2b (2026-09-19) — the mockup's hero sentence,
// 4-tile KPI shape, and "Needs Ali" card, added above the existing
// two-column grid (a full-width banner, matching the mockup's own
// placement, not squeezed into either column).
//
// Agent Detail redesign, Track A1 (2026-09-21) — Overview becomes the
// default landing tab (AgentDetailPage.tsx); the hero/KPI top is rebuilt in
// the mockup's own dark-gradient `.adv2-hero`/`.adv2-metrics` visual
// language (was plain Bootstrap StatCards — see AgentOverviewV2Hero.tsx's
// and AgentOverviewV2Metrics.tsx's own header comments for the full
// honest-relabeling reasoning). Every one of the 11 real sections that
// existed before this run (6 in MainColumn, 5 in Sidebar) is UNCHANGED —
// this run only touched the top-of-page composition and appended one new
// static explainer card at the end of MainColumn.
//
// Agent workspace R3, shape (2026-12-03) — the page's reference cards are
// grouped under 5 named labels. The accepted plan said "Overview 11 blocks to
// 5"; counted against this file, the real number was 15, not 11 (5 decision
// blocks above the grid: hero, metrics, Needs Ali, Work explained, Attention
// Required; then 5 cards in MainColumn and 5 in the Sidebar). The "11" traces
// to the stale 2026-09-21 comment below, which described the state BEFORE that
// run and before Capabilities was relocated to the Settings tab.
//
// So the 5 is applied where it is true and useful: the 10 REFERENCE cards in
// the grid now sit under 5 named groups. The 5 decision blocks above the grid
// are left exactly as they are - they are what a manager lands on, and R1 and
// R2 just finished making them tell the truth.
//
// Nothing is hidden, collapsed, merged or moved. Grouping by consolidating
// cards would mean deciding what a manager no longer sees by default, which is
// a product call, not a shape change, and is not this release's to make.
//
// Agent workspace R4, the builder strip (2026-12-03) - a SIXTH decision block above the
// grid. R3 left the five there untouched and said so; this one is added deliberately.
//
// The accepted plan wanted three answers here: is the builder present, is a repo attached,
// and has anything been agreed. Re-derived against main, all three claims were wrong. The
// first two are NOT reads of endpoints that already exist: both board endpoints are scoped
// to the signed-in board itself (one is a POST that checks the caller in), and neither can
// be asked about another person. Both need the same missing thing, and it is not an
// endpoint: they are keyed by EMAIL, and a domain's builder is stored as a plain NAME that
// the registry says nothing may follow to a person automatically. Ali's call on 2026-12-03
// was to ship the half that needs no person key, so this strip answers the third question
// only. The third claim was wrong the other way: the record was said to have nowhere to
// live and it has three homes, one of which already carries real rows.
//
// Agent Detail polish round 2 (2026-09-29) — "At a Glance"/"Live Status"
// retired from the nav (AgentDetailV2Header.tsx); Live Status's 2 real
// pieces with no other home (Operational state + reason, the evidenced
// Attention Required list) fold in here, verbatim, via
// AgentOverviewV2OperationalState.tsx — same derivation functions, same
// props this page already receives, zero new fetch.

interface Props {
  detail: AgentDetail;
  inboxItems: ManagerInboxItem[];
  inboxLoading: boolean;
  inboxError: string | null;
  onInboxChanged: () => void;
  onNavigate: (tab: TabKey) => void;
  onReportsToChanged: () => void;
}

export default function AgentOverviewV2({ detail, inboxItems, inboxLoading, inboxError, onInboxChanged, onNavigate, onReportsToChanged }: Props) {
  const agentDisplayName = detail.identity?.display_name || detail.agent.agent_name;

  return (
    <div className="adv2-wrap">
      <AgentOverviewV2Hero detail={detail} onNavigate={onNavigate} />
      <AgentOverviewV2Metrics detail={detail} inboxItems={inboxItems} onNavigate={onNavigate} />
      <div className="adv2-needs-row">
        <AgentOverviewV2NeedsAli agentId={detail.agent.id} inboxItems={inboxItems} inboxLoading={inboxLoading} onInboxChanged={onInboxChanged} onNavigate={onNavigate} />
        <AgentOverviewV2WorkExplained agentId={detail.agent.id} onNavigate={onNavigate} />
      </div>
      <AgentOverviewV2OperationalState detail={detail} inboxItems={inboxItems} inboxLoading={inboxLoading} inboxError={inboxError} />
      <AgentOverviewV2BuilderAgreements agentId={detail.agent.id} />
      <div className="adv2-grid">
        <AgentOverviewV2MainColumn detail={detail} onNavigate={onNavigate} />
        <AgentOverviewV2Sidebar detail={detail} agentId={detail.agent.id} agentDisplayName={agentDisplayName} onReportsToChanged={onReportsToChanged} />
      </div>
    </div>
  );
}
