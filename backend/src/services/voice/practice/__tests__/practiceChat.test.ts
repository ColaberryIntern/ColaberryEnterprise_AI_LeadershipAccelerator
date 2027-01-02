import { z } from 'zod';
import { MAX_TOOL_ROUNDS as ENGINE_ROUNDS } from '../../engines/conversationRelayEngine';
import { FINAL_ROUND_NOTE } from '../../engines/answerRounds';
import { PRICE_FALLBACK } from '../../engines/priceGuard';
import type { LlmTurnResult, VoiceLlm, VoiceMessage } from '../../engines/claudeVoiceLlm';
import type { RegisteredTool } from '../../engines/toolBroker';
import type { CallSessionSpec } from '../../rollout/callSessions';
import { MAX_TOOL_ROUNDS, notRunMessage, practiceHistory, practiceTools, practiceTranscript, practiceTurn } from '../practiceChat';
import { finishPractice, practice, type PracticeAgent, type PracticeDeps } from '../practiceService';

const tool = (name: string, readOnly: boolean, run: (i: unknown) => Promise<string>): RegisteredTool => ({
  def: { name, description: name, input_schema: { type: 'object', properties: { question: { type: 'string' } }, additionalProperties: false } },
  schema: z.object({ question: z.string().optional() }).strict() as z.ZodType<unknown>, readOnly, run,
});
const knowledge = jest.fn(async () => 'Reference notes...\n- Oil Change Price: Save $20 on any oil change.\nEnd of reference notes.');
const transfer = jest.fn(async () => 'transferred');
const SPEC: CallSessionSpec = {
  profile: { versionId: 'v2', greeting: "Thanks for calling. I'm an AI assistant. How can I help?", system: 'SYSTEM', language: 'en-US' },
  tools: [tool('agent_knowledge', true, knowledge), tool('transfer_to_human', false, transfer)], agentKey: 'demo-auto-shop-front-desk', held: [],
};
const ok = (text: string, calls: Array<{ id: string; name: string; input: unknown }> = []): LlmTurnResult => ({
  ok: true, stopReason: calls.length ? 'tool_use' : 'end_turn', text, toolCalls: calls,
  assistantContent: [...(text ? [{ type: 'text' as const, text }] : []), ...calls.map((c) => ({ type: 'tool_use' as const, id: c.id, name: c.name, input: c.input }))],
});
const scripted = (...turns: LlmTurnResult[]): VoiceLlm & { seen: Array<{ messages: VoiceMessage[]; tools: number; system: string }> } => {
  const seen: Array<{ messages: VoiceMessage[]; tools: number; system: string }> = [];
  return { seen, streamTurn: async (a) => { seen.push({ messages: JSON.parse(JSON.stringify(a.messages)), tools: a.tools.length, system: a.system }); return turns.shift() ?? ok('(script ran out)'); } };
};
beforeEach(() => { knowledge.mockClear(); transfer.mockClear(); });

describe('practice chat: one answer, as on a call', () => {
  it('uses the phone engine\'s tool-round limit', () => { expect(MAX_TOOL_ROUNDS).toBe(ENGINE_ROUNDS); });

  it('starts from what the caller heard (the greeting), then the conversation', () => {
    expect(practiceHistory('Hi, AI here.', [{ role: 'caller', text: 'Oil change?' }])).toEqual([
      { role: 'user', content: '(call connected)' }, { role: 'assistant', content: 'Hi, AI here.' }, { role: 'user', content: 'Oil change?' }]);
  });

  it('looks knowledge up for real and answers with everything the caller would hear', async () => {
    const llm = scripted(ok('Let me check.', [{ id: 't1', name: 'agent_knowledge', input: { question: 'oil change price' } }]), ok('You can save $20 on any oil change.'));
    const r = await practiceTurn(SPEC, [{ role: 'caller', text: 'How much is an oil change?' }], llm);
    expect(r).toEqual({ ok: true, reply: 'Let me check. You can save $20 on any oil change.', tools: [
      { tool: 'agent_knowledge', question: 'oil change price', ran: true, result: expect.stringContaining('Oil Change Price') }] });
    expect(knowledge).toHaveBeenCalledWith({ question: 'oil change price' });
    expect(llm.seen[0].system).toBe('SYSTEM');
    expect(llm.seen[1].messages.at(-1)).toEqual({ role: 'user', content: [expect.objectContaining({ type: 'tool_result', tool_use_id: 't1' })] });
  });

  it('never runs a tool that acts: the model is told it did not run, and the screen sees it', async () => {
    expect(practiceTools(SPEC.tools).every((t) => t.readOnly)).toBe(true);
    const llm = scripted(ok('', [{ id: 't1', name: 'transfer_to_human', input: {} }]), ok('On a real call I would connect you to the shop now.'));
    const r = await practiceTurn(SPEC, [{ role: 'caller', text: 'Can I talk to a person?' }], llm);
    expect(transfer).not.toHaveBeenCalled();
    expect(r.tools).toEqual([{ tool: 'transfer_to_human', question: null, ran: false, result: notRunMessage('transfer_to_human') }]);
    expect(r.reply).toContain('On a real call');
  });

  it('stops offering tools after the last round, and labels a model failure or refusal instead of throwing', async () => {
    const loop = { id: 'x', name: 'agent_knowledge', input: { question: 'again' } };
    const llm = scripted(ok('', [loop]), ok('', [{ ...loop, id: 'y' }]), ok('Here it is.'));
    expect((await practiceTurn(SPEC, [{ role: 'caller', text: 'hours?' }], llm)).reply).toBe('Here it is.');
    expect(llm.seen.map((s) => s.tools)).toEqual([2, 2, 0]);
    // the last round is TOLD it cannot look anything up, so it never ends on "let me check" (Dec 31)
    expect(llm.seen.map((s) => s.system.includes(FINAL_ROUND_NOTE))).toEqual([false, false, true]);
    expect(llm.seen[2].system.startsWith('SYSTEM')).toBe(true);
    const down = await practiceTurn(SPEC, [{ role: 'caller', text: 'hi' }], scripted({ ok: false, errorClass: 'TimeoutError', aborted: true }));
    expect(down).toMatchObject({ ok: false, errorClass: 'TimeoutError', reply: expect.stringContaining('could not answer') });
    const no = await practiceTurn(SPEC, [{ role: 'caller', text: 'hi' }], scripted({ ...ok('x'), stopReason: 'refusal' } as LlmTurnResult));
    expect(no).toMatchObject({ ok: false, errorClass: 'Refusal' });
  });

  it('runs the call\'s price guard: a made-up price is replaced and counted, a looked-up one is kept', async () => {
    const made = await practiceTurn(SPEC, [{ role: 'caller', text: 'how much is an oil change?' }], scripted(ok('An oil change is $39.99. Want to book?')));
    expect(made).toEqual({ ok: true, reply: `${PRICE_FALLBACK} Want to book?`, tools: [], blockedPrices: 1 });
    const look = { id: 'k', name: 'agent_knowledge', input: { question: 'oil change price' } };
    const kept = await practiceTurn(SPEC, [{ role: 'caller', text: 'how much is an oil change?' }], scripted(ok('', [look]), ok('You can save $20 on any oil change.')));
    expect(kept).toMatchObject({ ok: true, reply: 'You can save $20 on any oil change.' });
    expect(kept).not.toHaveProperty('blockedPrices');
  });

  it('writes the transcript the way a call does, greeting first', () => {
    expect(practiceTranscript('Hi.', [{ role: 'caller', text: 'My  name is Ali' }, { role: 'agent', text: 'Thanks.' }])).toBe('Agent: Hi.\nCaller: My name is Ali\nAgent: Thanks.');
  });
});

