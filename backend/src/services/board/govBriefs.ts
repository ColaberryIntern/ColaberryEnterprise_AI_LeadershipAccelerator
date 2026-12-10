/**
 * govBriefs (GV3.1, Gov Contracts process Release 3; design "The Brief button", Ali 2026-12-08). Session CC-20261205-sch1.
 *
 * A Brief button builds a one-page visual from live data and opens it in the browser, fresh on every press. Four briefs:
 *   intern    each of MY contracts (assigned through a working role): stage, days left, open needs, whose turn, the next thing
 *   sharath   needs waiting on him (oldest first), packages to review, filings due this week, results to record
 *             (the same four lists as his Gov Contracts section, govSharathSection)
 *   ali       decisions waiting (bid or not, gold gates, approvals), today's recommended bids (govBands), pipeline by
 *             stage, anything stuck over 3 days
 *   contract  where it is, who it waits on, the next step, time left (the contract Brief, boardGovBrief, plus whose turn)
 *
 * This file is PURE: data in, brief model out, no I/O and no clock (the caller passes `now`). The loader is govBriefsLoad.ts,
 * the server-side page is govBriefHtml.ts, the board route was removed in GP5 (A12); govBasecampRunner's Brief PDF still uses these builders.
 *
 * Whose turn: the approval chain (GV2.3, gov_approvals) is the authority when its reader is present (`approval` below).
 * Without it the turn is DERIVED from the stage, the open needs and the three work tabs (GV2.1). Kes is left out (M0 6A):
 * every decision is Ali's.
 */
import type { GovContractLine } from './boardGovService';
import type { GovBrief, BriefReadiness } from './boardGovBrief';
import type { GovSectionOut, SectionPackage } from '../factory/govSharathSection';
import type { QueueVettedItem } from './boardVettedBids';
import { bandFor, sortByBand, type GovBand } from '../factory/govBands';

export const BRIEF_KINDS = ['intern', 'sharath', 'ali', 'contract'] as const;
export type BriefKind = (typeof BRIEF_KINDS)[number];
export const STUCK_DAYS = 3;
/** Rows drawn per list on the one page; the counts always carry the full number. */
export const SHOW = 12;
const DAY = 86400e3;
const TZ = 'America/Chicago';

export type TurnWho = 'intern' | 'sharath' | 'ali' | 'nobody' | 'unknown';
export type TurnSource = 'approvals' | 'stage' | 'needs' | 'work_tabs' | 'none';
export interface WhoseTurn { who: TurnWho; label: string; source: TurnSource }
/** What the GV2.3 approval chain says is waiting, when its reader is present. */
export interface ApprovalTurn { who: 'intern' | 'sharath' | 'ali'; what: string }
/** The parts of a work tab (govWorkTabs.WorkTabView) the turn reads. */
export interface TabLite { label: string; state: 'locked' | 'open' | 'done'; lockedReason: string | null; steps: Array<{ storyId: string; title: string; verified: boolean }> }

export interface TurnInput {
  stage: string;
  interns: string[];
  deciding?: boolean | null;
  approval: ApprovalTurn | null;
  /** Open needs only Ali answers (approvals, pricing); null = could not be read. */
  aliNeeds: number | null;
  /** Every other open need (Sharath answers them); null = could not be read. */
  teamNeeds: number | null;
  tabs: TabLite[] | null;
}

// ---------------------------------------------------------------- small pure helpers

/** "Dec 8, 9:40 AM CT"; '' for an unreadable instant. */
export function ctTime(ms: number): string {
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return '';
  return `${d.toLocaleString('en-US', { timeZone: TZ, month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })} CT`;
}

