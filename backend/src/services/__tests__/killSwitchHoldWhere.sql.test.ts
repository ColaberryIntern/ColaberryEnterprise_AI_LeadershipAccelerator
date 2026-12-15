/**
 * Stop-guard R3 (X5): the two "not held" filters compile to the SQL we rely on.
 * Generated offline by Sequelize's postgres query generator (no connection is opened).
 *
 * publishing_jobs.policy_snapshot is NOT NULL, so NOT(@>) is never NULL there.
 * skool_responses.metadata is nullable, so its filter must also admit a NULL metadata
 * (otherwise NOT(NULL @> ...) = NULL would silently drop every unmarked row with null metadata).
 */
jest.mock('../../models', () => ({ ContentItem: {}, PlatformDeliveryEvent: {}, PublishingJob: {} }));

import { Sequelize, DataTypes, Op } from 'sequelize';
import { NOT_HELD_WHERE } from '../publishing/publishingHold';
import { notHeldWhere } from '../agents/skool/skoolPostingHold';

const s = new Sequelize('postgres://u:p@127.0.0.1:1/none', { logging: false });
const Jobs = s.define('publishing_jobs', { policy_snapshot: DataTypes.JSONB, state: DataTypes.STRING }, { tableName: 'publishing_jobs' });
const Skool = s.define('skool_responses', { metadata: DataTypes.JSONB, post_status: DataTypes.STRING }, { tableName: 'skool_responses' });
const qg = (s.getQueryInterface() as unknown as { queryGenerator: { selectQuery: (t: string, o: object, m: unknown) => string } }).queryGenerator;

afterAll(async () => { await s.close(); });

it('publishing: excludes rows whose policy_snapshot contains kill_switch_hold=true', () => {
  const sql = qg.selectQuery('publishing_jobs', { where: { [Op.and]: [{ state: 'pending' }, NOT_HELD_WHERE] } }, Jobs);
  expect(sql).toContain(`NOT ("publishing_jobs"."policy_snapshot" @> '{"kill_switch_hold":true}')`);
  expect(sql).toContain(`"state" = 'pending'`);
});

it('skool: admits NULL metadata OR metadata without the marker', () => {
  const sql = qg.selectQuery('skool_responses', { where: { post_status: 'approved', ...notHeldWhere() } }, Skool);
  expect(sql).toMatch(/"metadata" IS NULL OR NOT \("skool_responses"\."metadata" @> '\{"kill_switch_hold":true\}'\)/);
  expect(sql).toContain(`"post_status" = 'approved'`);
});
