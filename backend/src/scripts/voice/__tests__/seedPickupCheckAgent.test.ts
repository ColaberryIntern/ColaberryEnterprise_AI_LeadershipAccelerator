import { VersionContentSchema } from '../../../services/voice/profiles/versionContent';
import type { CreateAgentDeps } from '../../../services/voice/studio/agentCreate';
import { ACTOR, runSeed } from '../seedPickupCheckAgent';

/** FJ3: the seed writes one agent and one draft, never more, and never touches another agent's key. */
function fake(existing?: { name: string; brand_slug: string; direction: string }) {
  let profile = existing ? { id: 'p-old', ...existing } : null;
  const drafts: Array<{ id: string; author: string; raw: string }> = [];
  const d = {
    findProfileByKey: async () => profile,
    versionCount: async () => drafts.length,
    ensureProfile: async (p: { name: string; brandSlug: string; direction: string }) => { profile = { id: 'p-new', name: p.name, brand_slug: p.brandSlug, direction: p.direction }; return { profile, created: true }; },
    createDraftVersion: async (_p: string, raw: unknown, author: string) => {
      expect(VersionContentSchema.safeParse(raw).success).toBe(true);
      const same = drafts.find((v) => v.raw === JSON.stringify(raw));
      if (same) return { version: same, created: false };
      drafts.push({ id: `v-${drafts.length + 1}`, author, raw: JSON.stringify(raw) });
      return { version: drafts[drafts.length - 1], created: true };
    },
  } as unknown as CreateAgentDeps;
  return { d, drafts };
}

it('creates the agent with one draft, and a second run (either mode) writes nothing', async () => {
  const f = fake();
  expect(await runSeed([], f.d)).toMatchObject({ code: 0, out: { action: 'seed', versionId: 'v-1', draftCreated: true } });
  expect(f.drafts[0].author).toBe(ACTOR);
  expect(await runSeed([], f.d)).toMatchObject({ code: 0, out: { draftCreated: false } });
  expect(await runSeed(['--new-draft'], f.d)).toMatchObject({ code: 0, out: { action: 'new_draft', draftCreated: false } });
  expect(f.drafts).toHaveLength(1);
});

it('refuses a key held by another agent, and --new-draft before the agent exists', async () => {
  const taken = fake({ name: 'Someone else', brand_slug: 'colaberry', direction: 'outbound' });
  expect((await runSeed([], taken.d)).code).toBe(2);
  expect((await runSeed(['--new-draft'], taken.d)).code).toBe(2);
  expect(taken.drafts).toHaveLength(0);
  expect((await runSeed(['--new-draft'], fake().d)).code).toBe(2);
});
