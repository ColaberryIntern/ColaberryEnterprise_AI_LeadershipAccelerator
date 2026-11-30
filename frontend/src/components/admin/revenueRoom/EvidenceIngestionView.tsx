import React from 'react';
import { fmtCount } from '../revenueFlow/fmtCount';

/**
 * R5: whether the evidence spine is actually being fed, and how far the coverage reaches.
 *
 * WHAT THIS PANEL IS FOR
 *
 * Every other surface in the Revenue Room reports on the business. This one reports on the
 * instrument, and it exists because of one specific way the Room could mislead: an initiative
 * with no linked evidence rendered a confident "measured zero" whether nothing had happened or
 * the linker had been failing for a week. Those are opposite situations and they looked
 * identical. So the first thing this panel answers is not a count, it is whether the counts
 * elsewhere on the page can be believed.
 *
 * WHY COVERAGE IS SHOWN AS A FRACTION AND NEVER AS A SCORE
 *
 * 256 of 8,368 todos are linked. Drawn as a progress bar toward 100 percent that reads as 3
 * percent complete, which is the wrong frame: most Basecamp todos are not evidence about any
 * revenue initiative and never should be. The honest framing is how many containers have been
 * DECLARED, and which undeclared ones are large enough to be worth a decision. So the number
 * on the face of this panel is the declaration count, and the undeclared list is a work queue
 * rather than a shortfall.
 *
 * PURE ON PURPOSE
 *
 * No fetching, no effects. The suite renders components to static markup, where effects never
 * run, so a component that fetched its own data would be untestable precisely where it matters:
 * what it says when the news is bad.
 */

export type ContainerKind = 'todolist' | 'project';
export type IngestionStatus = 'running' | 'success' | 'partial' | 'failed';

export interface IngestionRun {
  id: string;
  trigger: 'cron' | 'manual';
  status: IngestionStatus;
  considered: number;
  matched: number;
  createdLinks: number;
  alreadyLinked: number;
  blockedByUnlink: number;
  rejected: number;
  skipped: Record<string, number>;
  unmatchedContainers: UnmatchedContainer[];
  errorClass: string | null;
  errorSummary: string | null;
  startedAt: string;
  completedAt: string | null;
}

export interface IngestionHealth {
  state: 'ready' | 'absent';
  latest: IngestionRun | null;
  zeroIsTrustworthy: boolean;
  note: string | null;
}

export interface UnmatchedContainer {
  kind: ContainerKind;
  id: string;
  label: string;
  todoCount: number;
  latestAt: string | null;
}

export interface MapEntry {
  kind: ContainerKind;
  id: string;
  label: string;
  initiativeType: string;
  initiativeKey: string;
  relation: string;
  confidence: number;
  evidence: string;
  source: 'seed' | 'assigned';
  assignedBy?: string | null;
}

export interface IngestionData {
  sourceSystem: string;
  health: IngestionHealth;
  runs: IngestionRun[];
  map: MapEntry[];
  proposals: UnmatchedContainer[];
}

