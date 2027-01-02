import { FINAL_ROUND_NOTE, MAX_TOOL_ROUNDS, roundRequest } from '../answerRounds';
import type { VoiceToolDef } from '../claudeVoiceLlm';

const def = { name: 'agent_knowledge', description: 'd', input_schema: { type: 'object' } } as VoiceToolDef;

describe('answerRounds: how one answer spends its tool rounds', () => {
  it('offers the tools, with the system prompt unchanged, while rounds remain', () => {
    for (let round = 0; round < MAX_TOOL_ROUNDS; round++) expect(roundRequest('SYS', round, () => [def])).toEqual({ system: 'SYS', tools: [def] });
  });

  it('on the last round offers no tools and tells the model so, after its own prompt', () => {
    const last = roundRequest('SYS', MAX_TOOL_ROUNDS, () => [def]);
    expect(last.tools).toEqual([]);
    expect(last.system).toBe(`SYS\n\n${FINAL_ROUND_NOTE}`);
  });

  it('the note forbids the promise that caused the dead end and gives the answer to use instead', () => {
    expect(FINAL_ROUND_NOTE).toMatch(/cannot look anything else up/);
    expect(FINAL_ROUND_NOTE).toMatch(/Never say you will check/);
    expect(FINAL_ROUND_NOTE).toMatch(/follow up/);
  });

  it('does not ask for the tool list on the last round', () => {
    const defs = jest.fn(() => [def]);
    roundRequest('SYS', MAX_TOOL_ROUNDS, defs);
    expect(defs).not.toHaveBeenCalled();
  });
});
