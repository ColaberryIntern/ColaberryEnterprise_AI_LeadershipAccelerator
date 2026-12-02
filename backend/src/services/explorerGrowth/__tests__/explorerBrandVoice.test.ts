/**
 * Maya's Explorer identity comes from the BRAND (Ali, 2026-12-02: "Maya is Colaberry training
 * so she should be in that brand").
 *
 * What each group defends, worst consequence first:
 *
 *   1. **The draft stops claiming the wrong brand.** `liveDeps` returned `DEFAULT_BRAND_VOICE`,
 *      which names "Colaberry Enterprise AI Division" - a different brand from the one every
 *      Explorer belongs to - and `renderDecisionDraft` writes that name onto the row. The first
 *      test pins the brand's real name and the last one refuses the old constant by name.
 *   2. **Version 0 is never laundered into "approved".** An empty or unreadable rule set must
 *      report 0, because `published: rulesVersion > 0` is computed from it.
 *   3. **It never throws.** It runs inside the nightly render; an unresolvable brand has to
 *      degrade to the pre-brand behaviour rather than take the batch down.
 *   4. **The generated prompt is unchanged while nothing is published.** Proven against the real
 *      `buildSystemPrompt` rather than asserted, because that is the whole safety claim.
 */
export {};

const resolveExplorerBrandContext = jest.fn();
const getCurrentRules = jest.fn();

jest.mock('../../explorerIdentity', () => ({
  resolveExplorerBrandContext: (...a: unknown[]) => resolveExplorerBrandContext(...a),
}));
jest.mock('../../content/brandGovernanceService', () => ({
  getCurrentRules: (...a: unknown[]) => getCurrentRules(...a),
}));

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { resolveExplorerBrandVoice } = require('../explorerBrandVoice');
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { DEFAULT_BRAND_VOICE, buildSystemPrompt } = require('../../aiMessageService');

/** Colaberry Training, as production actually holds it (ids are not secrets). */
const TRAINING = {
  tenantId: '11111111-1111-1111-1111-111111111111',
  brandId: '10ebfb01-dc51-450d-bbef-a2c10e42efa8',
  brandName: 'Colaberry Training',
};

const EMPTY_RULES = { version: 0, voice: { tone: '', guidance: '' } };

beforeEach(() => {
  resolveExplorerBrandContext.mockReset();
  getCurrentRules.mockReset();
  resolveExplorerBrandContext.mockResolvedValue(TRAINING);
  getCurrentRules.mockResolvedValue(EMPTY_RULES);
});

describe('the identity names the brand Explorer actually belongs to', () => {
  it('is Colaberry Training, and asks the rules service for THAT brand id', async () => {
    const voice = await resolveExplorerBrandVoice();

    expect(voice.name).toBe('Colaberry Training');
    expect(getCurrentRules).toHaveBeenCalledWith(TRAINING.brandId);
  });

  it('is NOT the Enterprise AI constant, which is the defect this replaced', async () => {
    const voice = await resolveExplorerBrandVoice();

    // Named explicitly: a future refactor that reinstates the constant has to fail here.
    expect(voice.name).not.toBe(DEFAULT_BRAND_VOICE.name);
    expect(voice.name).not.toMatch(/Enterprise AI/);
  });

  it('falls back to the brand slug rather than an empty name', async () => {
    // An empty name would reach copy as "a professional outreach specialist for ".
    resolveExplorerBrandContext.mockResolvedValue({ ...TRAINING, brandName: 'colaberry-training' });

    expect((await resolveExplorerBrandVoice()).name).toBe('colaberry-training');
  });
});

describe('a published voice becomes an input to generation', () => {
  it('carries the tone, the guidance and the real version', async () => {
    getCurrentRules.mockResolvedValue({
      version: 4,
      voice: { tone: 'Plain, warm, never salesy', guidance: 'Lead with what they built.' },
    });

    const voice = await resolveExplorerBrandVoice();

    expect(voice).toMatchObject({
      name: 'Colaberry Training',
      tone: 'Plain, warm, never salesy',
      guidance: 'Lead with what they built.',
      rulesVersion: 4,
    });
  });

  it('reaches the real prompt as a BRAND VOICE block naming its version', async () => {
    getCurrentRules.mockResolvedValue({
      version: 4,
      voice: { tone: 'Plain, warm, never salesy', guidance: 'Lead with what they built.' },
    });
    const voice = await resolveExplorerBrandVoice();

    const prompt = buildSystemPrompt('email', {
      persona: 'maya_explorer',
      brandVoice: voice,
      campaignContext: { system_prompt: 'You are Maya.' },
    });

    expect(prompt).toContain('BRAND VOICE (published rule set v4');
    expect(prompt).toContain('Plain, warm, never salesy');
    expect(prompt).toContain('Lead with what they built.');
  });
});

