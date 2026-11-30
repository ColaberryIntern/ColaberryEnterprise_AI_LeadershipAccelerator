import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  DeclarationTable,
  IngestionHealth,
  IngestionRun,
  MapEntry,
  ProposalTable,
  RunCounts,
  RunHistory,
  TrustHeadline,
  UnmatchedContainer,
  fmtWhen,
} from '../EvidenceIngestionView';

/**
 * R5: what the ingestion panel says, with attention to what it says when the news is bad.
 *
 * The panel exists because an empty timeline read identically whether nothing had happened or
 * the linker was broken. So the test that matters most is not that a healthy state renders
 * nicely - it is that an unhealthy one renders LOUDLY, and that the two are not the same words
 * with a different color.
 */
const run = (over: Partial<IngestionRun> = {}): IngestionRun => ({
  id: 'r1',
  trigger: 'cron',
  status: 'success',
  considered: 8368,
  matched: 256,
  createdLinks: 256,
  alreadyLinked: 0,
  blockedByUnlink: 0,
  rejected: 0,
  skipped: { trashed: 2, undeclared_container: 8110, unusable_row: 0 },
  unmatchedContainers: [],
  errorClass: null,
  errorSummary: null,
  startedAt: '2026-11-29T18:00:00Z',
  completedAt: '2026-11-29T18:00:09Z',
  ...over,
});

const health = (over: Partial<IngestionHealth> = {}): IngestionHealth => ({
  state: 'ready', latest: run(), zeroIsTrustworthy: true, note: null, ...over,
});

const entry = (over: Partial<MapEntry> = {}): MapEntry => ({
  kind: 'todolist',
  id: '10378253083',
  label: 'Frontier Lab Partnership - Anthropic & OpenAI',
  initiativeType: 'hypothesis',
  initiativeKey: 'hypothesis_partner_delivered',
  relation: 'discussed',
  confidence: 0.9,
  evidence: 'the list names frontier labs',
  source: 'seed',
  ...over,
});

const container = (over: Partial<UnmatchedContainer> = {}): UnmatchedContainer => ({
  kind: 'todolist', id: '10015474303', label: 'Outreach Engine', todoCount: 77,
  latestAt: '2026-11-20T15:00:00Z', ...over,
});

describe('the trust headline', () => {
  it('states plainly that an empty timeline IS a measured zero when the linker is healthy', () => {
    const html = renderToStaticMarkup(<TrustHeadline health={health()} />);
    expect(html).toContain('is a measured zero');
    expect(html).not.toContain('cannot be read as a measured zero');
  });

  /** The assertion the panel exists for. */
  it('states the opposite, in the warning color, when the linker has never completed', () => {
    const html = renderToStaticMarkup(<TrustHeadline health={health({
      latest: null,
      zeroIsTrustworthy: false,
      note: 'Evidence ingestion for basecamp_todo has never run.',
    })} />);
    expect(html).toContain('cannot be read as a measured zero');
    expect(html).toContain('has never run');
    // Red, not the healthy green. Color is not the only signal here, but it must not lie.
    expect(html).toContain('#C20E1E');
  });

  it('does not print a last-run line when there is no last run', () => {
    const html = renderToStaticMarkup(<TrustHeadline health={health({
      latest: null, zeroIsTrustworthy: false, note: 'never run',
    })} />);
    expect(html).not.toContain('Last run');
  });

  it('reports coverage as a fraction of what was considered, never as a score', () => {
    const html = renderToStaticMarkup(<TrustHeadline health={health()} />);
    expect(html).toContain('256');
    expect(html).toContain('8,368');
    // 3% would read as "3% complete", which frames the 8,110 undeclared todos as a backlog
    // rather than as rows that correctly are not evidence about any revenue initiative.
    expect(html).not.toContain('3%');
  });
});

describe('what the last run did', () => {
  it('shows the four counts with what each one means', () => {
    const html = renderToStaticMarkup(<RunCounts run={run({
      createdLinks: 10, alreadyLinked: 246, blockedByUnlink: 2, rejected: 1,
    })} />);
    expect(html).toContain('246');
    expect(html).toContain('idempotency working');
  });

  /**
   * A human's unlink being refused is R3 rule 2 working. Drawing it as an error would teach
   * whoever reads this panel that Ali's corrections are breakage.
   */
  it('describes a blocked unlink as correct rather than as an error', () => {
    const html = renderToStaticMarkup(<RunCounts run={run({ blockedByUnlink: 3 })} />);
    expect(html).toContain('Not an error');
  });
});

describe('declarations', () => {
  it('distinguishes a seeded declaration from one a person made', () => {
    const html = renderToStaticMarkup(<DeclarationTable map={[
      entry(),
      entry({ kind: 'project', id: '47477101', label: 'Anthropic Partner Network',
        source: 'assigned', assignedBy: 'ali@colaberry.com' }),
    ]} />);
    expect(html).toContain('seeded in code');
    expect(html).toContain('ali@colaberry.com');
  });

  it('prints the confidence as a percent beside the initiative', () => {
    const html = renderToStaticMarkup(<DeclarationTable map={[entry({ confidence: 0.75 })]} />);
    expect(html).toContain('75%');
  });

  it('says an empty map is an empty map, not a failure', () => {
    const html = renderToStaticMarkup(<DeclarationTable map={[]} />);
    expect(html).toContain('not a failure state');
  });
});

describe('proposals', () => {
  it('lists an undeclared container with its size and newest activity', () => {
    const html = renderToStaticMarkup(<ProposalTable proposals={[container()]} />);
    expect(html).toContain('Outreach Engine');
    expect(html).toContain('77');
  });

  it('offers no Declare button when the panel is read only', () => {
    const html = renderToStaticMarkup(<ProposalTable proposals={[container()]} />);
    expect(html).not.toContain('Declare');
  });

  it('distinguishes "all declared" from "no run has recorded anything"', () => {
    const html = renderToStaticMarkup(<ProposalTable proposals={[]} />);
    expect(html).toContain('no run has recorded');
  });
});

describe('run history', () => {
  it('shows each run\'s status word, not only a color', () => {
    const html = renderToStaticMarkup(<RunHistory runs={[
      run({ id: 'a', status: 'success' }),
      run({ id: 'b', status: 'failed', errorClass: 'UpstreamUnavailable' }),
      run({ id: 'c', status: 'partial' }),
    ]} />);
    expect(html).toContain('Succeeded');
    expect(html).toContain('Failed');
    expect(html).toContain('Partial');
    expect(html).toContain('UpstreamUnavailable');
  });

  it('says no run has been recorded rather than drawing an empty strip', () => {
    expect(renderToStaticMarkup(<RunHistory runs={[]} />)).toContain('No run has been recorded');
  });
});

describe('times are Central, because every date Ali reads is Central', () => {
  it('renders a UTC timestamp in Central time', () => {
    // 18:00 UTC on 29 November is 12:00 PM CST.
    expect(fmtWhen('2026-11-29T18:00:00Z')).toContain('12:00');
    expect(fmtWhen('2026-11-29T18:00:00Z')).toContain('Nov 29');
  });

  it('says a missing time is missing rather than printing an epoch or Invalid Date', () => {
    expect(fmtWhen(null)).toBe('not recorded');
    expect(fmtWhen('whenever')).toBe('not recorded');
  });
});
