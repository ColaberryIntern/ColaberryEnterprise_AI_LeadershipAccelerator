/**
 * Two behaviours deckGuard.test.ts cannot observe, because they are not in the decision:
 * that the hash is actually persisted on the way past, and that Rebuild from the plan
 * reaches saveDeck with `force`. The second is the hole an earlier draft of this work had:
 * `force` was going to be applied at the startDeck call site, where it could never fire,
 * because the rewrite path does not call saveDeck itself.
 *
 * The database is mocked rather than gated. The repo's other deckService suite requires
 * DATABASE_URL and skips silently without it, which reads as a pass.
 */
import { hashDeckHtml } from '../deckGuard';
import { sampleBlueprint } from './sampleBlueprint';

const STUDIO = '<meta name="generator" content="weekly-live-studio">';

const queries: { sql: string; replacements: Record<string, unknown> }[] = [];
let storedKit: Record<string, unknown> | null = null;

// A real Sequelize instance, never connected: the service pulls in models that call
// Model.init against it, which a plain object cannot satisfy. Construction opens no
// socket, and every query is intercepted below, so nothing reaches a database.
jest.mock('../../../../config/database', () => {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { Sequelize } = require('sequelize');
  const sequelize = new Sequelize({ dialect: 'postgres', logging: false });
  sequelize.transaction = ((cb: (t: unknown) => unknown) => cb({})) as never;
  sequelize.query = ((sql: string, opts: { replacements?: Record<string, unknown> } = {}) => {
    queries.push({ sql, replacements: opts.replacements || {} });
    if (/^SELECT title/.test(sql)) return Promise.resolve([{ title: 'A Class (Week 8)', session_date: '2026-12-07', kit: storedKit }]);
    return Promise.resolve([]);
  }) as never;
  return { sequelize };
});

jest.mock('../../plans/planStore', () => ({
  getPlan: () => Promise.resolve({ status: 'chosen', chosen_topic_id: 'topic-1', live_session_id: 'session-1', session_origin: 'created', inputs: {} }),
}));

const claimWriter = jest.fn(() => Promise.resolve(7));
jest.mock('../blueprintStore', () => ({
  getBlueprint: () => Promise.resolve({ status: 'ready', blueprint: sampleBlueprint(), stale: false, error: null, problems: [] }),
  claimWriter: () => claimWriter(),
  finishWriter: () => Promise.resolve(true),
}));

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { saveDeck, startDeck, DeckError } = require('../deckService') as typeof import('../deckService');

const savedKit = () => {
  const update = queries.filter((q) => /^UPDATE live_sessions/.test(q.sql)).pop();
  return update ? (JSON.parse(String(update.replacements.kit)) as { customDeck: { html: string; htmlSha256?: string } }) : null;
};

beforeEach(() => { queries.length = 0; storedKit = null; claimWriter.mockClear(); });

describe('saveDeck records the hash of what it wrote', () => {
  it('persists htmlSha256 alongside the html, matching that html', async () => {
    await saveDeck('plan-1');
    const kit = savedKit()!;
    expect(kit.customDeck.htmlSha256).toHaveLength(64);
    expect(kit.customDeck.htmlSha256).toBe(hashDeckHtml(kit.customDeck.html));
  });

  it('a second save over its own output is allowed and keeps the hash true', async () => {
    await saveDeck('plan-1');
    const first = savedKit()!.customDeck;
    storedKit = { customDeck: { html: first.html, guideHtml: null, htmlSha256: first.htmlSha256 } };
    await saveDeck('plan-1');
    const second = savedKit()!.customDeck;
    expect(second.htmlSha256).toBe(hashDeckHtml(second.html));
  });
});

describe('saveDeck refuses a deck edited since Studio wrote it', () => {
  it('throws 409 hand_edited_deck when the stored html no longer matches its hash', async () => {
    const original = `<html><head>${STUDIO}</head><body>original</body></html>`;
    storedKit = { customDeck: { html: original.replace('original', 'hand edited'), guideHtml: null, htmlSha256: hashDeckHtml(original) } };
    await expect(saveDeck('plan-1')).rejects.toMatchObject({ status: 409, code: 'hand_edited_deck' });
    expect(savedKit()).toBeNull();  // and it wrote nothing
  });

  it('still refuses a deck Studio did not build at all, by the older rule', async () => {
    storedKit = { customDeck: { html: '<html><body>somebody else\'s deck</body></html>', guideHtml: null } };
    await expect(saveDeck('plan-1')).rejects.toMatchObject({ status: 409, code: 'foreign_deck' });
  });

  it('force writes over it, which is what Rebuild from the plan does', async () => {
    const original = `<html><head>${STUDIO}</head><body>original</body></html>`;
    storedKit = { customDeck: { html: original.replace('original', 'hand edited'), guideHtml: null, htmlSha256: hashDeckHtml(original) } };
    await expect(saveDeck('plan-1', { force: true })).resolves.toMatchObject({ sessionId: 'session-1' });
    expect(savedKit()!.customDeck.htmlSha256).toHaveLength(64);
  });
});

describe('startDeck threads force to the path that actually saves', () => {
  it('a rewrite passes force through the background runner, not at the call site', async () => {
    const run = jest.fn();
    await startDeck('plan-1', true, run);
    expect(run).toHaveBeenCalledTimes(1);
    // The third argument is where force has to be: this path never calls saveDeck itself,
    // so force applied at the startDeck call site could never have fired.
    expect(run.mock.calls[0][2]).toEqual({ force: true });
  });

  it('a plain save does not force, so the guard still protects it', async () => {
    const run = jest.fn();
    storedKit = null;
    await startDeck('plan-1', false, run);
    // A ready blueprint and no rewrite saves inline and never reaches the runner.
    expect(run).not.toHaveBeenCalled();
    expect(savedKit()!.customDeck.htmlSha256).toHaveLength(64);
  });
});

it('DeckError is still the error type callers match on', () => {
  expect(new DeckError(409, 'x', 'y')).toMatchObject({ status: 409, code: 'y', name: 'DeckError' });
});
