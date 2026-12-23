jest.mock('node-cron', () => ({ __esModule: true, default: { schedule: jest.fn() } }));
jest.mock('../../cronInstrumentation', () => ({ instrumentCronJob: jest.fn((_n: string, fn: () => Promise<void>) => fn()) }));
jest.mock('../../brandContent/linkedInHealthJob', () => ({
  runBrandLinkedInHealth: jest.fn().mockResolvedValue([]),
  defaultHealthDeps: jest.fn(() => ({ marker: 'deps' })),
}));
jest.mock('../../brandContent/ideaSourcesJob', () => ({
  runBrandIdeaSources: jest.fn().mockResolvedValue({}),
  defaultIdeaSourcesDeps: jest.fn(() => ({ marker: 'ideas' })),
}));
jest.mock('../../brandContent/plannerJob', () => ({
  runBrandPlanner: jest.fn().mockResolvedValue({}),
  defaultPlannerDeps: jest.fn(() => ({ marker: 'planner' })),
}));
jest.mock('../../brandContent/approvalDigest', () => ({
  runApprovalDigest: jest.fn().mockResolvedValue([]),
  defaultApprovalDigestDeps: jest.fn(() => ({ marker: 'digest' })),
}));
jest.mock('../../brandContent/missedSlot', () => ({
  runMissedSlots: jest.fn().mockResolvedValue([]),
  defaultMissedDeps: jest.fn(() => ({ marker: 'missed' })),
}));
jest.mock('../../brandContent/mediaTranscripts', () => ({
  runTranscripts: jest.fn().mockResolvedValue({}),
  defaultTranscriptDeps: jest.fn(() => ({ marker: 'transcripts' })),
}));
jest.mock('../../brandContent/scorecardJob', () => ({
  runScorecard: jest.fn().mockResolvedValue([]),
  defaultScorecardDeps: jest.fn(() => ({ marker: 'scorecard' })),
}));
jest.mock('../../brandContent/gridProposalsJob', () => ({
  runGridProposals: jest.fn().mockResolvedValue({ outcome: 'disabled' }),
  defaultProposalJobDeps: jest.fn(() => ({ marker: 'proposals' })),
}));
jest.mock('../../brandContent/clipProduce', () => ({
  runClipCuts: jest.fn().mockResolvedValue({}),
  defaultProduceDeps: jest.fn(() => ({ marker: 'cuts' })),
}));
jest.mock('../../brandContent/backlogPass', () => ({
  runBacklogPass: jest.fn().mockResolvedValue({ queued: 0 }),
}));
jest.mock('../../brandContent/videoBriefs', () => ({
  runVideoBriefs: jest.fn().mockResolvedValue([]),
}));
jest.mock('../../brandContent/drafter', () => ({
  runBrandDrafter: jest.fn().mockResolvedValue({}),
  defaultDrafterDeps: jest.fn(() => ({ marker: 'drafter' })),
}));