describe('practice chat: the service', () => {
  const AGENT: PracticeAgent = { id: 'v2', status: 'published', agentKey: 'demo-auto-shop-front-desk', brandSlug: 'colaberry', content: {}, name: 'Demo: auto-shop front desk', version: 2 };
  const deps = (over: Partial<PracticeDeps> = {}): PracticeDeps => ({
    loadAgent: async () => AGENT, session: async () => ({ ok: true, engine: 'conversation_relay', spec: SPEC }), llm: () => scripted(ok('Sure.')),
    extract: jest.fn(async () => JSON.stringify({ caller_name: 'Ali', callback_number_spoken: '555 0100', vehicle: '2019 Honda Civic', problem: 'brakes squeak', preferred_time: 'Friday', wants_human: 'no' })),
    now: () => new Date('2026-12-31T16:00:00Z'), ...over,
  });

  it('opens with the greeting, then answers; says which agent and version', async () => {
    expect((await practice('p1', [], deps())).body).toMatchObject({ ok: true, reply: SPEC.profile.greeting, agent: 'Demo: auto-shop front desk', version: 2 });
    expect((await practice('p1', [{ role: 'caller', text: 'hi' }], deps())).body).toMatchObject({ ok: true, reply: 'Sure.' });
  });

  it('no published version is 404; a version the checks refuse, or a realtime agent, is 409 with the reason in words', async () => {
    expect((await practice('p1', [], deps({ loadAgent: async () => null }))).status).toBe(404);
    const r = await practice('p1', [], deps({ session: async () => ({ ok: false, status: 400, reason: 'engine_mismatch' }) }));
    expect(r).toEqual({ status: 409, body: { error: 'engine_mismatch', message: expect.stringContaining('realtime engine') } });
  });

  it('finishing shows the job-request email the call would send, never sends it, and only for an agent that sends one', async () => {
    const d = deps();
    const r = await finishPractice('p1', [{ role: 'caller', text: "I'm Ali, 2019 Honda Civic, brakes squeak, Friday" }], d);
    expect(r.status).toBe(200);
    const body = r.body as { email: { to: string; subject: string; text: string }; sent: boolean };
    expect(body.sent).toBe(false);
    expect(body.email.to).toBe('ali@colaberry.com');
    expect(body.email.subject).toBe('New job request: 2019 Honda Civic (demo line)');
    expect(body.email.text).toContain('Problem: brakes squeak');
    expect(body.email.text).toContain('Call id: practice chat (not a call)');
    expect((d.extract as jest.Mock).mock.calls[0][2]).toContain('Agent: Thanks for calling.');
    const other = await finishPractice('p1', [], deps({ loadAgent: async () => ({ ...AGENT, agentKey: 'edu-cory-outbound' }) }));
    expect(other.body).toEqual({ email: null, sent: false });
    const broken = await finishPractice('p1', [{ role: 'caller', text: 'hi' }], deps({ extract: async () => { throw new Error('down'); } }));
    expect((broken.body as { email: { text: string } }).email.text).toContain('(not captured)');
  });
});
