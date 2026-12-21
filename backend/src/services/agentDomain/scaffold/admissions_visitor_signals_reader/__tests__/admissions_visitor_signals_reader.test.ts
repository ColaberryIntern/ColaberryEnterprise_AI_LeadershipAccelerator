/**
 * admissions_visitor_signals_reader (CC-20261202-r1ws). The approved bar, in the request's own
 * words: anonymised signals only, never a write, and "if an answer includes a page title not in
 * the visitor's events, the tool stops until it is fixed".
 *
 * The guard test is the one that matters. `pagesFrom` derives titles from the events, so a
 * fabricated title cannot normally occur; `untraceableTitles` is checked directly against a
 * hand-made page list so the guard is proven to fire rather than assumed to.
 */
const mockRead = jest.fn();
jest.mock('../../../admissionsSignalsReader', () => ({
  readAdmissionsVisitorByAnonId: (...a: unknown[]) => mockRead(...a),
}));
const mockRecorded: Array<{ agentName: string; toolName: string; surface: string }> = [];
jest.mock('../../../../agents/tools/toolInvocationRecorder', () => ({
  withToolRecording: (ctx: { agentName: string; toolName: string; surface: string }, run: () => Promise<unknown>) => {
    mockRecorded.push(ctx);
    return run();
  },
}));

import * as fs from 'fs';
import * as path from 'path';
import {
  AGENT_NAME,
  admissionsVisitorSignalsReader,
  pagesFrom,
  resolveAnonId,
  resolveEvents,
  summarizeVisitor,
  untraceableTitles,
  type AdmissionsVisitorSignalsResult,
  type VisitorPage,
} from '../admissions_visitor_signals_reader.handler';
import {
  admissionsVisitorSignalsReaderSchema,
  MAX_EVENTS,
  TOOL_NAME,
} from '../admissions_visitor_signals_reader.schema';
import { DOMAIN_AGENT_TOOLS, domainAgentToolNames } from '../../../domainAgentTools';
import { TOOL_CAPABILITIES } from '../../../../reese/agentToolCapabilities';

const NOW = new Date('2026-12-04T18:00:00.000Z');
const ANON = 'a1b2c3d4e5f60718';
const at = (min: number): string => new Date(NOW.getTime() - min * 60000).toISOString();

type Event = { event_type: string; page_path: string; page_title: string | null; timestamp: string | null };
const ev = (min: number, page_path: string, page_title: string | null = 'Title', event_type = 'page_view'): Event =>
  ({ event_type, page_path, page_title, timestamp: at(min) });

const visitor = (over: Partial<{
  anon_id: string; interests: string[]; visitor_type: string; page_events: Event[]; page_event_count: number;
}> = {}) => ({
  anon_id: ANON,
  interests: ['data_analytics'],
  visitor_type: 'prospect',
  page_events: [ev(5, '/courses'), ev(30, '/pricing')],
  page_event_count: 2,
  ...over,
});

const ok = (r: ReturnType<typeof summarizeVisitor>): AdmissionsVisitorSignalsResult => {
  expect(r).toHaveProperty('status', 'ok');
  return r as AdmissionsVisitorSignalsResult;
};

beforeEach(() => { mockRead.mockReset(); mockRecorded.length = 0; });

describe('resolveAnonId (pure)', () => {
  it('accepts an id of the shape the signals reader mints, case-insensitively', () => {
    expect(resolveAnonId(ANON)).toEqual({ anonId: ANON });
    expect(resolveAnonId(`  ${ANON.toUpperCase()}  `)).toEqual({ anonId: ANON });
  });

  it('refuses anything that is not one of ours, naming what was expected', () => {
    for (const bad of ['', '   ', undefined, null, 42, {}, 'not-hex-at-all!!', ANON.slice(0, 15), `${ANON}0`]) {
      const r = resolveAnonId(bad);
      expect(r).toHaveProperty('refusal');
    }
    // The three things somebody would most plausibly paste in by mistake.
    expect(resolveAnonId('kalkidankin@gmail.com')).toHaveProperty('refusal');
    expect(resolveAnonId('caa93019-39d3-4a4a-ab63-4ecdfa17eec4')).toHaveProperty('refusal');
    expect(resolveAnonId('12345')).toHaveProperty('refusal');
  });
});

