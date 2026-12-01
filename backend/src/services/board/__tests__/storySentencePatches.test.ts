import { planForAllDomains } from '../../agentDomain/agentDomainStoryTemplates';
import { proposalReadinessTaskColumns } from '../../sbp/proposalReadinessStories';
import { patchText } from '../storySentencePatches';

/**
 * TB3.1/TB3.2 round trip (CC-20261130-u0st): take what the generators produce NOW, rebuild what they produced BEFORE
 * this change (the old sentences, written out literally from origin/main), and prove the patch turns old into new
 * byte for byte. Then: patching new changes nothing (idempotent), and a hand-edited sentence is left alone.
 */
const stories = planForAllDomains().flatMap((p) => p.stories);
const L3_NEW = /\*\*How to file it\.\*\* From your Tab Board: [^\n]*?\(([^()]+) owns the domain and sees it too\.\)/;
const l3Old = (domain: string, owner: string) => '**How to file it.** Open the Change Requests page in the admin and file one against '
  + `\`${domain}\`, the domain you own. It posts to \`POST /api/admin/agent-domain-change-requests-mine\`. `
  + `${owner} or an admin decides it at \`POST /api/admin/agent-domain-change-requests/:id/decide\`. You cannot decide your own.`;

describe('builder stories: old generator text patches to new generator text exactly', () => {
  it('every L3 story', () => {
    const l3 = stories.filter((s) => L3_NEW.test(s.body));
    expect(l3.length).toBeGreaterThan(5);
    for (const s of l3) {
      const [para, owner] = s.body.match(L3_NEW)!;
      const domain = para.match(/filed against `([^`]+)`/)![1];
      const old = s.body.replace(para, l3Old(domain, owner));
      expect(old).not.toBe(s.body);
      const out = patchText('narrative', old);
      expect(out.text).toBe(s.body);
      expect(out.applied).toContain('L3-how-to-file');
      expect(patchText('narrative', s.body).applied).toEqual([]); // idempotent
    }
  });

  it('the L0 scope-sheet and ask-for-a-screen stories', () => {
    const paras: Array<[string, string]> = [
      ['L0-SCOPE-SHEET', '\n\nWhen it is written, file it from your Tab Board (Enterprise tab, **Ask for a tool or a change**) so the hand-off is recorded on the request instead of in an email.'],
      ['L0-ASK-FOR-A-SCREEN', '\n\nFile it from your Tab Board (Enterprise tab, **Ask for a tool or a change**, as a change) and put the request id in your 20-what-is-missing.md. **View request** shows where it stands.'],
    ];
    for (const [id, para] of paras) {
      const hits = stories.filter((s) => s.story_id.endsWith(id));
      expect(hits.length).toBeGreaterThan(0);
      for (const s of hits) {
        expect(s.body).toContain(para);
        const old = s.body.replace(para, '');
        expect(patchText('narrative', old).text).toBe(s.body);
      }
    }
  });

  it('a hand-edited L3 sentence is left alone; null text stays null', () => {
    const edited = l3Old('admissions', 'Taiwo').replace('You cannot decide your own.', 'You cannot decide your own (Taiwo asked us to add this).');
    expect(patchText('narrative', edited).text).toBe(edited.replace(/\*\*How to file it[\s\S]*$/, (m) => m)); // no L3 match
    expect(patchText('narrative', edited).applied).not.toContain('L3-how-to-file');
    expect(patchText('build', null)).toEqual({ text: null, applied: [] });
  });
});

describe('gov proposal stories: P4, P6, P8 build text', () => {
  const cols = proposalReadinessTaskColumns({ project_name: 'Herriman Work Orders' } as never);
  const olds: Record<string, [string, string]> = {
    'STORY-P4': ['Answer the needs you can from your Tab Board (Enterprise tab, Answer a need). Needs routed to Sharath reach him as one collection form from the board, and his answers come back into Needs you, so you never re-type them; anything only Ali or Kes can give is answered from the need itself, never by personal email.', 'Route each open need to Sharath (via the collection form) or Ali.'],
    'STORY-P6': ['Record who signed off, with the document\'s accept / request changes.', 'Record who signed off.'],
    'STORY-P8': ['", attach the receipt reference; Ali marks the pursuit submitted (a full-admin action) with the real submission date.', '", mark the pursuit submitted with the real submission date.'],
  };
  it('old build text patches to the new build text exactly, once', () => {
    for (const [id, [now, before]] of Object.entries(olds)) {
      const row = cols.find((c) => c.story_id === id)!;
      expect(row.build).toContain(now);
      const old = row.build.replace(now, before);
      const out = patchText('build', old);
      expect(out.text).toBe(row.build);
      expect(patchText('build', row.build).applied).toEqual([]);
    }
  });
  it('acceptance (what interns are verified against) is unchanged for P8', () => {
    expect(cols.find((c) => c.story_id === 'STORY-P8')!.acceptance[0]).toMatch(/When I mark the pursuit submitted/);
  });
});