import fs from 'fs';
import path from 'path';
import cron from 'node-cron';
import { instrumentCronJob } from '../../cronInstrumentation';
import { runBrandLinkedInHealth } from '../../brandContent/linkedInHealthJob';
import { BRAND_CONTENT_ENTRIES } from '../../agentRegistry/brandContentAgents';
import { runBrandIdeaSources } from '../../brandContent/ideaSourcesJob';
import { runBrandPlanner } from '../../brandContent/plannerJob';
import { runBrandDrafter } from '../../brandContent/drafter';
import { runBacklogPass } from '../../brandContent/backlogPass';
import { runVideoBriefs } from '../../brandContent/videoBriefs';
import { runApprovalDigest } from '../../brandContent/approvalDigest';
import { runMissedSlots } from '../../brandContent/missedSlot';
import { runTranscripts } from '../../brandContent/mediaTranscripts';
import { runClipCuts } from '../../brandContent/clipProduce';
import { runScorecard } from '../../brandContent/scorecardJob';
import { runGridProposals } from '../../brandContent/gridProposalsJob';
import {
  registerBrandContentCrons, BRAND_LINKEDIN_HEALTH_AGENT, BRAND_LINKEDIN_HEALTH_SCHEDULE,
  BRAND_IDEA_SOURCES_AGENT, BRAND_IDEA_SOURCES_SCHEDULE,
  BRAND_PLANNER_WEEKLY_AGENT, BRAND_PLANNER_WEEKLY_SCHEDULE, BRAND_PLANNER_DAILY_AGENT, BRAND_PLANNER_DAILY_SCHEDULE,
  BRAND_APPROVAL_DIGEST_AGENT, BRAND_APPROVAL_DIGEST_SCHEDULE, BRAND_MISSED_SLOT_AGENT, BRAND_MISSED_SLOT_SCHEDULE,
  BRAND_TRANSCRIPTS_AGENT, BRAND_TRANSCRIPTS_SCHEDULE, BRAND_SCORECARD_AGENT, BRAND_SCORECARD_SCHEDULE, BRAND_WHATS_WORKING_AGENT, BRAND_WHATS_WORKING_SCHEDULE,
} from '../brandContentCrons';

/** BE1.5: the LinkedIn health cron exists only while the engine's flag is on, fires 8:05 AM Central, and is pausable. */

const ON = { BRAND_CONTENT_ENGINE_ENABLED: 'true' } as NodeJS.ProcessEnv;
const settle = async () => { for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r)); };

beforeEach(() => {
  (cron.schedule as jest.Mock).mockClear();
  (runBrandLinkedInHealth as jest.Mock).mockClear();
  (runBrandIdeaSources as jest.Mock).mockClear();
  (runBrandPlanner as jest.Mock).mockClear();
  (runBrandDrafter as jest.Mock).mockClear();
  (runApprovalDigest as jest.Mock).mockClear();
  (runMissedSlots as jest.Mock).mockClear();
  (runTranscripts as jest.Mock).mockClear();
  (instrumentCronJob as jest.Mock).mockClear();
});

it('flag off: nothing is scheduled and one disabled line (surface crons) is logged', () => {
  const spy = jest.spyOn(console, 'log').mockImplementation(() => undefined);
  expect(registerBrandContentCrons({} as NodeJS.ProcessEnv)).toBe(false);
  expect(registerBrandContentCrons({ BRAND_CONTENT_ENGINE_ENABLED: 'false' } as NodeJS.ProcessEnv)).toBe(false);
  expect(cron.schedule).not.toHaveBeenCalled();
  expect(spy).toHaveBeenCalledTimes(2);
  expect(JSON.parse(spy.mock.calls[0][0])).toMatchObject({ event: 'brand_content_engine', outcome: 'disabled', context: { surface: 'crons' } });
  spy.mockRestore();
});

it('flag on: daily 8:05 AM Central, and a tick runs the health job under its registry name', async () => {
  expect(registerBrandContentCrons(ON)).toBe(true);
  expect(cron.schedule).toHaveBeenCalledTimes(9); // BE4.2 approval digest, BE4.3 missed slot, BE5.2 transcripts, BE7.3 scorecard
  const [expr, fn, opts] = (cron.schedule as jest.Mock).mock.calls[0];
  expect(expr).toBe('5 8 * * *');
  expect(expr).toBe(BRAND_LINKEDIN_HEALTH_SCHEDULE);
  expect(opts).toEqual({ timezone: 'America/Chicago' });
  fn();
  await settle();
  expect(instrumentCronJob).toHaveBeenCalledWith(BRAND_LINKEDIN_HEALTH_AGENT, expect.any(Function));
  expect(runBrandLinkedInHealth).toHaveBeenCalledWith({ marker: 'deps' });
});