/** Central time, because every date Ali reads is Central. Date only: these are days, not moments. */
export function fmtWhen(iso: string | null): string {
  if (!iso) return 'not recorded';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'not recorded';
  return d.toLocaleString('en-US', {
    timeZone: 'America/Chicago',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

const STATUS_TONE: Record<IngestionStatus, { bg: string; fg: string; word: string }> = {
  success: { bg: 'rgba(119,187,74,0.15)', fg: '#3f7320', word: 'Succeeded' },
  partial: { bg: 'rgba(237,137,54,0.18)', fg: '#9c4221', word: 'Partial' },
  failed: { bg: 'rgba(251,40,50,0.14)', fg: '#C20E1E', word: 'Failed' },
  running: { bg: 'rgba(66,153,225,0.15)', fg: '#2b6cb0', word: 'Running' },
};

export function StatusChip({ status }: { status: IngestionStatus }) {
  const t = STATUS_TONE[status];
  return (
    <span
      className="badge"
      style={{ background: t.bg, color: t.fg, fontWeight: 700 }}
      data-testid={`ingestion-status-${status}`}
    >
      {t.word}
    </span>
  );
}

/**
 * The headline: can the zeros on this page be believed?
 *
 * Deliberately the loudest thing in the panel when the answer is no. A caveat rendered as a
 * quiet footnote under a confident number is read as the number.
 */
export function TrustHeadline({ health }: { health: IngestionHealth }) {
  const ok = health.zeroIsTrustworthy;
  return (
    <div
      className="p-3 mb-3"
      style={{
        borderRadius: 6,
        borderLeft: `4px solid ${ok ? '#77BB4A' : '#C20E1E'}`,
        background: ok ? 'rgba(119,187,74,0.08)' : 'rgba(251,40,50,0.07)',
      }}
      data-testid="ingestion-trust"
    >
      <div style={{ fontWeight: 700, color: ok ? '#3f7320' : '#C20E1E' }}>
        {ok
          ? 'An empty timeline on this page is a measured zero.'
          : 'An empty timeline on this page cannot be read as a measured zero.'}
      </div>
      {health.note && (
        <div className="small mt-1" style={{ color: 'var(--text-muted)' }}>{health.note}</div>
      )}
      {ok && health.latest && (
        <div className="small mt-1" style={{ color: 'var(--text-muted)' }}>
          {`Last run ${fmtWhen(health.latest.startedAt)} Central, by `}
          {health.latest.trigger === 'cron' ? 'the schedule' : 'hand'}
          {`. ${fmtCount(health.latest.matched)} of ${fmtCount(health.latest.considered)} `}
          {'mirrored todos resolved to an initiative.'}
        </div>
      )}
    </div>
  );
}

/** What one run did, as four numbers that add up to what it attempted. */
export function RunCounts({ run }: { run: IngestionRun }) {
  const cells: Array<[string, number, string]> = [
    ['New links', run.createdLinks, 'Rows the run created.'],
    ['Already linked', run.alreadyLinked, 'Found and left alone. This is idempotency working.'],
    ['Refused: unlinked', run.blockedByUnlink,
      'A human unlinked these, so the job was correctly refused. Not an error.'],
    ['Rejected', run.rejected, 'The spine would not accept these. Read the reason below.'],
  ];
  return (
    <div className="d-flex flex-wrap gap-3" data-testid="ingestion-run-counts">
      {cells.map(([label, n, why]) => (
        <div key={label} style={{ minWidth: 130 }}>
          <div style={{ fontSize: '1.3rem', fontWeight: 700 }}>{fmtCount(n)}</div>
          <div className="small" style={{ fontWeight: 600 }}>{label}</div>
          <div className="small" style={{ color: 'var(--text-muted)' }}>{why}</div>
        </div>
      ))}
    </div>
  );
}

/**
 * The declarations in force.
 *
 * `seed` and `assigned` are labeled differently and that is not cosmetic: a seeded entry is
 * this repo's reading of a Basecamp project name, and an assigned one is a decision a named
 * person made. A reader deciding whether to trust a link needs to know which.
 */
export function DeclarationTable({ map }: { map: MapEntry[] }) {
  if (map.length === 0) {
    return (
      <p className="small" style={{ color: 'var(--text-muted)' }}>
        No container is declared, so nothing will be linked. This is not a failure state, it is
        an empty map.
      </p>
    );
  }
  return (
    <div className="table-responsive">
      <table className="table table-sm table-hover mb-0">
        <thead className="table-light">
          <tr>
            <th>Basecamp container</th>
            <th>Initiative</th>
            <th>As</th>
            <th>Confidence</th>
            <th>Declared by</th>
          </tr>
        </thead>
        <tbody>
          {map.map((e) => (
            <tr key={`${e.kind}:${e.id}`} data-testid={`declaration-${e.kind}-${e.id}`}>
              <td>
                <div style={{ fontWeight: 600 }}>{e.label}</div>
                <div className="small" style={{ color: 'var(--text-muted)' }}>
                  {`${e.kind} ${e.id}`}
                </div>
              </td>
              <td>{e.initiativeKey}</td>
              <td>{e.relation}</td>
              <td>{`${Math.round(e.confidence * 100)}%`}</td>
              <td>
                {e.source === 'assigned' ? (
                  <span>{e.assignedBy || 'a person'}</span>
                ) : (
                  <span style={{ color: 'var(--text-muted)' }}>
                    seeded in code
                  </span>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/**
 * The undeclared containers, biggest first.
 *
 * This list is what makes a three-entry seed honest rather than a shortfall: the gap in
 * coverage is named and sized, so it is a queue someone can work down instead of an absence
 * they have to notice.
 */
export function ProposalTable({ proposals, onAssign }: {
  proposals: UnmatchedContainer[];
  onAssign?: (c: UnmatchedContainer) => void;
}) {
  if (proposals.length === 0) {
    return (
      <p className="small" style={{ color: 'var(--text-muted)' }}>
        Nothing to propose. Either every container holding todos is declared, or no run has
        recorded what it saw yet.
      </p>
    );
  }
  return (
    <div className="table-responsive">
      <table className="table table-sm table-hover mb-0">
        <thead className="table-light">
          <tr>
            <th>Undeclared container</th>
            <th>Todos</th>
            <th>Newest</th>
            {onAssign && <th aria-label="Action" />}
          </tr>
        </thead>
        <tbody>
          {proposals.map((c) => (
            <tr key={`${c.kind}:${c.id}`} data-testid={`proposal-${c.kind}-${c.id}`}>
              <td>
                <div style={{ fontWeight: 600 }}>{c.label}</div>
                <div className="small" style={{ color: 'var(--text-muted)' }}>
                  {`${c.kind} ${c.id}`}
                </div>
              </td>
              <td>{fmtCount(c.todoCount)}</td>
              <td className="small" style={{ color: 'var(--text-muted)' }}>
                {fmtWhen(c.latestAt)}
              </td>
              {onAssign && (
                <td>
                  <button
                    type="button"
                    className="btn btn-outline-primary btn-sm"
                    onClick={() => onAssign(c)}
                  >
                    Declare
                  </button>
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** The run history strip. Short on purpose: the shape of the last ten is the signal. */
export function RunHistory({ runs }: { runs: IngestionRun[] }) {
  if (runs.length === 0) {
    return (
      <p className="small" style={{ color: 'var(--text-muted)' }}>
        No run has been recorded.
      </p>
    );
  }
  return (
    <ul className="list-unstyled mb-0 small" data-testid="ingestion-history">
      {runs.map((r) => (
        <li key={r.id} className="d-flex flex-wrap gap-2 align-items-center mb-1">
          <StatusChip status={r.status} />
          <span>{fmtWhen(r.startedAt)}</span>
          <span style={{ color: 'var(--text-muted)' }}>
            {`${r.trigger} / +${fmtCount(r.createdLinks)} new, ${fmtCount(r.alreadyLinked)} already there`}
          </span>
          {r.errorClass && <span style={{ color: '#C20E1E' }}>{r.errorClass}</span>}
        </li>
      ))}
    </ul>
  );
}
