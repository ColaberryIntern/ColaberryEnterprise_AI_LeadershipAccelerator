/**
 * AF12.24 piece 2. Every test runs the real `prepareToolBuildHandoff` against injected deps, so
 * nothing here touches Basecamp or the database.
 *
 * The test that matters most is "the ticket body carries the request id". The once-only guarantee
 * is a search for that id in the target list's descriptions, so if the body ever stops carrying
 * it, every click opens another ticket and no unique constraint is there to stop it. That coupling
 * is invisible in both files on its own, which is exactly why it is asserted here.
 */
import {
  handoffPrompt,
  handoffTicketHtml,
  handoffTicketTitle,
  dueOn,
  prepareToolBuildHandoff,
  type HandoffDeps,
  type HandoffRequest,
} from '../toolBuildHandoff';
import { buildToolScaffold, type ScaffoldSource } from '../toolScaffold';

const REQUEST_ID = '7f3a1c2e-0b4d-4f9a-8c6e-2d5b1a9e4c70';
const TICKET_URL = 'https://app.basecamp.com/3945211/buckets/7463955/todos/999';

const request: HandoffRequest = {
  id: REQUEST_ID,
  kind: 'tool',
  status: 'approved',
  title: 'Reese needs to read the cron registry',
  domain_key: 'admissions',
  requested_by_identity: 'quincy@colaberry.com',
};

const source: ScaffoldSource = {
  tool_name: 'read_cron_registry',
  purpose: 'See which scheduled jobs exist before proposing another one.',
  reads: ['cron_registry'],
  produces: ['a list of job names with their schedules'],
  inputs: ['A lookback window in days'],
  writes: false,
  capability_id: 'af260168-1111-4222-8333-444455556666',
  domain_key: 'admissions',
};

function deps(over: Partial<HandoffDeps> = {}): HandoffDeps {
  return {
    loadRequest: jest.fn(async () => request),
    loadDetail: jest.fn(async () => source),
    findTicket: jest.fn(async () => null),
    openTicket: jest.fn(async () => TICKET_URL),
    ...over,
  };
}

const run = (over: Partial<HandoffDeps> = {}, toolName = source.tool_name) =>
  prepareToolBuildHandoff({ requestId: REQUEST_ID, toolName }, deps(over));

describe('prepareToolBuildHandoff', () => {
  it('opens one ticket for an approved request and returns the prompt and the files', async () => {
    const openTicket = jest.fn(async () => TICKET_URL);
    const out = await run({ openTicket });

    expect(out.kind).toBe('opened');
    if (out.kind !== 'opened') return;
    expect(openTicket).toHaveBeenCalledTimes(1);
    expect(out.handoff.ticket).toEqual({ url: TICKET_URL, error: null });
    expect(out.handoff.tool_name).toBe('read_cron_registry');
    expect(out.handoff.scaffold.schema.contents).toContain('readCronRegistrySchema');
    expect(out.handoff.scaffold.handler.contents).toContain('ToolNotImplementedError');
    expect(out.handoff.prompt).toContain('read_cron_registry');
  });

  it('returns the existing ticket without posting a second one', async () => {
    const openTicket = jest.fn(async () => TICKET_URL);
    const out = await run({ findTicket: jest.fn(async () => TICKET_URL), openTicket });

    expect(out.kind).toBe('exists');
    if (out.kind !== 'exists') return;
    expect(openTicket).not.toHaveBeenCalled();
    expect(out.handoff.ticket).toEqual({ url: TICKET_URL, error: null });
    // The prompt and the files still come back, so a second click is useful rather than a no-op.
    expect(out.handoff.prompt).toContain('Tool request id: ' + REQUEST_ID);
  });

  it('searches for an existing ticket BEFORE posting, never after', async () => {
    const order: string[] = [];
    await run({
      findTicket: jest.fn(async () => { order.push('find'); return null; }),
      openTicket: jest.fn(async () => { order.push('open'); return TICKET_URL; }),
    });
    expect(order).toEqual(['find', 'open']);
  });

  it('refuses when the request now names a different tool', async () => {
    const openTicket = jest.fn(async () => TICKET_URL);
    const out = await run({ openTicket }, 'read_cron_registry_v2');

    expect(out.kind).toBe('tool_name_changed');
    if (out.kind !== 'tool_name_changed') return;
    expect(out.expected).toBe('read_cron_registry');
    expect(openTicket).not.toHaveBeenCalled();
  });

  it.each([
    ['submitted', 'not_approved'],
    ['denied', 'not_approved'],
    ['sent_back', 'not_approved'],
  ])('refuses a request that is %s', async (status, kind) => {
    const openTicket = jest.fn(async () => TICKET_URL);
    const out = await run({
      loadRequest: jest.fn(async () => ({ ...request, status })),
      openTicket,
    });
    expect(out.kind).toBe(kind);
    expect(openTicket).not.toHaveBeenCalled();
  });

  it('refuses a change request', async () => {
    const out = await run({ loadRequest: jest.fn(async () => ({ ...request, kind: 'change' })) });
    expect(out.kind).toBe('not_a_tool_request');
  });

  it('refuses a request with no detail row', async () => {
    const out = await run({ loadDetail: jest.fn(async () => null) });
    expect(out.kind).toBe('no_detail');
  });

  it('reports a missing request rather than throwing', async () => {
    const out = await run({ loadRequest: jest.fn(async () => null) });
    expect(out.kind).toBe('not_found');
  });

  it('keeps the prompt and the files when Basecamp fails, and says that it failed', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    const out = await run({
      openTicket: jest.fn(async () => { throw new Error('HTTP 503 on /todos.json'); }),
    });

    expect(out.kind).toBe('opened');
    if (out.kind !== 'opened') return;
    expect(out.handoff.ticket.url).toBeNull();
    expect(out.handoff.ticket.error).toContain('503');
    // The approval is not lost because a third party was down.
    expect(out.handoff.prompt).toContain('read_cron_registry');
    expect(out.handoff.scaffold.test.contents).toContain('FAILS UNTIL THE HANDLER IS IMPLEMENTED');
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });
});