it('a failing run is logged with an error class, not thrown out of the tick', async () => {
  (instrumentCronJob as jest.Mock).mockImplementationOnce(() => Promise.reject(Object.assign(new Error('db down'), { name: 'SequelizeConnectionError' })));
  const spy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
  registerBrandContentCrons(ON);
  const [, fn] = (cron.schedule as jest.Mock).mock.calls[0];
  expect(() => fn()).not.toThrow();
  await settle();
  expect(JSON.parse(spy.mock.calls[0][0])).toMatchObject({ event: 'brand_linkedin_health_cron_failed', outcome: 'failure', error_class: 'SequelizeConnectionError' });
  spy.mockRestore();
});

it('BE3.2 flag on: Tuesday 5:00 AM Central, and a tick runs the idea sources job under its registry name', async () => {
  registerBrandContentCrons(ON);
  const [expr, fn, opts] = (cron.schedule as jest.Mock).mock.calls[1];
  expect(expr).toBe('0 5 * * 2');
  expect(expr).toBe(BRAND_IDEA_SOURCES_SCHEDULE);
  expect(opts).toEqual({ timezone: 'America/Chicago' });
  fn();
  await settle();
  expect(instrumentCronJob).toHaveBeenCalledWith(BRAND_IDEA_SOURCES_AGENT, expect.any(Function));
  expect(runBrandIdeaSources).toHaveBeenCalledWith({ marker: 'ideas' });
  expect(runBrandLinkedInHealth).not.toHaveBeenCalled();
});

it('BE3.2 a failing idea sources run is logged with an error class, not thrown out of the tick', async () => {
  (instrumentCronJob as jest.Mock).mockImplementationOnce(() => Promise.reject(Object.assign(new Error('db down'), { name: 'SequelizeConnectionError' })));
  const spy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
  registerBrandContentCrons(ON);
  const [, fn] = (cron.schedule as jest.Mock).mock.calls[1];
  expect(() => fn()).not.toThrow();
  await settle();
  expect(JSON.parse(spy.mock.calls[0][0])).toMatchObject({ event: 'brand_idea_sources_cron_failed', outcome: 'failure', error_class: 'SequelizeConnectionError' });
  spy.mockRestore();
});

it.each([
  [2, '0 15 * * 5', () => BRAND_PLANNER_WEEKLY_SCHEDULE, () => BRAND_PLANNER_WEEKLY_AGENT, 'weekly', 'brand_planner_weekly_cron_failed'],
  [3, '30 5 * * *', () => BRAND_PLANNER_DAILY_SCHEDULE, () => BRAND_PLANNER_DAILY_AGENT, 'daily', 'brand_planner_daily_cron_failed'],
])('BE3.3 planner cron %#: Central schedule, the tick runs the planner in its mode, a failure is logged', async (idx, literal, schedule, agent, mode, failEvent) => {
  registerBrandContentCrons(ON);
  const [expr, fn, opts] = (cron.schedule as jest.Mock).mock.calls[idx as number];
  expect(expr).toBe(literal);
  expect(expr).toBe((schedule as () => string)());
  expect(opts).toEqual({ timezone: 'America/Chicago' });
  fn();
  await settle();
  expect(instrumentCronJob).toHaveBeenCalledWith((agent as () => string)(), expect.any(Function));
  expect(runBrandPlanner).toHaveBeenCalledWith(mode, { marker: 'planner' });
  expect(runBrandDrafter).toHaveBeenCalledWith({ marker: 'drafter' }); // BE3.4: drafts follow the plan in the same run
  expect((runBrandPlanner as jest.Mock).mock.invocationCallOrder[0]).toBeLessThan((runBrandDrafter as jest.Mock).mock.invocationCallOrder[0]);
  expect(runBrandIdeaSources).not.toHaveBeenCalled();
  expect(runBacklogPass).toHaveBeenCalledTimes(mode === 'daily' ? 1 : 0); // BE5.4: the backlog pass is the daily run's
  (runBacklogPass as jest.Mock).mockClear();
  // BE6.1: both runs end with the video briefs, in their own mode, after the drafts the briefs read their framing from
  expect(runVideoBriefs).toHaveBeenCalledWith(mode);
  const drafts = (runBrandDrafter as jest.Mock).mock.invocationCallOrder;
  expect(drafts[drafts.length - 1]).toBeLessThan((runVideoBriefs as jest.Mock).mock.invocationCallOrder[0]);
  (runVideoBriefs as jest.Mock).mockClear();

  (instrumentCronJob as jest.Mock).mockImplementationOnce(() => Promise.reject(Object.assign(new Error('db down'), { name: 'SequelizeConnectionError' })));
  const spy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
  expect(() => fn()).not.toThrow();
  await settle();
  expect(JSON.parse(spy.mock.calls[0][0])).toMatchObject({ event: failEvent, outcome: 'failure', error_class: 'SequelizeConnectionError' });
  spy.mockRestore();
});

