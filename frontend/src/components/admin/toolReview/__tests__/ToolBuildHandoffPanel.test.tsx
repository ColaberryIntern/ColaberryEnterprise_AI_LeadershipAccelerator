/**
 * AF12.24 piece 2 — the handoff control, rendered.
 *
 * ## Only the axios instance is mocked
 *
 * `toolBuildHandoffApi` runs for real, so the one piece of behaviour that lives in it is covered:
 * reading `already_open` in preference to the status code. Mocking the service would have asserted
 * that the component calls a function, which is not the thing that can go wrong.
 *
 * ## The three that matter
 *
 * A Basecamp failure must NOT render as a success. The server returns the prompt either way, and
 * a panel that showed a green box over a ticket nobody opened would be a false report of the kind
 * this whole feature exists to stop — the approver would believe a builder had been told.
 *
 * A second click must not read as a second ticket. The server is idempotent, so the panel has to
 * say "already open" rather than "opened", or an approver reasonably concludes they have just
 * created a duplicate and goes looking for one to delete.
 *
 * And the POST body must carry the tool name the screen was SHOWING, because that is the entire
 * scope-equality check: the server compares it against the detail row and refuses a request that
 * has been edited since the approval.
 */
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';
import ToolBuildHandoffPanel from '../ToolBuildHandoffPanel';

jest.mock('../../../../utils/api', () => ({
  __esModule: true,
  default: { get: jest.fn(), post: jest.fn() },
}));
// eslint-disable-next-line import/first
import api from '../../../../utils/api';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const post = api.post as unknown as jest.Mock;

const REQ = '7f3a1c2e-0b4d-4f9a-8c6e-2d5b1a9e4c70';
const TOOL = 'read_cron_registry';
const PATH = `/api/admin/agent-domain-tool-requests/${REQ}/build-handoff`;
const TICKET = 'https://app.basecamp.com/3945211/buckets/7463955/todos/999';

const HANDOFF = {
  request_id: REQ,
  tool_name: TOOL,
  capability_id: 'af260168-1111-4222-8333-444455556666',
  domain_key: 'admissions',
  prompt: `Implement the approved tool \`${TOOL}\`.\n\nTool request id: ${REQ}`,
  scaffold: {
    tool_name: TOOL,
    schema: { path: `backend/src/services/agentDomain/scaffold/${TOOL}/${TOOL}.schema.ts`, contents: 'x' },
    handler: { path: `backend/src/services/agentDomain/scaffold/${TOOL}/${TOOL}.handler.ts`, contents: 'y' },
    test: { path: `backend/src/services/agentDomain/scaffold/${TOOL}/__tests__/${TOOL}.test.ts`, contents: 'z' },
    remaining_steps: ['Create the directory and add the three files.'],
  },
  ticket: { url: TICKET, error: null as string | null },
};

function httpError(status: number, data?: unknown) {
  return { response: { status, data } };
}

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  post.mockReset();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => { root.unmount(); });
  container.remove();
});

async function draw(el: React.ReactElement): Promise<void> {
  await act(async () => { root.render(el); });
}

function at(testid: string): HTMLElement | null {
  return container.querySelector(`[data-testid="${testid}"]`);
}

