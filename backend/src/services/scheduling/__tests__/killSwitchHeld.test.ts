/**
 * Stop guard R2 (trace 2.8): a row held by the kill switch counts as "already queued", so no
 * duplicate is ever created next to it. Behavior against Postgres is in
 * killSwitchQueueHold.integration.test.ts; this pins the predicate and that the three duplicate
 * guards (enrollment, queue rebuild, watchdog stall check) and the re-enroll cancel use it.
 */
import fs from 'fs';
import path from 'path';
import { Op } from 'sequelize';
import { HELD_ROW_WHERE, QUEUED_OR_HELD_WHERE, HELD_ROW_SQL } from '../killSwitchHeld';

const SERVICES = path.join(__dirname, '..', '..');
const read = (f: string) => fs.readFileSync(path.join(SERVICES, f), 'utf8');

describe('the predicate', () => {
  it('pending, processing, or paused WITH blocked_reason kill_switch (a person\'s pause is not held)', () => {
    expect(QUEUED_OR_HELD_WHERE).toEqual({
      [Op.or]: [{ status: { [Op.in]: ['pending', 'processing'] } }, { status: 'paused', metadata: { blocked_reason: 'kill_switch' } }],
    });
    expect(HELD_ROW_WHERE).toEqual({ status: 'paused', metadata: { blocked_reason: 'kill_switch' } });
    expect(HELD_ROW_SQL).toBe("status = 'paused' AND metadata->>'blocked_reason' = 'kill_switch'");
  });
});

describe('people\'s own messages are not touched by the queue hold', () => {
  it('only the campaign queue processor and the restore path import the hold module', () => {
    const walk = (dir: string, out: string[] = []): string[] => {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, e.name);
        if (e.isDirectory()) { if (e.name !== '__tests__' && e.name !== 'node_modules') walk(full, out); } else if (e.name.endsWith('.ts')) out.push(full);
      }
      return out;
    };
    const src = path.join(SERVICES, '..');
    const importers = walk(src)
      .filter((f) => /from '[./]*(scheduling\/)?killSwitchQueueHold'/.test(fs.readFileSync(f, 'utf8')))
      .map((f) => path.relative(src, f).split(path.sep).join('/'))
      .sort();
    expect(importers).toEqual([
      'services/killSwitchRestore.ts',
      'services/schedulerService.ts',
      'services/scheduling/killSwitchRestoreRows.ts',
    ].sort());
  });
});

describe('the duplicate guards use it', () => {
  it.each([
    ['sequenceService.ts', /lead_id: leadId,\s*sequence_id: sequenceId,\s*\.\.\.QUEUED_OR_HELD_WHERE/],
    ['campaignRecoveryService.ts', /campaign_id: campaignId,\s*\.\.\.QUEUED_OR_HELD_WHERE/],
    ['campaignWatchdogService.ts', /campaign_id: campaign\.id,\s*\.\.\.QUEUED_OR_HELD_WHERE/],
  ])('%s', (file, pattern) => {
    expect(read(file)).toMatch(pattern);
  });

  it('a (re-)enrollment cancels the held row of the same lead+sequence instead of sitting beside it', () => {
    expect(read('sequenceService.ts')).toMatch(
      /\{ lead_id: leadId, sequence_id: sequenceId, \.\.\.HELD_ROW_WHERE \},\s*'sequence_reenrolled',\s*\{ statuses: \['paused'\] \}/,
    );
  });
});