it('the registry rows name the same agents and the byte-identical schedules', () => {
  expect(BRAND_CONTENT_ENTRIES).toHaveLength(9);
  expect(BRAND_CONTENT_ENTRIES[8]).toMatchObject({ agent_name: BRAND_WHATS_WORKING_AGENT, trigger_type: 'cron', schedule: BRAND_WHATS_WORKING_SCHEDULE });
  expect(BRAND_CONTENT_ENTRIES[7]).toMatchObject({ agent_name: BRAND_SCORECARD_AGENT, trigger_type: 'cron', schedule: BRAND_SCORECARD_SCHEDULE });
  expect(BRAND_CONTENT_ENTRIES[0]).toMatchObject({ agent_name: BRAND_LINKEDIN_HEALTH_AGENT, trigger_type: 'cron', schedule: BRAND_LINKEDIN_HEALTH_SCHEDULE });
  expect(BRAND_CONTENT_ENTRIES[1]).toMatchObject({ agent_name: BRAND_IDEA_SOURCES_AGENT, trigger_type: 'cron', schedule: BRAND_IDEA_SOURCES_SCHEDULE });
  expect(BRAND_CONTENT_ENTRIES[2]).toMatchObject({ agent_name: BRAND_PLANNER_WEEKLY_AGENT, trigger_type: 'cron', schedule: BRAND_PLANNER_WEEKLY_SCHEDULE });
  expect(BRAND_CONTENT_ENTRIES[3]).toMatchObject({ agent_name: BRAND_PLANNER_DAILY_AGENT, trigger_type: 'cron', schedule: BRAND_PLANNER_DAILY_SCHEDULE });
  expect(BRAND_CONTENT_ENTRIES[4]).toMatchObject({ agent_name: BRAND_APPROVAL_DIGEST_AGENT, trigger_type: 'cron', schedule: BRAND_APPROVAL_DIGEST_SCHEDULE });
  expect(BRAND_CONTENT_ENTRIES[5]).toMatchObject({ agent_name: BRAND_MISSED_SLOT_AGENT, trigger_type: 'cron', schedule: BRAND_MISSED_SLOT_SCHEDULE });
  expect(BRAND_CONTENT_ENTRIES[6]).toMatchObject({ agent_name: BRAND_TRANSCRIPTS_AGENT, trigger_type: 'cron', schedule: BRAND_TRANSCRIPTS_SCHEDULE });
});

it('BE7.3 scorecard cron: Monday 7:00 to 10:45 AM Central, the tick runs the job under its registry name, a failure is logged', async () => {
  registerBrandContentCrons(ON);
  const [expr, fn, opts] = (cron.schedule as jest.Mock).mock.calls[7];
  expect(expr).toBe('*/15 7-10 * * 1');
  expect(expr).toBe(BRAND_SCORECARD_SCHEDULE);
  expect(opts).toEqual({ timezone: 'America/Chicago' });
  fn();
  await settle();
  expect(instrumentCronJob).toHaveBeenCalledWith(BRAND_SCORECARD_AGENT, expect.any(Function));
  expect(runScorecard).toHaveBeenCalledWith({ marker: 'scorecard' });

  (instrumentCronJob as jest.Mock).mockImplementationOnce(() => Promise.reject(Object.assign(new Error('db down'), { name: 'SequelizeConnectionError' })));
  const spy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
  expect(() => fn()).not.toThrow();
  await settle();
  expect(JSON.parse(spy.mock.calls[0][0])).toMatchObject({ event: 'brand_scorecard_cron_failed', outcome: 'failure', error_class: 'SequelizeConnectionError' });
  spy.mockRestore();
});