/** "3 days left", "Due today", "2 days past due", "No due date". */
export function timeLeftText(daysLeft: number | null): string {
  if (daysLeft == null) return 'No due date';
  if (daysLeft < 0) return `${Math.abs(daysLeft)} day${daysLeft === -1 ? '' : 's'} past due`;
  if (daysLeft === 0) return 'Due today';
  return `${daysLeft} day${daysLeft === 1 ? '' : 's'} left`;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const internLabel = (names: string[]) => (names.length ? names.join(', ') : 'the assigned intern');

export const STAGE_LABEL: Record<string, string> = {
  qualifying: 'Qualifying', ready_to_assign: 'Ready to assign', in_build: 'In build', passed: 'Passed',
};

/**
 * Pure. Whose turn on one contract and the one next thing. Order: the approval chain (GV2.3) when present; the stage (not
 * decided / not assigned is Ali's); Ali's open needs; the team's open needs (Sharath); the first work tab not done; all
 * three tabs done = Sharath's facts review then Ali's gold gate (M0 3A).
 */
export function whoseTurnFrom(t: TurnInput): { turn: WhoseTurn; next: string } {
  const turn = (who: TurnWho, label: string, source: TurnSource) => ({ who, label, source });
  if (t.approval) {
    const label = t.approval.who === 'intern' ? internLabel(t.interns) : t.approval.who === 'sharath' ? 'Sharath' : 'Ali';
    return { turn: turn(t.approval.who, label, 'approvals'), next: t.approval.what };
  }
  if (t.stage === 'passed') return { turn: turn('nobody', 'Nobody', 'stage'), next: 'Nothing: not bidding.' };
  if (t.stage === 'qualifying' || t.deciding === true) return { turn: turn('ali', 'Ali', 'stage'), next: 'Decide whether to bid.' };
  if (t.stage === 'ready_to_assign') return { turn: turn('ali', 'Ali', 'stage'), next: 'Assign the interns.' };
  if (t.aliNeeds && t.aliNeeds > 0) return { turn: turn('ali', 'Ali', 'needs'), next: `Answer ${plural(t.aliNeeds, 'decision')} on the contract.` };
  if (t.teamNeeds && t.teamNeeds > 0) return { turn: turn('sharath', 'Sharath', 'needs'), next: `Answer ${plural(t.teamNeeds, 'open need')}.` };
  if (!t.tabs || !t.tabs.length) {
    if (t.aliNeeds == null || t.teamNeeds == null) return { turn: turn('unknown', 'Unknown: could not be read just now', 'none'), next: 'Refresh the Brief in a minute.' };
    return { turn: turn('intern', internLabel(t.interns), 'none'), next: 'Work the next story on the contract.' };
  }
  const tab = t.tabs.find((x) => x.state !== 'done');
  if (!tab) return { turn: turn('sharath', 'Sharath', 'work_tabs'), next: 'Facts review of the package, then Ali\'s gold gate.' };
  if (tab.state === 'locked') {
    return /not on file/.test(tab.lockedReason ?? '')
      ? { turn: turn('ali', 'Ali', 'work_tabs'), next: 'Rebuild the contract\'s project: some P steps are not on file.' }
      : { turn: turn('intern', internLabel(t.interns), 'work_tabs'), next: tab.lockedReason ?? `Open the ${tab.label} tab.` };
  }
  const step = tab.steps.find((s) => !s.verified);
  return { turn: turn('intern', internLabel(t.interns), 'work_tabs'), next: `${tab.label} tab: ${step ? step.title : 'finish its steps'}.` };
}

// ---------------------------------------------------------------- intern

export interface InternContractIn { line: GovContractLine; openNeeds: number | null; turn: TurnInput }
export interface InternRow {
  projectId: string; title: string; agency: string | null; stage: string; stageLabel: string; daysLeft: number | null; timeLeft: string;
  priority: boolean; openNeeds: number | null; whoseTurn: WhoseTurn; next: string;
}
export interface InternBrief {
  kind: 'intern'; generatedAt: string; generatedAtCt: string; person: string;
  counts: { contracts: number; yourTurn: number; priority: number }; nextThing: string | null; contracts: InternRow[];
}

const soonest = (a: { daysLeft: number | null; title: string }, b: { daysLeft: number | null; title: string }) =>
  (a.daysLeft ?? 1e9) - (b.daysLeft ?? 1e9) || a.title.localeCompare(b.title);

/** Pure. The caller's own contracts only: the loader passes nothing else (server-enforced there). */
export function buildInternBrief(person: string, rows: InternContractIn[], now: number): InternBrief {
  const contracts = rows.map(({ line, openNeeds, turn }) => {
    const w = whoseTurnFrom(turn);
    return { projectId: line.deliveryProjectId ?? '', title: line.title, agency: line.agency, stage: line.stage, stageLabel: STAGE_LABEL[line.stage] ?? line.stage,
      daysLeft: line.daysLeft, timeLeft: timeLeftText(line.daysLeft), priority: line.daysLeft != null && line.daysLeft <= 5, openNeeds, whoseTurn: w.turn, next: w.next };
  }).sort(soonest);
  const mine = contracts.filter((c) => c.whoseTurn.who === 'intern');
  return {
    kind: 'intern', generatedAt: new Date(now).toISOString(), generatedAtCt: ctTime(now), person,
    counts: { contracts: contracts.length, yourTurn: mine.length, priority: contracts.filter((c) => c.priority).length },
    nextThing: mine[0] ? `${mine[0].title}: ${mine[0].next}` : null, contracts,
  };
}

// ---------------------------------------------------------------- sharath

export interface SharathBrief {
  kind: 'sharath'; generatedAt: string; generatedAtCt: string;
  counts: { needs: number; packages: number; filings: number; results: number }; nextThing: string | null;
  needs: Array<{ projectId: string; contract: string; ask: string; waitingSinceCt: string | null; daysWaiting: number | null; fatal: boolean }>;
  packages: Array<{ projectId: string; contract: string; documents: number; readySinceCt: string | null; closeDateCt: string | null; daysLeft: number | null }>;
  filings: Array<{ projectId: string; contract: string; closeDateCt: string; daysLeft: number; status: string }>;
  results: Array<{ projectId: string; contract: string; submittedAtCt: string | null; externalRef: string | null }>;
  problems: string[];
}

/** Pure. Sharath's four lists from his section (already sorted there), each cut to SHOW rows. */
export function buildSharathBrief(s: GovSectionOut, now: number): SharathBrief {
  const needs = s.needs.slice(0, SHOW).map((n) => ({ projectId: n.projectId, contract: n.contract, ask: n.ask, waitingSinceCt: n.waitingSinceCt,
    daysWaiting: n.daysWaiting, fatal: n.blocking === 'fatal' }));
  const packages = s.packages.slice(0, SHOW).map((p) => ({ projectId: p.projectId, contract: p.contract, documents: p.documents, readySinceCt: p.readySinceCt,
    closeDateCt: p.closeDateCt, daysLeft: p.daysLeft }));
  const filings = s.filings.slice(0, SHOW).map((f) => ({ projectId: f.projectId, contract: f.contract, closeDateCt: f.closeDateCt, daysLeft: f.daysLeft, status: f.status }));
  const results = s.results.slice(0, SHOW).map((r) => ({ projectId: r.projectId, contract: r.contract, submittedAtCt: r.submittedAtCt, externalRef: r.externalRef }));
  const nextThing = filings[0] ? `File "${filings[0].contract}": ${timeLeftText(filings[0].daysLeft).toLowerCase()}.`
    : needs[0] ? `Answer the oldest need on "${needs[0].contract}": ${needs[0].ask}`
      : packages[0] ? `Facts review of the "${packages[0].contract}" package.`
        : results[0] ? `Record the result for "${results[0].contract}".` : null;
  return {
    kind: 'sharath', generatedAt: new Date(now).toISOString(), generatedAtCt: ctTime(now),
    counts: { needs: s.needs.length, packages: s.packages.length, filings: s.filings.length, results: s.results.length },
    nextThing, needs, packages, filings, results, problems: s.problems.slice(0, 5),
  };
}

// ---------------------------------------------------------------- ali

export interface AliContractIn { line: GovContractLine; deciding: boolean | null; aliNeeds: number | null }
export interface AliDecision { kind: 'bid_or_not' | 'gold_gate' | 'approval'; projectId: string; contract: string; detail: string; daysLeft: number | null }
export interface AliBid { id: string; title: string; agency: string | null; daysLeft: number | null; timeLeft: string; band: GovBand; label: string; reasons: string[] }
export interface AliBrief {
  kind: 'ali'; generatedAt: string; generatedAtCt: string;
  counts: { decisions: number; bids: number; contracts: number; stuck: number }; nextThing: string | null;
  decisions: AliDecision[]; bids: AliBid[];
  pipeline: Array<{ stage: string; label: string; count: number }>;
  stuck: Array<{ projectId: string; contract: string; stageLabel: string; daysStuck: number; lastMoveCt: string }>;
}

const PIPELINE_ORDER = ['qualifying', 'ready_to_assign', 'in_build'];

/** Pure. Ali's page. `packages`: the gold-gate list (govSharathSection.packagesAtReview); `bids`: today's vetted bids. */
export function buildAliBrief(input: { contracts: AliContractIn[]; packages: SectionPackage[]; bids: QueueVettedItem[] }, now: number): AliBrief {
  const live = input.contracts.filter((c) => c.line.stage !== 'passed' && c.line.deliveryProjectId);
  const decisions: AliDecision[] = [];
  for (const { line, deciding, aliNeeds } of live) {
    const base = { projectId: line.deliveryProjectId!, contract: line.title, daysLeft: line.daysLeft };
    if (deciding === true || line.stage === 'qualifying') decisions.push({ ...base, kind: 'bid_or_not', detail: 'Bid or not: nobody has pressed "We\'re bidding" yet.' });
    if (aliNeeds && aliNeeds > 0) decisions.push({ ...base, kind: 'approval', detail: `${plural(aliNeeds, 'approval or pricing answer')} waiting (client email drafts included).` });
  }
  for (const p of input.packages) {
    decisions.push({ kind: 'gold_gate', projectId: p.projectId, contract: p.contract, daysLeft: p.daysLeft,
      detail: `Package ready (${plural(p.documents, 'document')} pass): Sharath's facts review, then your gold gate.` });
  }
  decisions.sort((a, b) => (a.daysLeft ?? 1e9) - (b.daysLeft ?? 1e9) || a.contract.localeCompare(b.contract) || a.kind.localeCompare(b.kind));
  const bids = sortByBand(input.bids.map((b) => {
    const band = bandFor({ status: 'completed', verdict: 'pursue', reason: b.reason, quote: b.quote, coveragePct: b.coveragePct, errorClass: null, hasZip: true });
    return { id: b.id, title: b.title, agency: b.agency, daysLeft: b.daysLeft, timeLeft: timeLeftText(b.daysLeft), band: band.band, label: band.label, reasons: band.reasons };
  }));
  const pipeline = PIPELINE_ORDER.map((stage) => ({ stage, label: STAGE_LABEL[stage], count: live.filter((c) => c.line.stage === stage).length }));
  const stuck = live.flatMap(({ line }) => {
    const at = line.updatedAt ? Date.parse(line.updatedAt) : NaN;
    if (!Number.isFinite(at) || now - at <= STUCK_DAYS * DAY) return [];
    return [{ projectId: line.deliveryProjectId!, contract: line.title, stageLabel: STAGE_LABEL[line.stage] ?? line.stage,
      daysStuck: Math.floor((now - at) / DAY), lastMoveCt: ctTime(at) }];
  }).sort((a, b) => b.daysStuck - a.daysStuck || a.contract.localeCompare(b.contract));
  const nextThing = decisions[0] ? `${decisions[0].contract}: ${decisions[0].detail}`
    : bids[0] ? `Read today's recommended bid "${bids[0].title}".` : stuck[0] ? `Unstick "${stuck[0].contract}" (${stuck[0].daysStuck} days without a move).` : null;
  return {
    kind: 'ali', generatedAt: new Date(now).toISOString(), generatedAtCt: ctTime(now),
    counts: { decisions: decisions.length, bids: bids.length, contracts: live.length, stuck: stuck.length }, nextThing,
    decisions: decisions.slice(0, SHOW), bids: bids.slice(0, SHOW), pipeline, stuck: stuck.slice(0, SHOW),
  };
}

// ---------------------------------------------------------------- contract

/** The contract Brief's own fields (boardGovBrief.GovBrief without the team-only bid decision), for the extension's contract page. */
export type ContractBriefCore = Omit<GovBrief, 'decision' | 'deciding' | 'rubric'>;
export interface ContractBrief {
  kind: 'contract'; generatedAt: string; generatedAtCt: string; projectId: string; title: string; agency: string | null;
  where: string; stage: string; waitsOn: WhoseTurn; nextStep: string; daysLeft: number | null; timeLeft: string; priority: boolean;
  openNeeds: number | null; readiness: BriefReadiness | null; tabs: Array<{ label: string; state: string }>; brief: ContractBriefCore;
}

/** Pure. The contract Brief: where, who it waits on, the next step, time left. The page's waitingOn becomes the turn's label. */
export function buildContractBrief(b: GovBrief, turn: TurnInput, now: number): ContractBrief {
  const w = whoseTurnFrom(turn);
  const { decision: _d, deciding: _g, rubric: _r, ...core } = b;
  return {
    kind: 'contract', generatedAt: new Date(now).toISOString(), generatedAtCt: ctTime(now), projectId: b.projectId, title: b.title, agency: b.agency,
    where: b.stageLabel, stage: b.stage, waitsOn: w.turn, nextStep: w.next, daysLeft: b.daysLeft, timeLeft: timeLeftText(b.daysLeft), priority: b.priority,
    openNeeds: b.needs ? b.needs.length : null, readiness: b.readiness, tabs: (turn.tabs ?? []).map((t) => ({ label: t.label, state: t.state })),
    brief: { ...core, waitingOn: w.turn.label, nextSteps: [w.next, ...core.nextSteps.filter((s) => s !== w.next)].slice(0, 8) },
  };
}

export type GovBriefModel = InternBrief | SharathBrief | AliBrief | ContractBrief;