describe('the ticket body', () => {
  const scaffold = buildToolScaffold(source);
  const prompt = handoffPrompt(request, source, scaffold);
  const html = handoffTicketHtml(request, source, scaffold, prompt);

  it('carries the request id, which is the whole once-only mechanism', () => {
    // `findTicket` searches descriptions for this string. Drop it and every click opens a ticket.
    expect(html).toContain(REQUEST_ID);
  });

  it('carries all three files with their intended paths', () => {
    [scaffold.schema, scaffold.handler, scaffold.test].forEach((f) => {
      expect(html).toContain(f.path);
    });
  });

  it('escapes the request so a title carrying markup cannot inject into the ticket', () => {
    const nasty = handoffTicketHtml(
      { ...request, requested_by_identity: '<script>alert(1)</script>' },
      source,
      scaffold,
      prompt,
    );
    expect(nasty).not.toContain('<script>');
    expect(nasty).toContain('&lt;script&gt;');
  });

  it('names a title that says what the ticket is for', () => {
    expect(handoffTicketTitle(scaffold, source)).toBe(
      'Build approved tool: read_cron_registry (admissions)',
    );
  });
});

describe('the prompt', () => {
  const scaffold = buildToolScaffold(source);
  const prompt = handoffPrompt(request, source, scaffold);

  it('states the definition of done from the handoff doc, not "merged"', () => {
    // docs/AGENT_TOOL_REQUEST_HANDOFF.md: a request is satisfied when /api/admin/tools reports
    // the tool usable, not when a row says approved.
    expect(prompt).toContain('usable: true');
    expect(prompt).toContain('DONE IS NOT "approved" AND NOT "merged"');
  });

  it('carries every remaining step from the scaffold, in order', () => {
    scaffold.remaining_steps.forEach((step) => expect(prompt).toContain(step));
  });

  it('says a read tool does not write, and warns when it does', () => {
    expect(handoffPrompt(request, source, scaffold)).toContain('does NOT write');
    expect(handoffPrompt(request, { ...source, writes: true }, scaffold)).toContain('WRITES');
  });

  it('is prose rather than a slash command, because no such skill exists', () => {
    // Printing `/build-tool` would be an instruction that fails the moment somebody tried it.
    expect(prompt).not.toMatch(/^\//m);
  });
});

describe('dueOn', () => {
  it('gives the ticket three days, as a date', () => {
    expect(dueOn(new Date('2026-11-30T18:00:00Z'))).toBe('2026-12-03');
  });
});
