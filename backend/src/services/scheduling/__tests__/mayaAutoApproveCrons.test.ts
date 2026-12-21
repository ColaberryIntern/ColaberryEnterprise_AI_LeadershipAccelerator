import fs from 'fs';
import path from 'path';
import { MAYA_AUTO_APPROVE_AGENT, MAYA_AUTO_APPROVE_SCHEDULE } from '../mayaAutoApproveCrons';
import { GROWTH_JOURNEY_AGENT_ENTRIES } from '../../agentRegistry/growthJourneyAgents';

/**
 * The Explorer auto-approval timer, its registry row and the generated timer scan must agree,
 * or Admin > Agents pauses a name the timer never reports under.
 */
const SRC = path.join(__dirname, '..', '..', '..');
const read = (rel: string) => fs.readFileSync(path.join(SRC, rel), 'utf8');

describe('Explorer auto-approval cron', () => {
  const cronSource = read('services/scheduling/mayaAutoApproveCrons.ts');

  it('runs every 5 minutes inside the 8:00 to 19:00 Central send window', () => {
    expect(MAYA_AUTO_APPROVE_SCHEDULE).toBe('*/5 8-18 * * *');
    expect(cronSource).toContain(`cron.schedule('${MAYA_AUTO_APPROVE_SCHEDULE}'`);
    expect(cronSource).toContain("timezone: 'America/Chicago'");
  });

  it('reports under its registry name, and the registry row has the same schedule', () => {
    expect(cronSource).toContain(`instrumentCronJob('${MAYA_AUTO_APPROVE_AGENT}'`);
    const row = GROWTH_JOURNEY_AGENT_ENTRIES.find((e) => e.agent_name === MAYA_AUTO_APPROVE_AGENT);
    expect(row).toMatchObject({ schedule: MAYA_AUTO_APPROVE_SCHEDULE, category: 'outbound', trigger_type: 'cron' });
  });

  it('is in the generated timer scan', () => {
    expect(read('data/platformOperations/timerScan.ts'))
      .toMatch(/mayaAutoApproveCrons\.ts", line: \d+, kind: "cron", schedule: "\*\/5 8-18 \* \* \*", reportsAs: "MayaExplorerAutoApprove"/);
  });

  it('is registered by the scheduler', () => {
    expect(read('services/schedulerService.ts')).toMatch(/import\('\.\/scheduling\/mayaAutoApproveCrons'\)\.then\(\(m\) => m\.registerMayaAutoApproveCrons\(\)\)/);
  });
});
