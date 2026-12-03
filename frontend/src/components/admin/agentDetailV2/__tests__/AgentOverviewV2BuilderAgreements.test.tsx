import React from 'react';
import { createRoot, Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';
import AgentOverviewV2BuilderAgreements from '../AgentOverviewV2BuilderAgreements';
import { AgentBuilderAgreements } from '../../../../services/agentBuilderAgreementsApi';

// Agent workspace R4. The fixtures are shaped on production rows read 2026-12-03: `platform` has
// 2 approved, 2 submitted and 1 declined and a named builder; `learner_success` (Reese) has no
// builder at all; 8 of the 12 domains have no change requests.
//
// The assertion that matters most is the negative one: a caller without the internship section must
// not receive the intern's name in any form, and the card must still say that a builder exists.

jest.mock('../../../../services/agentBuilderAgreementsApi', () => ({ getAgentBuilderAgreements: jest.fn() }));

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { getAgentBuilderAgreements } = require('../../../../services/agentBuilderAgreementsApi') as { getAgentBuilderAgreements: jest.Mock };

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  jest.clearAllMocks();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => { root.unmount(); });
  container.remove();
});

async function renderCard() {
  await act(async () => {
    root.render(<AgentOverviewV2BuilderAgreements agentId="agent-1" />);
    await new Promise((r) => setTimeout(r, 0));
  });
}

function payload(over: Partial<AgentBuilderAgreements> = {}): AgentBuilderAgreements {
  return {
    agentId: 'agent-1',
    linkState: 'linked',
    domainKey: 'platform',
    builderState: 'verified_active',
    builderName: 'Quincy Nkwain Ninying',
    builderNameVisibility: 'shown',
    counts: { approved: 2, submitted: 2, declined: 1, withdrawn: 0 },
    latestApproved: {
      title: 'View-only access to Curriculum Health and the Orchestration Health agent page',
      approvedBy: 'ali@colaberry.com',
      approvedAt: '2026-12-02T10:00:00.000Z',
    },
    openRequests: [
      { title: 'Ali: name the person who approves each run of the curriculum health scan', requestedAt: '2026-12-02T11:00:00.000Z' },
      { title: 'Ali: give a start date for building the approved read_curriculum_health_snapshots tool', requestedAt: '2026-12-02T11:05:00.000Z' },
    ],
    ...over,
  };
}

describe('AgentOverviewV2BuilderAgreements', () => {
  it('names the builder and the agreements when the caller may see them', async () => {
    getAgentBuilderAgreements.mockResolvedValue(payload());
    await renderCard();
    expect(container.textContent).toContain('Quincy Nkwain Ninying');
    expect(container.textContent).toContain('verified active');
    expect(container.textContent).toContain('2 approved');
    expect(container.textContent).toContain('ali@colaberry.com');
  });

  it('says a builder exists WITHOUT naming them when the name is withheld', async () => {
    getAgentBuilderAgreements.mockResolvedValue(payload({ builderName: null, builderNameVisibility: 'withheld' }));
    await renderCard();
    expect(container.textContent).not.toContain('Quincy');
    expect(container.textContent).toContain('A builder is assigned');
    expect(container.textContent).toContain('needs the internship section');
    // Withholding the name must not withhold the agreements.
    expect(container.textContent).toContain('2 approved');
  });

  it('separates "no builder assigned" from "you may not see who"', async () => {
    getAgentBuilderAgreements.mockResolvedValue(payload({
      domainKey: 'learner_success', builderName: null, builderNameVisibility: 'none', builderState: 'unassigned',
    }));
    await renderCard();
    expect(container.textContent).toContain('No builder is assigned to this domain yet');
    expect(container.textContent).not.toContain('A builder is assigned');
  });

  it('lists what the manager still owes an answer on', async () => {
    getAgentBuilderAgreements.mockResolvedValue(payload());
    await renderCard();
    expect(container.textContent).toContain('Waiting on a decision from the manager');
    expect(container.textContent).toContain('name the person who approves each run');
    expect(container.textContent).toContain('give a start date');
  });

  it('shows the honest empty state for a domain with no requests', async () => {
    getAgentBuilderAgreements.mockResolvedValue(payload({
      counts: { approved: 0, submitted: 0, declined: 0, withdrawn: 0 },
      latestApproved: null,
      openRequests: [],
    }));
    await renderCard();
    expect(container.textContent).toContain('Nothing has been requested or agreed on this domain yet.');
    expect(container.textContent).not.toContain('Waiting on a decision from the manager');
  });

  it('says so plainly when the agent is linked to no domain', async () => {
    getAgentBuilderAgreements.mockResolvedValue(payload({
      linkState: 'not_linked', domainKey: null, builderName: null,
      builderNameVisibility: 'none', builderState: null,
      counts: { approved: 0, submitted: 0, declined: 0, withdrawn: 0 }, latestApproved: null, openRequests: [],
    }));
    await renderCard();
    expect(container.textContent).toContain('not linked to an agent-domain project');
  });

  it('refuses to guess when two domains name the same agent', async () => {
    getAgentBuilderAgreements.mockResolvedValue(payload({
      linkState: 'ambiguous', domainKey: null, builderName: null,
      builderNameVisibility: 'none', builderState: null,
      counts: { approved: 0, submitted: 0, declined: 0, withdrawn: 0 }, latestApproved: null, openRequests: [],
    }));
    await renderCard();
    expect(container.textContent).toContain('cannot be resolved');
  });

  it('shows an error state on failure, not a silent blank card', async () => {
    getAgentBuilderAgreements.mockRejectedValue({ response: { status: 500, data: { error: 'DB unavailable' } } });
    await renderCard();
    expect(container.textContent).toContain('DB unavailable');
    // A failed read must never read as "nothing has been agreed".
    expect(container.textContent).not.toContain('Nothing has been requested or agreed');
  });

  it('removes itself entirely on a 403, because a boundary is not a failure', async () => {
    // This endpoint is manager-gated while the rest of the Overview is readable by the domain's
    // builder, so a builder loading this page is refused this one call and must not be shown a
    // broken-looking card about it.
    getAgentBuilderAgreements.mockRejectedValue({ response: { status: 403, data: { error: 'Forbidden' } } });
    await renderCard();
    expect(container.textContent).toBe('');
    expect(container.textContent).not.toContain('Failed to load');
    expect(container.textContent).not.toContain('Builder and agreements');
  });
});
