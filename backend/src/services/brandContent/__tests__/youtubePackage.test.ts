import { checkPostCopy } from '../../weeklyLive/postCopy';
import { crossPostRefusal, findYoutubeLink, hasDisclosure } from '../crossPostRule';
import {
  buildLinkedInCaption, buildYoutubePackage, chaptersFor, fitTitle, validateLinkedInVideoBody, validateYoutubePackage,
  type PackageBrief, type PackageContext,
} from '../youtubePackage';

const CTX: PackageContext = { brand_name: 'Split the Work', playlists: ['The Monday Build', 'This Week in AI', 'The Split'], disclosure_line: 'Presented by my AI avatar.' };
const brief = (over: Partial<PackageBrief> = {}): PackageBrief => ({
  series_name: 'The Split', host: 'real', format: 'short', hook: 'Month end close takes four days because invoices get re-keyed by hand',
  on_screen_text: ['Re-keying invoices', 'The agent reads them', 'A person approves'], next_step: 'Join the Monday session.',
  length_s_min: 30, disclosure_line: null, ...over,
});

describe('youtubePackage (BE6.3, BCE-42)', () => {
  it('a real-host Short package passes the shared YouTube post copy check and the package rules', () => {
    const pkg = buildYoutubePackage(brief(), CTX);
    expect(checkPostCopy({ platform: 'youtube', title: pkg.title, description: pkg.description, tags: pkg.tags }).ok).toBe(true);
    expect(validateYoutubePackage(pkg, brief(), CTX)).toEqual({ ok: true, problems: [] });
    expect(pkg).toMatchObject({ playlist: 'The Split', altered_or_synthetic: false, made_for_kids: false, chapters: [], tracked_link: null });
    expect(pkg.tags).toEqual(expect.arrayContaining(['The Split', 'Split the Work']));
    expect(pkg.thumbnail_brief).toMatch(/9:16.*Ali on camera.*Re-keying invoices/);
  });

  it('an avatar package carries the disclosure line and the altered or synthetic flag', () => {
    const b = brief({ host: 'avatar', disclosure_line: 'Presented by my AI avatar.' });
    const pkg = buildYoutubePackage(b, CTX);
    expect(pkg.altered_or_synthetic).toBe(true);
    expect(pkg.description.endsWith('Presented by my AI avatar.')).toBe(true);
    expect(validateYoutubePackage(pkg, b, CTX).ok).toBe(true);
  });

  it('an avatar package without the disclosure fails, and the failure names it', () => {
    const b = brief({ host: 'avatar' });
    const pkg = { ...buildYoutubePackage(b, CTX), description: 'Month end close, rebuilt.' };
    const check = validateYoutubePackage(pkg, b, CTX);
    expect(check.ok).toBe(false);
    expect(check.problems).toContainEqual(expect.objectContaining({ rule: 'missing_disclosure', message: expect.stringContaining('Presented by my AI avatar.') }));
    const unflagged = validateYoutubePackage({ ...buildYoutubePackage(b, CTX), altered_or_synthetic: false }, b, CTX);
    expect(unflagged.problems.map((p) => p.rule)).toEqual(['synthetic_flag']);
  });

  it('a long hook becomes a title of at most 100 characters cut at a word, and an over-long title fails the check', () => {
    const hook = 'Every month end our finance team spends four full days re-keying supplier invoices into the ledger by hand, and nobody trusts the totals';
    const pkg = buildYoutubePackage(brief({ hook }), CTX);
    expect(pkg.title.length).toBeLessThanOrEqual(100);
    expect(hook.startsWith(pkg.title)).toBe(true);
    expect(hook.charAt(pkg.title.length)).toBe(' ');
    const long = validateYoutubePackage({ ...pkg, title: hook }, brief(), CTX);
    expect(long.problems).toContainEqual(expect.objectContaining({ field: 'title', rule: 'too_long' }));
  });

  it('a hook with refused characters is cleaned: no < or >, no em dash', () => {
    const pkg = buildYoutubePackage(brief({ hook: 'Invoices <fast> — by hand' }), CTX);
    expect(pkg.title).toBe('Invoices fast, by hand');
    expect(validateYoutubePackage(pkg, brief(), CTX).ok).toBe(true);
    expect(fitTitle('x'.repeat(130))).toHaveLength(100);
  });

  it('an unknown series gets no playlist; a made-up playlist or made for kids fails', () => {
    expect(buildYoutubePackage(brief({ series_name: 'Somewhere else' }), CTX).playlist).toBeNull();
    const pkg = buildYoutubePackage(brief(), CTX);
    const rules = validateYoutubePackage({ ...pkg, playlist: 'Cats', made_for_kids: true as unknown as false }, brief(), CTX).problems.map((p) => p.rule);
    expect(rules).toEqual(expect.arrayContaining(['unknown_playlist', 'made_for_kids']));
  });

  it('long-form gets chapters from 0:00, evenly spaced; too few or too short gives none', () => {
    const lf = brief({ format: 'long_form', length_s_min: 480 });
    expect(chaptersFor(lf)).toEqual([{ at: '0:00', title: 'Re-keying invoices' }, { at: '2:40', title: 'The agent reads them' }, { at: '5:20', title: 'A person approves' }]);
    const pkg = buildYoutubePackage(lf, CTX);
    expect(pkg.description).toContain('0:00 Re-keying invoices\n2:40 The agent reads them');
    expect(pkg.thumbnail_brief).toMatch(/^16:9/);
    expect(chaptersFor({ ...lf, on_screen_text: ['a', 'b'] })).toEqual([]);
    expect(chaptersFor({ ...lf, length_s_min: 20 })).toEqual([]);
    expect(chaptersFor(brief())).toEqual([]);
  });

  it('building twice gives the same package (idempotent)', () => {
    expect(buildYoutubePackage(brief({ host: 'avatar' }), CTX)).toEqual(buildYoutubePackage(brief({ host: 'avatar' }), CTX));
  });
});