it('R5 W4 what\'s-working cron: Monday 6:00 to 10:45 AM Central, the tick runs the job under its registry name, a failure is logged', async () => {
  registerBrandContentCrons(ON);
  const [expr, fn, opts] = (cron.schedule as jest.Mock).mock.calls[8];
  expect(expr).toBe('*/15 6-10 * * 1');
  expect(expr).toBe(BRAND_WHATS_WORKING_SCHEDULE);
  expect(opts).toEqual({ timezone: 'America/Chicago' });
  fn();
  await settle();
  expect(instrumentCronJob).toHaveBeenCalledWith(BRAND_WHATS_WORKING_AGENT, expect.any(Function));
  expect(runGridProposals).toHaveBeenCalledWith({ marker: 'proposals' });

  (instrumentCronJob as jest.Mock).mockImplementationOnce(() => Promise.reject(Object.assign(new Error('db down'), { name: 'SequelizeConnectionError' })));
  const spy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
  expect(() => fn()).not.toThrow();
  await settle();
  expect(JSON.parse(spy.mock.calls[0][0])).toMatchObject({ event: 'brand_whats_working_cron_failed', outcome: 'failure', error_class: 'SequelizeConnectionError' });
  spy.mockRestore();
});

it('BE4.3 missed-slot cron: every 5 minutes Central, the tick runs the job under its registry name, a failure is logged', async () => {
  registerBrandContentCrons(ON);
  const [expr, fn, opts] = (cron.schedule as jest.Mock).mock.calls[5];
  expect(expr).toBe('*/5 * * * *');
  expect(expr).toBe(BRAND_MISSED_SLOT_SCHEDULE);
  expect(opts).toEqual({ timezone: 'America/Chicago' });
  fn();
  await settle();
  expect(instrumentCronJob).toHaveBeenCalledWith(BRAND_MISSED_SLOT_AGENT, expect.any(Function));
  expect(runMissedSlots).toHaveBeenCalledWith({ marker: 'missed' });
  expect(runApprovalDigest).not.toHaveBeenCalled();

  (instrumentCronJob as jest.Mock).mockImplementationOnce(() => Promise.reject(Object.assign(new Error('db down'), { name: 'SequelizeConnectionError' })));
  const spy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
  expect(() => fn()).not.toThrow();
  await settle();
  expect(JSON.parse(spy.mock.calls[0][0])).toMatchObject({ event: 'brand_missed_slot_cron_failed', outcome: 'failure', error_class: 'SequelizeConnectionError' });
  spy.mockRestore();
});

it('BE4.2 digest cron: every 15 minutes Central, the tick runs the digest under its registry name, a failure is logged', async () => {
  registerBrandContentCrons(ON);
  expect(cron.schedule).toHaveBeenCalledTimes(9);
  const [expr, fn, opts] = (cron.schedule as jest.Mock).mock.calls[4];
  expect(expr).toBe('*/15 * * * *');
  expect(expr).toBe(BRAND_APPROVAL_DIGEST_SCHEDULE);
  expect(opts).toEqual({ timezone: 'America/Chicago' });
  fn();
  await settle();
  expect(instrumentCronJob).toHaveBeenCalledWith(BRAND_APPROVAL_DIGEST_AGENT, expect.any(Function));
  expect(runApprovalDigest).toHaveBeenCalledWith({ marker: 'digest' });
  expect(runBrandPlanner).not.toHaveBeenCalled();

  (instrumentCronJob as jest.Mock).mockImplementationOnce(() => Promise.reject(Object.assign(new Error('db down'), { name: 'SequelizeConnectionError' })));
  const spy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
  expect(() => fn()).not.toThrow();
  await settle();
  expect(JSON.parse(spy.mock.calls[0][0])).toMatchObject({ event: 'brand_approval_digest_cron_failed', outcome: 'failure', error_class: 'SequelizeConnectionError' });
  spy.mockRestore();
});