describe('resolveEvents (pure)', () => {
  it('defaults, clamps at both ends, and says so when it changed the ask', () => {
    expect(resolveEvents(undefined)).toEqual({ events: MAX_EVENTS, note: null });
    expect(resolveEvents(5)).toEqual({ events: 5, note: null });
    expect(resolveEvents(MAX_EVENTS)).toEqual({ events: MAX_EVENTS, note: null });
    expect(resolveEvents(MAX_EVENTS + 1).events).toBe(MAX_EVENTS);
    expect(resolveEvents(MAX_EVENTS + 1).note).toMatch(/capped/);
    expect(resolveEvents(0)).toEqual({ events: 1, note: expect.stringContaining('at least 1') });
    expect(resolveEvents(-7).events).toBe(1);
    expect(resolveEvents('8')).toEqual({ events: 8, note: null });
    expect(resolveEvents('many').note).toMatch(/whole number/);
    expect(resolveEvents(2.5).note).toMatch(/whole number/);
  });
});

describe('pagesFrom (pure)', () => {
  it('groups by path, counts views, and keeps first and last seen', () => {
    const pages = pagesFrom([ev(5, '/courses'), ev(30, '/courses'), ev(60, '/pricing')]);
    expect(pages.map((p) => p.page_path)).toEqual(['/courses', '/pricing']);
    const courses = pages[0];
    expect(courses.views).toBe(2);
    expect(courses.first_seen).toBe(at(30));
    expect(courses.last_seen).toBe(at(5));
  });

  it('keeps the most recent NON-null title, so an untitled hit does not erase a real one', () => {
    const pages = pagesFrom([ev(5, '/courses', null), ev(30, '/courses', 'Courses')]);
    expect(pages[0].page_title).toBe('Courses');
  });

  it('prefers a newer title over an older one for the same path', () => {
    const pages = pagesFrom([ev(5, '/courses', 'Courses v2'), ev(30, '/courses', 'Courses v1')]);
    expect(pages[0].page_title).toBe('Courses v2');
  });

  it('survives null timestamps and an empty list', () => {
    expect(pagesFrom([])).toEqual([]);
    const pages = pagesFrom([{ event_type: 'page_view', page_path: '/x', page_title: null, timestamp: null }]);
    expect(pages).toEqual([{ page_path: '/x', page_title: null, views: 1, first_seen: null, last_seen: null }]);
  });
});

describe('untraceableTitles (the approved guard)', () => {
  it('is empty for an answer built from the events', () => {
    const events = [ev(5, '/courses', 'Courses')];
    expect(untraceableTitles(pagesFrom(events), events)).toEqual([]);
  });

  it('CATCHES a title that is not in the events, which is the whole point', () => {
    const events = [ev(5, '/courses', 'Courses')];
    const fabricated: VisitorPage[] = [
      { page_path: '/courses', page_title: 'Data Engineering Bootcamp', views: 1, first_seen: at(5), last_seen: at(5) },
    ];
    expect(untraceableTitles(fabricated, events)).toEqual(['/courses => Data Engineering Bootcamp']);
  });

  it('is keyed on path AND title, so a real title on the wrong page is still caught', () => {
    const events = [ev(5, '/courses', 'Courses'), ev(9, '/pricing', 'Pricing')];
    const swapped: VisitorPage[] = [
      { page_path: '/courses', page_title: 'Pricing', views: 1, first_seen: at(5), last_seen: at(5) },
    ];
    expect(untraceableTitles(swapped, events)).toEqual(['/courses => Pricing']);
  });

  it('does not flag a null title, because no title was reported', () => {
    const events = [ev(5, '/courses', null)];
    expect(untraceableTitles(pagesFrom(events), events)).toEqual([]);
  });
});