describe('the native LinkedIn caption (BE6.3, BCE-43 and BCE-44)', () => {
  it('a body with youtu.be or youtube.com fails, naming the link', () => {
    for (const link of ['https://youtu.be/abc', 'www.youtube.com/watch?v=1', 'm.youtube.com/shorts/x', 'YouTube.com/@splitthework']) {
      const check = validateLinkedInVideoBody(`Month end close, rebuilt. ${link}`, 'real');
      expect(check.problems).toContainEqual(expect.objectContaining({ rule: 'youtube_link', message: expect.stringContaining(link) }));
    }
    expect(validateLinkedInVideoBody('We talked about YouTube strategy today.', 'real').ok).toBe(true);
    expect(findYoutubeLink('see notyoutube.company.com')).toBeNull();
  });

  it('an avatar caption gets the disclosure once; without it validation names it', () => {
    const caption = buildLinkedInCaption('Month end close, rebuilt.', 'avatar');
    expect(caption).toBe('Month end close, rebuilt.\n\nPresented by my AI avatar.');
    expect(buildLinkedInCaption(caption, 'avatar')).toBe(caption);
    expect(buildLinkedInCaption('Real Ali.', 'real')).toBe('Real Ali.');
    expect(validateLinkedInVideoBody(caption, 'avatar').ok).toBe(true);
    expect(validateLinkedInVideoBody('Month end close, rebuilt.', 'avatar').problems)
      .toContainEqual(expect.objectContaining({ rule: 'missing_disclosure', message: expect.stringContaining('Presented by my AI avatar.') }));
  });

  it('crossPostRefusal applies only to engine drafts, and names each problem', () => {
    expect(crossPostRefusal('https://youtu.be/x', {})).toBeNull();
    expect(crossPostRefusal('https://youtu.be/x', null)).toBeNull();
    expect(crossPostRefusal('Plain post.', { draft: { slot_id: 's' } })).toBeNull();
    const both = crossPostRefusal('Watch https://youtu.be/x', { draft: { host: 'avatar' } });
    expect(both).toMatch(/never links to YouTube.*youtu\.be\/x/);
    expect(both).toMatch(/missing the disclosure "Presented by my AI avatar\."/);
    expect(crossPostRefusal('presented by my ai avatar', { draft: { host: 'avatar' } })).toBeNull();
    expect(hasDisclosure('', '')).toBe(false);
  });
});