it('the scheduler registers it with one void import as the LAST line of start, and the seed spreads the row', () => {
  const src = (f: string) => fs.readFileSync(path.join(__dirname, '..', '..', f), 'utf8').replace(/\r\n/g, '\n');
  expect(src('schedulerService.ts')).toContain(
    "  void import('./scheduling/marketplaceContentPurgeCrons').then((m) => m.registerMarketplaceContentPurgeCrons());\n"
    + "  void import('./scheduling/brandContentCrons').then((m) => m.registerBrandContentCrons()); // BE1.5: Brand Content Engine (only while its flag is on)\n}",
  );
  expect(src('agentRegistrySeed.ts')).toContain('...BRAND_CONTENT_ENTRIES,');
});

it('BE5.2 transcripts cron: every 10 minutes Central, the tick runs the transcript job under its registry name, a failure is logged', async () => {
  registerBrandContentCrons(ON);
  const [expr, fn, opts] = (cron.schedule as jest.Mock).mock.calls[6];
  expect(expr).toBe('*/10 * * * *');
  expect(expr).toBe(BRAND_TRANSCRIPTS_SCHEDULE);
  expect(opts).toEqual({ timezone: 'America/Chicago' });
  fn();
  await settle();
  expect(instrumentCronJob).toHaveBeenCalledWith(BRAND_TRANSCRIPTS_AGENT, expect.any(Function));
  expect(runTranscripts).toHaveBeenCalledWith({ marker: 'transcripts' });
  // BE5.3: the clip cutter runs in the same tick, after the transcripts.
  expect(runClipCuts).toHaveBeenCalledWith({ marker: 'cuts' });
  expect((runTranscripts as jest.Mock).mock.invocationCallOrder[0]).toBeLessThan((runClipCuts as jest.Mock).mock.invocationCallOrder[0]);
  expect(runMissedSlots).not.toHaveBeenCalled();

  (instrumentCronJob as jest.Mock).mockImplementationOnce(() => Promise.reject(Object.assign(new Error('db down'), { name: 'SequelizeConnectionError' })));
  const spy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
  expect(() => fn()).not.toThrow();
  await settle();
  expect(JSON.parse(spy.mock.calls[0][0])).toMatchObject({ event: 'brand_transcripts_cron_failed', outcome: 'failure', error_class: 'SequelizeConnectionError' });
  spy.mockRestore();
});

it('BE5.4: the daily tick plans, runs the backlog pass, plans again only when it queued clips, then drafts', async () => {
  registerBrandContentCrons(ON);
  const [, fn] = (cron.schedule as jest.Mock).mock.calls[3];
  (runBrandPlanner as jest.Mock).mockClear();
  (runBacklogPass as jest.Mock).mockClear().mockResolvedValueOnce({ queued: 2 });
  fn();
  await settle();
  expect(runBrandPlanner).toHaveBeenCalledTimes(2);
  const order = (m: unknown) => (m as jest.Mock).mock.invocationCallOrder;
  expect(order(runBrandPlanner)[0]).toBeLessThan(order(runBacklogPass)[0]);
  expect(order(runBacklogPass)[0]).toBeLessThan(order(runBrandPlanner)[1]);
  expect(order(runBrandPlanner)[1]).toBeLessThan(order(runBrandDrafter)[order(runBrandDrafter).length - 1]);
  (runBrandPlanner as jest.Mock).mockClear();
  fn();
  await settle();
  expect(runBrandPlanner).toHaveBeenCalledTimes(1); // nothing queued: one plan
});