describe('summarizeVisitor (pure)', () => {
  it('happy path: the tags, the events and the pages behind them', () => {
    const r = ok(summarizeVisitor(visitor(), NOW));
    expect(r.visitor).toEqual({
      anon_id: ANON, visitor_type: 'prospect', interests: ['data_analytics'],
      page_event_count: 2, events_returned: 2,
    });
    expect(r.pages.map((p) => p.page_path)).toEqual(['/courses', '/pricing']);
    expect(r.events).toHaveLength(2);
    expect(r.checked_at).toBe(NOW.toISOString());
    expect(r.judgment).toMatch(/person's call/);
  });

  it('a visitor with no events is a real answer, not an error', () => {
    const r = ok(summarizeVisitor(visitor({ page_events: [], page_event_count: 0 }), NOW));
    expect(r.events).toEqual([]);
    expect(r.pages).toEqual([]);
    expect(r.note).toMatch(/no page events/);
  });

  it('says when it is showing a slice of a larger history', () => {
    const r = ok(summarizeVisitor(visitor({ page_event_count: 68996 }), NOW));
    expect(r.note).toMatch(/2 most recent of 68996/);
  });

  it('says when no interest tags have been saved', () => {
    expect(ok(summarizeVisitor(visitor({ interests: [] }), NOW)).note).toMatch(/No interest tags/);
  });

  it('carries the clamp note through to the answer', () => {
    expect(ok(summarizeVisitor(visitor(), NOW, 'events is capped at 20; used 20.')).note).toMatch(/capped at 20/);
  });

  it('never trips its own guard on a real visitor, however messy the events', () => {
    // Stated honestly: the refusal branch inside summarizeVisitor is NOT reachable through
    // pagesFrom, because pagesFrom only ever copies a title off an event it was given. That is
    // the design, not a gap in the test, and the branch is covered by the untraceableTitles
    // suite above, which drives the guard directly. What is worth asserting here is the claim
    // that makes the branch unreachable: messy input still produces a traceable answer.
    const messy = visitor({
      page_events: [
        ev(5, '/courses', null), ev(9, '/courses', 'Courses v2'), ev(40, '/courses', 'Courses v1'),
        { event_type: 'click', page_path: '/pricing', page_title: 'Pricing', timestamp: null },
      ],
      page_event_count: 4,
    });
    const r = ok(summarizeVisitor(messy, NOW));
    expect(untraceableTitles(r.pages, messy.page_events)).toEqual([]);
  });

  it('returns nothing that identifies the person', () => {
    const json = JSON.stringify(summarizeVisitor(visitor(), NOW));
    for (const banned of ['ip_address', 'user_agent', 'fingerprint', 'lead_id', 'email', 'page_url', 'event_data',
      'questions_asked', 'conversation_summaries', 'personality_notes', 'visitor_id']) {
      expect(json).not.toContain(banned);
    }
  });
});

describe('admissionsVisitorSignalsReader (the tool)', () => {
  it('reads the visitor and records the call against the admissions agent', async () => {
    mockRead.mockResolvedValue(visitor());
    const out = JSON.parse(await admissionsVisitorSignalsReader({ anon_id: ANON }, () => NOW));
    expect(out.status).toBe('ok');
    expect(mockRead).toHaveBeenCalledWith(ANON, MAX_EVENTS);
    expect(mockRecorded).toEqual([{ agentName: AGENT_NAME, toolName: TOOL_NAME, surface: 'agent_domain_tool' }]);
  });

  it('passes the asked event count through, clamped', async () => {
    mockRead.mockResolvedValue(visitor());
    await admissionsVisitorSignalsReader({ anon_id: ANON, events: 5 }, () => NOW);
    expect(mockRead).toHaveBeenCalledWith(ANON, 5);
    await admissionsVisitorSignalsReader({ anon_id: ANON, events: 999 }, () => NOW);
    expect(mockRead).toHaveBeenLastCalledWith(ANON, MAX_EVENTS);
  });

  it('refuses a bad anon_id WITHOUT touching the database', async () => {
    const out = JSON.parse(await admissionsVisitorSignalsReader({ anon_id: 'nope' }, () => NOW));
    expect(out).toEqual({ error: 'bad_request', message: expect.stringContaining('hex characters') });
    expect(mockRead).not.toHaveBeenCalled();
  });

  it('an unknown visitor is not_found, which is different from an empty answer', async () => {
    mockRead.mockResolvedValue(null);
    const out = JSON.parse(await admissionsVisitorSignalsReader({ anon_id: ANON }, () => NOW));
    expect(out.status).toBe('not_found');
    expect(out).not.toHaveProperty('visitor');
  });

  it('a database failure is reported, logged with its class, and never thrown', async () => {
    mockRead.mockRejectedValue(new TypeError('connection terminated'));
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    const out = JSON.parse(await admissionsVisitorSignalsReader({ anon_id: ANON }, () => NOW));
    expect(out).toEqual({ error: 'Tool execution failed', message: expect.stringContaining('could not be read') });
    const logged = String(warn.mock.calls[0][0]);
    expect(logged).toContain('"error_class":"TypeError"');
    // The anon id is the one identifier this surface mints. It must not be logged.
    expect(logged).not.toContain(ANON);
    warn.mockRestore();
  });

  it('idempotent: the same visitor gives the same answer twice, and nothing is written', async () => {
    mockRead.mockResolvedValue(visitor());
    const a = await admissionsVisitorSignalsReader({ anon_id: ANON }, () => NOW);
    const b = await admissionsVisitorSignalsReader({ anon_id: ANON }, () => NOW);
    expect(a).toBe(b);
    const src = fs.readFileSync(path.join(__dirname, '..', 'admissions_visitor_signals_reader.handler.ts'), 'utf8');
    expect(src).not.toMatch(/\.(create|update|destroy|upsert|bulkCreate|save)\(/);
  });
});

describe('registration', () => {
  it('is on AdmissionsDomainAgent\'s compiled tool list, and only there', () => {
    expect(domainAgentToolNames('AdmissionsDomainAgent')).toEqual([TOOL_NAME]);
    expect(domainAgentToolNames('SalesDomainAgent')).toEqual([]);
    expect(domainAgentToolNames('constructor')).toEqual([]);
    expect(DOMAIN_AGENT_TOOLS.AdmissionsDomainAgent).toContain(admissionsVisitorSignalsReaderSchema);
  });

  it('did not disturb the platform agent\'s list', () => {
    // + read_timer_registry_entry (CC-20261210-b9e0), the platform agent's second tool.
    expect(domainAgentToolNames('PlatformDomainAgent')).toEqual(['read_curriculum_health_snapshots', 'read_timer_registry_entry', 'read_timer_run_history', 'read_run_failure']);
  });

  it('is documented, and declares that it produces nothing', () => {
    expect(TOOL_CAPABILITIES[TOOL_NAME]).toEqual(expect.objectContaining({ produces: [] }));
  });

  it('the schema module has no runtime imports, so registries stay light', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'admissions_visitor_signals_reader.schema.ts'), 'utf8');
    expect(src.match(/^import (?!type ).*$/gm) ?? []).toEqual([]);
  });

  it('is a FUNCTION tool, which is the only kind the executors can run', () => {
    // Narrowed rather than cast past. `ChatCompletionTool` is a union in openai v6, and
    // `domainAgentTools.nameOf` already treats it as one (`t.type === 'function' ? ... : null`),
    // so a tool of the other kind would be registered under a null name and silently never
    // reach `registeredToolNames()`. Asserting the discriminant is the real check; it also
    // makes the reads below type-safe without a blanket cast.
    expect(admissionsVisitorSignalsReaderSchema.type).toBe('function');
  });

  it('the schema asks for an anon id and an optional capped event count', () => {
    const tool = admissionsVisitorSignalsReaderSchema;
    if (tool.type !== 'function') throw new Error('not a function tool, so there are no parameters to check');
    const params = (tool.function.parameters ?? {}) as {
      properties?: Record<string, { maximum?: number }>;
      required?: string[];
    };
    const properties = params.properties ?? {};
    expect(Object.keys(properties).sort()).toEqual(['anon_id', 'events']);
    expect(params.required).toEqual(['anon_id']);
    expect(properties.events?.maximum).toBe(MAX_EVENTS);
  });
});
