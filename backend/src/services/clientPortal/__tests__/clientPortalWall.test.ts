/**
 * EP1.1 THE WALL. A client read can only return its own company's client-visible rows:
 *  1. clientRead / clientFindOne always send org_id + client_visible = true, and the caller cannot
 *     override either (proved against an in-memory table with an internal and a foreign row);
 *  2. no client-facing service in services/clientPortal queries a model directly (source scan), so
 *     every client read has to go through (1).
 */
import fs from 'fs';
import path from 'path';
import type { Model, ModelStatic } from 'sequelize';
import { clientRead, clientFindOne, staffRead } from '../clientPortalReads';

type Row = Record<string, unknown>;
const ROWS: Row[] = [
  { id: 1, org_id: 'A', client_visible: true, title: 'visible' },
  { id: 2, org_id: 'A', client_visible: false, title: 'internal' },
  { id: 3, org_id: 'B', client_visible: true, title: 'other company' },
];
const matches = (r: Row, where: Row) => Object.entries(where).every(([k, v]) => r[k] === v);
const table = {
  findAll: jest.fn(async ({ where }: { where: Row }) => ROWS.filter((r) => matches(r, where))),
  findOne: jest.fn(async ({ where }: { where: Row }) => ROWS.find((r) => matches(r, where)) || null),
} as unknown as ModelStatic<Model>;
const ids = (rows: unknown[]) => (rows as Row[]).map((r) => r.id);

describe('the wall', () => {
  it('a client read returns only its company\'s client-visible rows', async () => {
    expect(ids(await clientRead(table, 'A'))).toEqual([1]);
    expect(ids(await clientRead(table, 'B'))).toEqual([3]);
  });

  it('the caller cannot widen it: org_id and client_visible in `where` are overwritten', async () => {
    expect(ids(await clientRead(table, 'A', { client_visible: false }))).toEqual([1]);
    expect(ids(await clientRead(table, 'A', { org_id: 'B' }))).toEqual([1]);
    expect(await clientFindOne(table, 'A', { id: 2 })).toBeNull();
    expect(await clientFindOne(table, 'A', { id: 3 })).toBeNull();
    expect((await clientFindOne(table, 'A', { id: 1 }) as unknown as Row).title).toBe('visible');
  });

  it('staff reads are company-scoped but see internal rows', async () => {
    expect(ids(await staffRead(table, 'A'))).toEqual([1, 2]);
    expect(ids(await staffRead(table, 'A', { org_id: 'B' }))).toEqual([1, 2]);
  });

  it('no client-facing service queries a model directly', () => {
    const dir = path.join(__dirname, '..');
    // The only files allowed to call the models: the wall itself, the access check and switch
    // (which read the company's own membership and switch rows, never content), and staff-only services.
    // clientPortalFiles.ts (EP1.5) is the file WRITER: its only reads are the company's own usage totals and
    // the duplicate check, both keyed on the session company; client listing and download go through the wall.
    // clientPortalMeetings.ts (EP1.6) is the meeting WRITER: it reads only the company's own meeting by id (with org_id and
    // client_visible in the where) to reschedule it; the client's meeting list goes through the wall (clientMeetingsView.ts).
    // clientTeamWrites.ts (EP1.7) only WRITES (invite role row, access request) for the session company; its one read is the
    // company's own access request by its idempotency key.
    // clientTrainingWrites.ts (EP3.2) only WRITES a training invite for the session company; under a per-company lock it reads
    // that company's own roster emails, seat count and sent invites to decide sent vs pending.
    // clientIssueWrites.ts (EP2.5) only WRITES a report for the session company; its one direct read is that company's own
    // report by its idempotency key, to return the first one on a replay.
    // clientProposalWrites.ts (EP2.2) only WRITES (question, acceptance) for the session company after reading the proposal
    // through the wall; its one direct read is that company's own acceptance row by proposal id, to return the one that stands.
    // clientDiscoveryWrites.ts (EP2.1) only WRITES (answer upsert, section hand-off) for the session company, after reading the
    // section and its questionnaire through the wall (clientFindOne); the client's questionnaire screen reads through the wall.
    const ALLOWED = new Set(['clientPortalReads.ts', 'clientPortalAccess.ts', 'clientPortalSwitch.ts', 'clientPortalFiles.ts', 'clientPortalMeetings.ts', 'clientTeamWrites.ts', 'clientDiscoveryWrites.ts', 'clientProposalWrites.ts', 'clientIssueWrites.ts', 'clientTrainingWrites.ts']);
    const files = fs.readdirSync(dir).filter((f) => f.endsWith('.ts') && !ALLOWED.has(f) && !f.startsWith('staff'));
    for (const f of files) {
      const src = fs.readFileSync(path.join(dir, f), 'utf8');
      expect({ file: f, direct: /\.(findAll|findOne|findByPk|count|query)\(|\bsequelize\.|config\/database/.test(src) }).toEqual({ file: f, direct: false });
    }
  });

  it('EP2.2: internal negotiation notes are named only by staff code, never by any client-facing file', () => {
    const dir = path.join(__dirname, '..');
    const clientFacing = fs.readdirSync(dir).filter((f) => f.endsWith('.ts') && !f.startsWith('staff'));
    expect(clientFacing.length).toBeGreaterThan(10);
    for (const f of clientFacing) {
      const src = fs.readFileSync(path.join(dir, f), 'utf8');
      expect({ file: f, namesNotes: /ClientProposalNote|client_proposal_notes/.test(src) }).toEqual({ file: f, namesNotes: false });
    }
    // The client routes too: nothing under routes/ outside admin/ may reach the notes.
    const routes = path.join(__dirname, '../../../routes');
    for (const f of fs.readdirSync(routes).filter((x) => /^clientPortal.*\.ts$/.test(x))) {
      expect({ file: f, namesNotes: /ClientProposalNote|client_proposal_notes|addInternalNote/.test(fs.readFileSync(path.join(routes, f), 'utf8')) }).toEqual({ file: f, namesNotes: false });
    }
  });
});