async function click(testid: string): Promise<void> {
  const el = at(testid) as HTMLButtonElement;
  await act(async () => { el.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
}

const approved = (over: Record<string, unknown> = {}) => (
  <ToolBuildHandoffPanel requestId={REQ} status="approved" toolName={TOOL} {...over} />
);

describe('ToolBuildHandoffPanel', () => {
  it('says what state an undecided request is in, and asks the server nothing', async () => {
    await draw(<ToolBuildHandoffPanel requestId={REQ} status="submitted" toolName={TOOL} />);
    expect(at('handoff-not-approved')?.textContent).toContain('submitted');
    expect(at('handoff-open')).toBeNull();
    expect(post).not.toHaveBeenCalled();
  });

  it('says there is nothing to hand off when the request carries no tool details', async () => {
    await draw(<ToolBuildHandoffPanel requestId={REQ} status="approved" toolName={null} />);
    expect(at('handoff-no-tool')).not.toBeNull();
    expect(at('handoff-open')).toBeNull();
    expect(post).not.toHaveBeenCalled();
  });

  it('offers the button for an approved request, naming the tool', async () => {
    await draw(approved());
    expect(at('handoff-open')?.textContent).toContain(TOOL);
    expect(post).not.toHaveBeenCalled();
  });

  it('sends ONLY the tool name the screen was showing', async () => {
    post.mockResolvedValue({ status: 201, data: { handoff: HANDOFF, already_open: false } });
    await draw(approved());
    await click('handoff-open');

    expect(post).toHaveBeenCalledWith(PATH, { tool_name: TOOL });
    const body = post.mock.calls[0][1] as Record<string, unknown>;
    expect(Object.keys(body)).toEqual(['tool_name']);
    // The server reads the approver from the verified token, so the screen cannot name one.
    ['actor', 'approved_by', 'capability_id', 'request_id'].forEach((k) => {
      expect(body).not.toHaveProperty(k);
    });
  });

  it('shows the ticket, the prompt and the three file paths once it is opened', async () => {
    post.mockResolvedValue({ status: 201, data: { handoff: HANDOFF, already_open: false } });
    await draw(approved());
    await click('handoff-open');

    expect(at('handoff-ticket')?.textContent).toContain('Build ticket opened');
    expect(container.querySelector(`a[href="${TICKET}"]`)).not.toBeNull();
    expect(at('handoff-prompt')?.textContent).toContain(TOOL);
    expect(at('handoff-files')?.textContent).toContain('.handler.ts');
    expect(at('handoff-files')?.textContent).toContain('.schema.ts');
    expect(at('handoff-files')?.textContent).toContain('.test.ts');
    expect(at('handoff-ticket-problem')).toBeNull();
  });

  it('says ALREADY OPEN rather than opened, so a second click does not read as a duplicate', async () => {
    post.mockResolvedValue({ status: 200, data: { handoff: HANDOFF, already_open: true } });
    await draw(approved());
    await click('handoff-open');

    const text = at('handoff-ticket')?.textContent ?? '';
    expect(text).toContain('already open');
    expect(text).not.toContain('Build ticket opened');
    expect(text).toContain('one approval cannot become two tickets');
  });

  it('trusts the already_open flag over the status code', async () => {
    // A proxy that rewrites 201 to 200 must not turn "opened" into "already open".
    post.mockResolvedValue({ status: 200, data: { handoff: HANDOFF, already_open: false } });
    await draw(approved());
    await click('handoff-open');
    expect(at('handoff-ticket')?.textContent).toContain('Build ticket opened');
  });

  it('does NOT render a Basecamp failure as a success, and keeps the prompt', async () => {
    post.mockResolvedValue({
      status: 201,
      data: {
        handoff: { ...HANDOFF, ticket: { url: null, error: 'HTTP 503 on /todos.json' } },
        already_open: false,
      },
    });
    await draw(approved());
    await click('handoff-open');

    expect(at('handoff-ticket')).toBeNull();
    expect(at('handoff-ticket-problem')?.textContent).toContain('503');
    expect(at('handoff-ticket-problem')?.textContent).toContain('nothing is tracking this yet');
    // The work survives the outage.
    expect(at('handoff-prompt')?.textContent).toContain(TOOL);
  });

  it("shows the server's own refusal when the request has been edited since approval", async () => {
    post.mockRejectedValue(httpError(409, {
      error: 'This request now names read_cron_registry_v2. Reload the request and read it again before handing it off.',
      expected_tool_name: 'read_cron_registry_v2',
    }));
    await draw(approved());
    await click('handoff-open');

    expect(at('handoff-problem')?.textContent).toContain('read_cron_registry_v2');
    expect(at('handoff-delivered')).toBeNull();
    // Still offering the button, because reloading and retrying is the fix.
    expect(at('handoff-open')).not.toBeNull();
  });

  it('shows a refusal rather than a blank panel when the server fails', async () => {
    post.mockRejectedValue(httpError(500, { error: 'Could not open the build handoff.' }));
    await draw(approved());
    await click('handoff-open');
    expect(at('handoff-problem')?.textContent).toContain('Could not open the build handoff.');
    expect(at('handoff-delivered')).toBeNull();
  });
});
