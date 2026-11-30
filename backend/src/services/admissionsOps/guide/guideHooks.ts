/**
 * The seam between the intent service and Guide mode (AO9.1). The defaults are exactly the behavior before Guide mode
 * shipped: every person is in Answer mode, the agent is on, and nothing is pushed to a screen. boot/admissionsOpsBoot.ts
 * registers the real, database-backed implementations (guideState.registerGuide). Keeping this file free of model
 * imports lets the intent service (and every test that loads it with a mocked database) stay as it was.
 */
import { z } from 'zod';
import type { Mode } from '../intentPolicy';

/** What the Guide stream carries (one JSON object per SSE data line). The type is derived from this schema, so the
 *  integration guide (generated from it) cannot drift from what is sent. */
export const GuideEventSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('navigate'), screen: z.string(), params: z.record(z.string(), z.string()) }).strict(),
  z.object({ type: z.literal('annotate'), screen: z.string(), target: z.string(), note: z.string() }).strict(),
  z.object({ type: z.literal('mode'), mode: z.enum(['answer', 'guide', 'operate']), reason: z.string() }).strict(),
  z.object({ type: z.literal('agent'), enabled: z.boolean() }).strict(),
]);
export type GuideEvent = z.infer<typeof GuideEventSchema>;

export interface GuideHooks {
  modeFor(person: string): Promise<Mode>;
  agentEnabled(): Promise<boolean>;
  publish(person: string, event: GuideEvent): void;
  publishAll(event: GuideEvent): void;
}

const DEFAULTS: GuideHooks = { modeFor: async () => 'answer', agentEnabled: async () => true, publish: () => undefined, publishAll: () => undefined };
let current: GuideHooks = DEFAULTS;

export const guide = (): GuideHooks => current;
export function registerGuideHooks(h: GuideHooks): void { current = h; }
/** Test seam. */
export function resetGuideHooks(): void { current = DEFAULTS; }
