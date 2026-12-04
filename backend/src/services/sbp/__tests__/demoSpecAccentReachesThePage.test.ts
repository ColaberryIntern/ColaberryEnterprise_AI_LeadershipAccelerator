/**
 * The one design lever this engine has must actually REACH the page.
 *
 * `boot()` in the engine reads `SPEC.app.accent` and sets `--accent` from it, the scaffold writes
 * one, and the platform build prompt instructs the agent to set one. Three producers, one consumer.
 * This test exists because the contract in between is a CLOSED Zod object: if `accent` is not
 * declared there, Zod strips it, the store persists the PARSED spec, and every published demo
 * renders in the engine default no matter what the business chose. That failure is invisible from
 * the student's folder, where the spec is read straight off disk and the colour is correct.
 */
import { DemoSpecSchema } from '../demoSpec/contract';

const spec = () => ({
  schema_version: 2 as const,
  environment: 'demo' as const,
  app: {
    name: 'Coverage',
    descriptor: 'Fills open shifts.',
    accent: '#C20E1E',
    persona: { name: 'Dana', role: 'Operator' },
  },
  events: [],
  screens: {},
  entities: {},
  nav: [],
});

describe('the accent survives the contract', () => {
  it('keeps app.accent on the parsed spec, which is what gets persisted and served', () => {
    const parsed = DemoSpecSchema.parse(spec());
    expect((parsed.app as Record<string, unknown>).accent).toBe('#C20E1E');
  });
});
