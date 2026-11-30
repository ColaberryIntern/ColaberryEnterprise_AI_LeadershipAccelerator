import { z } from 'zod';
import { ToolBroker, type RegisteredTool } from '../toolBroker';
import { versionSession } from '../../testlab/versionSession';

const tool = (): RegisteredTool & { runs: number } => {
  const t = {
    runs: 0,
    def: { name: 'next_open_strategy_slots', description: 'slots', input_schema: { type: 'object', properties: {} } },
    schema: z.object({}).passthrough(), readOnly: true,
    run: async () => { t.runs += 1; return 'Tuesday 10 AM'; },
  } as unknown as RegisteredTool & { runs: number };
  return t;
};

describe('per-agent tool-call limit (AB2: safety_policy.maxToolCallsPerCall)', () => {
  it('runs up to the limit, then refuses without running the tool and says to offer a follow-up', async () => {
    const t = tool();
    const b = new ToolBroker([t]).limitCalls(2);
    expect((await b.run('a', 'next_open_strategy_slots', {})).isError).toBe(false);
    expect((await b.run('b', 'next_open_strategy_slots', {})).isError).toBe(false);
    const third = await b.run('c', 'next_open_strategy_slots', {});
    expect(third).toMatchObject({ isError: true, committed: false, errorClass: 'ToolLimitReached' });
    expect(third.content).toContain('teammate follow up');
    expect(t.runs).toBe(2);
  });

  it('a replay of the same tool-call id returns its first result and is not counted', async () => {
    const t = tool();
    const b = new ToolBroker([t]).limitCalls(1);
    await b.run('a', 'next_open_strategy_slots', {});
    expect((await b.run('a', 'next_open_strategy_slots', {})).isError).toBe(false); // replay
    expect((await b.run('b', 'next_open_strategy_slots', {})).errorClass).toBe('ToolLimitReached');
    expect(t.runs).toBe(1);
  });

  it('0 means no tools at all; no limit set means no per-call limit', async () => {
    const t = tool();
    expect((await new ToolBroker([t]).limitCalls(0).run('a', 'next_open_strategy_slots', {})).errorClass).toBe('ToolLimitReached');
    const open = new ToolBroker([t]);
    for (let i = 0; i < 25; i += 1) await open.run(`x${i}`, 'next_open_strategy_slots', {}); // eslint-disable-line no-await-in-loop
    expect(t.runs).toBe(25);
  });

  it('the agent version carries its limit into the call it speaks', () => {
    const content = {
      prompt: 'You follow up with people who asked about the program. Be brief.', first_message: null,
      disclosure: "This is Colaberry's AI assistant. I'm an AI, not a person.", kb_refs: [], tool_permissions: [], engine: 'conversation_relay',
      engine_config: {}, voice_id: null, language: 'en-US', safety_policy: { bookingRequiresHumanApproval: true, maxToolCallsPerCall: 3 }, max_call_seconds: 600,
    };
    const s = versionSession({ id: 'v1', status: 'draft', agentKey: 'k', brandSlug: 'colaberry', content }, 'conversation_relay', []);
    expect(s.ok && s.spec.profile.maxToolCalls).toBe(3);
  });
});
