/**
 * The seam between the intent service and Guide mode (AO9.1). The defaults are exactly the behavior before Guide mode
 * shipped: every person is in Answer mode, the agent is on, and nothing is pushed to a screen. boot/admissionsOpsBoot.ts
 * registers the real, database-backed implementations (guideState.registerGuide). Keeping this file free of model
 * imports lets the intent service (and every test that loads it with a mocked database) stay as it was.
 */
import type { Mode } from '../intentPolicy';

export type GuideEvent =
  | { type: 'navigate'; screen: string; params: Record<string, string> }
  | { type: 'annotate'; screen: string; target: string; note: string }
  | { type: 'mode'; mode: Mode; reason: string }
  | { type: 'agent'; enabled: boolean };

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