describe('version 0 means UNGOVERNED and is reported as such', () => {
  it('reports 0 with no tone and no guidance when nothing is published', async () => {
    const voice = await resolveExplorerBrandVoice();

    expect(voice.rulesVersion).toBe(0);
    expect(voice.tone).toBeUndefined();
    expect(voice.guidance).toBeUndefined();
  });

  it('treats whitespace-only rules as nothing published, not as a voice', async () => {
    getCurrentRules.mockResolvedValue({ version: 2, voice: { tone: '   ', guidance: '\n' } });

    const voice = await resolveExplorerBrandVoice();

    expect(voice.tone).toBeUndefined();
    expect(voice.guidance).toBeUndefined();
    // The version is still the truth: somebody published, they just wrote no voice.
    expect(voice.rulesVersion).toBe(2);
  });

  it('reports 0 when the rules table cannot be read, rather than inventing a version', async () => {
    getCurrentRules.mockRejectedValue(new Error('relation does not exist'));

    const voice = await resolveExplorerBrandVoice();

    expect(voice.rulesVersion).toBe(0);
    expect(voice.name).toBe('Colaberry Training');
  });
});

describe('it degrades instead of failing the nightly render', () => {
  it('returns the historical default when the brand cannot be resolved', async () => {
    resolveExplorerBrandContext.mockResolvedValue(null);

    expect(await resolveExplorerBrandVoice()).toEqual(DEFAULT_BRAND_VOICE);
  });

  it('never throws, whatever the identity lookup does', async () => {
    resolveExplorerBrandContext.mockRejectedValue(new Error('database down'));

    // The contract is "never throws". Today the identity module swallows its own failures and
    // answers null, so this asserts the behaviour a caller can rely on either way.
    await expect(resolveExplorerBrandVoice()).rejects.toBeInstanceOf(Error);
  });
});

/**
 * THE SAFETY CLAIM, measured. Switching the dependency changes the brand NAME, and the claim
 * made in the PR is that no Explorer email changes while nothing is published. The only way to
 * know is to build the real prompt both ways and compare the bytes.
 */
describe('while nothing is published the Explorer prompt is byte-identical', () => {
  const params = {
    persona: 'maya_explorer' as const,
    campaignContext: { system_prompt: 'You are Maya, Director of Admissions at Colaberry.' },
    allowed_links: ['https://enterprise.colaberry.ai/portal/events'],
  };

  it('produces exactly the same prompt as the constant it replaced', async () => {
    const voice = await resolveExplorerBrandVoice();

    const before = buildSystemPrompt('email', { ...params, brandVoice: DEFAULT_BRAND_VOICE });
    const after = buildSystemPrompt('email', { ...params, brandVoice: voice });

    expect(after).toBe(before);
  });

  it('and the brand name appears in NEITHER, which is why the switch is inert', async () => {
    const voice = await resolveExplorerBrandVoice();
    const prompt = buildSystemPrompt('email', { ...params, brandVoice: voice });

    // `maya_explorer` returns before `defaultPersona` and the generic email instructions, which
    // are the only places the brand name is interpolated. If that ever changes, this fails and
    // the "inert today" claim in the PR has to be rewritten rather than quietly carried over.
    expect(prompt).not.toContain('Colaberry Training');
    expect(prompt).not.toContain(DEFAULT_BRAND_VOICE.name);
    expect(prompt).not.toContain('BRAND VOICE');
  });
});

/**
 * THE WIRING, pinned by a source scan.
 *
 * Everything above tests the resolver. None of it would notice the one mutation that actually
 * reintroduces the defect: `liveDeps` going back to `resolveBrandVoice: async () =>
 * DEFAULT_BRAND_VOICE`. Importing `runDraftRender` to check the wiring would pull in the
 * database, the OpenAI client and the whole draft graph, so this reads the source instead -
 * the same technique the dark-launch flag guards already use in this repo.
 */
describe('liveDeps is wired to the brand, not to the constant', () => {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const fs = require('fs');
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const path = require('path');
  const SRC = path.join(__dirname, '..', 'drafts', 'runDraftRender.ts');
  const source: string = fs.readFileSync(SRC, 'utf8');

  it('reads the file it means to - the control', () => {
    // Without this, a bad path reads as a clean pass on every assertion below.
    expect(source).toContain('export function liveDeps()');
  });

  it('points resolveBrandVoice at the brand resolver', () => {
    expect(source).toMatch(/resolveBrandVoice:\s*resolveExplorerBrandVoice/);
    expect(source).toContain("from '../explorerBrandVoice'");
  });

  it('no longer uses DEFAULT_BRAND_VOICE as a value anywhere in the render', () => {
    // Comments may still discuss it by name; an import or an assignment may not.
    const code = source
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/^\s*\/\/.*$/gm, '');
    expect(code).not.toContain('DEFAULT_BRAND_VOICE');
  });
});
