import { STEP_SUFFIX } from '../agentDomainCapabilityLadder';
import { planForAllDomains } from '../agentDomainStoryTemplates';
import { nextStep } from '../candidateFlow';
import { stageFor } from '../builderPath';

/**
 * TB3.1 (CC-20261130-u0st): the story text tells builders how to reach Ali and Kes the way it now works, through the
 * Tab Board, and no longer says "an admin" can decide a tool request (the code has always said only the approvers
 * grant). Story ids are untouched by this change, so every verified_at already earned survives a republish.
 */
const everyStory = planForAllDomains().flatMap((p) => p.stories);
const withSuffix = (suffix: string) => everyStory.filter((s) => s.story_id.endsWith(suffix));

describe('builder story wording: the board is how you reach Ali and Kes', () => {
  it('every L3 tool-request story says file it from the Tab Board, Ali or Kes decide, View request shows send-backs', () => {
    const l3 = withSuffix(STEP_SUFFIX.tool_request);
    expect(l3.length).toBeGreaterThan(0);
    for (const s of l3) {
      expect(s.body).toContain('Tab Board');
      expect(s.body).toContain('Ali or Kes decide it');
      expect(s.body).toContain('**View request**');
      expect(s.body).not.toMatch(/or an admin decides/);
    }
  });

  it('the L0 scope-sheet and ask-for-a-screen stories say to file from the board', () => {
    for (const id of ['L0-SCOPE-SHEET', 'L0-ASK-FOR-A-SCREEN']) {
      const stories = everyStory.filter((s) => s.story_id.endsWith(id));
      expect(stories.length).toBeGreaterThan(0);
      for (const s of stories) expect(s.body).toContain('Ask for a tool or a change');
    }
  });

  it('a filed tool request tells the builder their answer shows on the board', () => {
    const step = nextStep({ domain_key: 'admissions', title: 'Lead lookup', product_state: 'in_app', proven_by_hand_at: new Date('2026-11-18T12:00:00Z'), matched_feature_key: null },
      { screen_status: null, tool_status: 'submitted' }, 3, 0);
    expect(step.stage).toBe('tool_requested');
    expect(step.action).toContain('Tab Board');
    expect(step.blocked_reason).toContain('Ali or Kes');
    expect(stageFor('tool_requested').meaning).toContain('Tab Board');
  });
});
