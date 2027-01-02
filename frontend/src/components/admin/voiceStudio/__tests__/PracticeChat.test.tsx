import React from 'react';
import { createRoot, Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';
import { MemoryRouter } from 'react-router-dom';
import axe from 'axe-core';
import PracticeChat from '../PracticeChat';

const mockApi = { listAgents: jest.fn(), practiceTurn: jest.fn(), finishPractice: jest.fn(), startTestCall: jest.fn() };
jest.mock('../../../../services/voiceStudioApi', () => ({
  ...jest.requireActual('../../../../services/voiceStudioApi'),
  listAgents: (...a: unknown[]) => mockApi.listAgents(...a),
  practiceTurn: (...a: unknown[]) => mockApi.practiceTurn(...a),
  finishPractice: (...a: unknown[]) => mockApi.finishPractice(...a),
  startTestCall: (...a: unknown[]) => mockApi.startTestCall(...a),
}));
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root; let host: HTMLDivElement;
beforeEach(() => { host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host); Object.values(mockApi).forEach((m) => m.mockReset()); });
afterEach(() => { act(() => root.unmount()); host.remove(); });
const settle = async () => { for (let i = 0; i < 6; i += 1) await act(async () => { await Promise.resolve(); }); };
const text = (s: string) => host.querySelector(s)?.textContent ?? '';
const button = (label: RegExp) => [...host.querySelectorAll('button')].find((b) => label.test(b.textContent ?? '')) as HTMLButtonElement;
const type = (el: HTMLInputElement, v: string) => { const set = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value')!.set!; act(() => { set.call(el, v); el.dispatchEvent(new Event('input', { bubbles: true })); }); };
const say = async (v: string) => {
  type(host.querySelector('#practice-text') as HTMLInputElement, v);
  await act(async () => { (host.querySelector('form[aria-label="Say something as the caller"]') as HTMLFormElement).dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
  await settle();
};
const agent = (id: string, name: string, engine = 'conversation_relay', version = 2) => ({ profile: { id, name, brand_slug: 'colaberry', agent_key: id, direction: 'inbound', status: 'active', active_version_id: 'v', updated_at: '' }, versions: { total: 2, drafts: 0, approved: 1 }, active: { id: 'v', version, engine, language: 'en-US', content_hash: 'h', approved_by: null, approved_at: null } });
const GREETING = { ok: true, reply: "Thanks for calling. I'm an AI assistant. How can I help?", tools: [], agent: 'Demo: auto-shop front desk', version: 2, greeting: 'g' };
const render = async (at = '/admin/voice-studio/lab') => { await act(async () => { root.render(<MemoryRouter initialEntries={[at]}><PracticeChat /></MemoryRouter>); }); await settle(); };

describe('PracticeChat', () => {
  it('lists only phone-line agents with a live version, and preselects ?agent=', async () => {
    mockApi.listAgents.mockResolvedValue([agent('a1', 'Cory'), agent('a2', 'Demo: auto-shop front desk'), agent('a3', 'Realtime one', 'openai_realtime'), { ...agent('a4', 'Draft only'), active: null }]);
    await render('/admin/voice-studio/lab?agent=a2');
    const sel = host.querySelector('#practice-agent') as HTMLSelectElement;
    expect([...sel.options].map((o) => o.textContent)).toEqual(['Cory (live version 2)', 'Demo: auto-shop front desk (live version 2)']);
    expect(sel.value).toBe('a2');
  });

  it('opens on its own with the greeting, then sends the conversation and shows the answer with what it looked up', async () => {
    mockApi.listAgents.mockResolvedValue([agent('a2', 'Demo: auto-shop front desk')]);
    mockApi.practiceTurn.mockResolvedValueOnce(GREETING).mockResolvedValueOnce({
      ok: true, reply: 'You can save $20 on any oil change.', agent: 'Demo', version: 2, greeting: 'g',
      tools: [{ tool: 'agent_knowledge', question: 'oil change price', ran: true, result: 'Reference notes...\n- Oil Change Price: Save $20.\nEnd of reference notes.' },
        { tool: 'transfer_to_human', question: null, ran: false, result: 'not run' }],
    });
    await render();
    expect(mockApi.practiceTurn).toHaveBeenNthCalledWith(1, 'a2', []);
    expect(text('[data-testid="practice-header"]')).toContain('Demo: auto-shop front desk, live version 2');
    await say('How much is an oil change?');
    // The greeting is not sent back: the server adds it itself.
    expect(mockApi.practiceTurn).toHaveBeenNthCalledWith(2, 'a2', [{ role: 'caller', text: 'How much is an oil change?' }]);
    const log = text('[data-testid="practice-log"]');
    expect(log).toContain('You can save $20 on any oil change.');
    expect(text('[data-testid="practice-tools"]')).toContain('Looked up "oil change price": found Oil Change Price');
    expect(text('[data-testid="practice-tools"]')).toContain('Would use transfer_to_human (not run in practice)');
    const results = await axe.run(host, { rules: { region: { enabled: false } } });
    expect(results.violations.map((v) => v.id)).toEqual([]);
  });

  it('a failed answer drops out of the conversation with its question', async () => {
    mockApi.listAgents.mockResolvedValue([agent('a2', 'Demo')]);
    mockApi.practiceTurn.mockResolvedValueOnce(GREETING)
      .mockResolvedValueOnce({ ok: false, errorClass: 'TimeoutError', reply: '(The agent could not answer.)', tools: [], agent: 'Demo', version: 2, greeting: 'g' })
      .mockResolvedValueOnce({ ok: true, reply: 'We open at 8.', tools: [], agent: 'Demo', version: 2, greeting: 'g' });
    await render();
    await say('Hours?');
    expect(text('[data-testid="practice-log"]')).toContain('(The agent could not answer.)');
    await say('What time do you open?');
    expect(mockApi.practiceTurn).toHaveBeenLastCalledWith('a2', [{ role: 'caller', text: 'What time do you open?' }]);
  });

  it('says when the price check replaced a price the agent had no source for, and only then', async () => {
    mockApi.listAgents.mockResolvedValue([agent('a2', 'Demo')]);
    mockApi.practiceTurn.mockResolvedValueOnce(GREETING)
      .mockResolvedValueOnce({ ok: true, reply: "I don't have a confirmed price for that, so someone will follow up with an exact quote.", tools: [], blockedPrices: 1, agent: 'Demo', version: 2, greeting: 'g' })
      .mockResolvedValueOnce({ ok: true, reply: 'We open at 8.', tools: [], agent: 'Demo', version: 2, greeting: 'g' });
    await render();
    await say('How much is an oil change?');
    expect(host.querySelectorAll('[data-testid="practice-price-blocked"]')).toHaveLength(1);
    expect(text('[data-testid="practice-price-blocked"]')).toContain('Price check');
    await say('When do you open?');
    expect(host.querySelectorAll('[data-testid="practice-price-blocked"]')).toHaveLength(1); // not on the answer without one
  });

  it('ending shows the email the call would send, unsent; a 403 is explained', async () => {
    mockApi.listAgents.mockResolvedValue([agent('a2', 'Demo')]);
    mockApi.practiceTurn.mockResolvedValueOnce(GREETING).mockResolvedValueOnce({ ok: true, reply: 'Thanks, Ali.', tools: [], agent: 'Demo', version: 2, greeting: 'g' });
    mockApi.finishPractice.mockResolvedValue({ email: { to: 'ali@colaberry.com', subject: 'New job request: 2019 Honda Civic (demo line)', text: 'Vehicle: 2019 Honda Civic' }, sent: false });
    await render();
    await say("I'm Ali, 2019 Honda Civic");
    await act(async () => { button(/End call and see the email/).click(); }); await settle();
    expect(mockApi.finishPractice).toHaveBeenCalledWith('a2', [{ role: 'caller', text: "I'm Ali, 2019 Honda Civic" }, { role: 'agent', text: 'Thanks, Ali.' }]);
    expect(text('[data-testid="practice-email"]')).toContain('The call would email ali@colaberry.com (not sent in practice)');
    expect(text('[data-testid="practice-email"]')).toContain('New job request: 2019 Honda Civic');
    expect(host.querySelector('#practice-text')).toBeNull(); // the practice is over: Start over to go again
    mockApi.practiceTurn.mockRejectedValueOnce({ response: { status: 403 } });
    await act(async () => { button(/Start over/).click(); }); await settle();
    expect(text('[data-testid="practice-error"]')).toBe('Practice needs a full administrator.');
  });

  it('a suggested question sends with one click', async () => {
    mockApi.listAgents.mockResolvedValue([agent('a2', 'Demo')]);
    mockApi.practiceTurn.mockResolvedValueOnce(GREETING).mockResolvedValueOnce({ ok: true, reply: "No, I'm not a person. I'm the shop's AI assistant.", tools: [], agent: 'Demo', version: 2, greeting: 'g' });
    await render();
    await act(async () => { button(/^Is this a real person\?$/).click(); }); await settle();
    expect(mockApi.practiceTurn).toHaveBeenLastCalledWith('a2', [{ role: 'caller', text: 'Is this a real person?' }]);
    expect(text('[data-testid="practice-log"]')).toContain("No, I'm not a person.");
  });

  it('Call my phone: explains the steps, and rings the test phone with the LIVE version only after a second click', async () => {
    mockApi.listAgents.mockResolvedValue([agent('a2', 'Demo', 'conversation_relay', 4)]);
    mockApi.practiceTurn.mockResolvedValue(GREETING);
    mockApi.startTestCall.mockResolvedValue({ callId: 'c1' });
    await render();
    await act(async () => { button(/Call my phone/).click(); });
    expect(host.querySelector('[data-testid="practice-call-phone"]')).not.toBeNull();
    expect(host.querySelector('#practice-text')).toBeNull(); // the chat is hidden while testing by phone
    expect(text('[data-testid="practice-call-phone"]')).toContain('does not send the after-call email');
    const dial = [...host.querySelectorAll('[data-testid="practice-call-phone"] button')].find((b) => /Call my phone/.test(b.textContent ?? '')) as HTMLButtonElement;
    await act(async () => { dial.click(); });
    expect(mockApi.startTestCall).not.toHaveBeenCalled(); // a real phone rings only after the confirm
    await act(async () => { button(/Ring the test phone now/).click(); }); await settle();
    expect(mockApi.startTestCall).toHaveBeenCalledWith(expect.stringMatching(/^lab-v4-/), 'conversation_relay', 'v');
    expect(host.textContent).toContain('Calling the test phone with v4.');
    const results = await axe.run(host, { rules: { region: { enabled: false } } });
    expect(results.violations.map((v) => v.id)).toEqual([]);
  });

  it('Talk in browser shows the microphone steps and the browser call button', async () => {
    mockApi.listAgents.mockResolvedValue([agent('a2', 'Demo')]);
    mockApi.practiceTurn.mockResolvedValue(GREETING);
    await render();
    await act(async () => { button(/Talk in browser/).click(); });
    expect(text('[data-testid="practice-call-browser"]')).toContain('allow the microphone');
    expect(host.querySelector('[data-testid="practice-call-browser"] button[aria-label="Talk to version 2 in the browser"]')).not.toBeNull();
    expect(button(/^Talk in browser/).getAttribute('aria-pressed')).toBe('true');
  });

  it('says so when no agent can be practiced with', async () => {
    mockApi.listAgents.mockResolvedValue([agent('a3', 'Realtime one', 'openai_realtime')]);
    await render();
    expect(text('[data-testid="practice-none"]')).toContain('No phone-line agent');
  });
});
