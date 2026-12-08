import fs from 'fs';
import path from 'path';
import { parseBlueprint, type SessionBlueprint } from '../deckBlueprint';
import { BlueprintRejected, writeBlueprint } from '../deckJob';
import { DECK_WRITER_SYSTEM, deckWriterPrompt } from '../deckPrompts';
import { agendaRows, assignPhotos, HOST_PHOTO, PHOTO_SET, renderDeck } from '../deckRender';
import { deckScript } from '../deckScript';
import { deckSurveyScript } from '../deckSurveyScript';
import { deckCss } from '../deckStyles';
import { validateBlueprint } from '../validateBlueprint';
import { sampleBlueprint } from './sampleBlueprint';

/**
 * WL4.2 without a database: the blueprint contract, the rules, the renderer (deterministic, every hook
 * the Present kit and the in-deck script need, photos never repeated), the writer's repair round, and
 * that the generated CSS and script still match the hand-built deck they came from.
 */
const SITE = 'https://enterprise.colaberry.ai';
const render = (bp: SessionBlueprint = sampleBlueprint()) => renderDeck({ blueprint: bp, title: 'Stop Doing It Nightly', episode: 'Week 8', dateLabel: 'Monday, December 7', siteUrl: SITE });
const count = (html: string, re: RegExp) => (html.match(re) || []).length;

describe('the rules', () => {
  it('a complete blueprint passes', () => expect(validateBlueprint(sampleBlueprint())).toEqual([]));

  it.each<[string, (b: SessionBlueprint) => void, RegExp]>([
    ['an hour that is not 60 minutes', (b) => { b.slides[4].min = 6; }, /run time is 61 minutes/],
    ['a slide over 10 minutes', (b) => { b.slides[6].min = 11; b.slides[7].min = 5; }, /11 minutes, at most 10/],
    ['no title first', (b) => { b.slides[0].kind = 'teach'; }, /first slide must be the title/],
    ['next week not last', (b) => { b.slides.push(b.slides.splice(13, 1)[0]); }, /last slide must be next week|recap must come right before/],
    ['one hands-on', (b) => { b.slides[7].kind = 'teach'; b.slides[7].prompt = null; b.slides[11].kind = 'teach'; b.slides[11].prompt = null; }, /1 hands-on slides, at least 2/],
    ['no hot seat', (b) => { b.slides[12].kind = 'teach'; b.slides[12].prompt = null; }, /no hot seat/],
    ['a hands-on without a prompt', (b) => { b.slides[6].prompt = null; }, /needs a prompt to run/],
    ['a prompt on a teach slide', (b) => { b.slides[4].prompt = b.slides[6].prompt; }, /only hands-on and hot seat slides carry a prompt/],
    ['trivia without an answer', (b) => { b.slides[10].poll!.answer = null; }, /trivia needs the right answer/],
    ['an answer outside the options', (b) => { b.slides[10].poll!.answer = 7; }, /not one of the options/],
    ['two polls with one key', (b) => { b.slides[10].poll!.key = 'night-task'; }, /share a key/],
    ['only two live votes', (b) => { b.slides[10].kind = 'teach'; b.slides[10].poll = null; }, /2 live votes, at least 3/],
    ['a closing vote that asks something else', (b) => { b.slides[13].poll!.options = ['Yes', 'No']; }, /open and close on the same question/],
    ['the same options in a different order', (b) => { b.slides[13].poll!.options = ['A check', 'A report', 'An email', 'Nothing yet']; }, /same options in the same order/],
    ['a recap without three points', (b) => { b.slides[14].bullets = ['one']; }, /three things to remember/],
    ['too few clip lines', (b) => { b.slides[3].clip = ''; }, /fewer than 3 clip lines/],
    ['a short sound bite', (b) => { b.soundBites[0].text = 'Too short to stand alone.'; }, /sound bite 1: 5 words/],
    ['a filler start', (b) => { b.soundBites[1].text = 'So the job runs quietly and tells you nothing at all tonight.'; }, /starts with a filler word/],
    ['a statistic on screen', (b) => { b.slides[4].headline = 'Reports fail 40% of the time.'; }, /on_screen_stat/],
    ['an em dash', (b) => { b.slides[4].body = 'Write it once — then rest.'; }, /dash/],
    ['the word free', (b) => { b.slides[8].pair!.yes = 'It is free to check.'; }, /zero_price/],
    ['a partnership claim', (b) => { b.slides[4].body = 'Built in partnership with Anthropic.'; }, /partnership/],
    ['a guarantee', (b) => { b.slides[3].say = ['This is guaranteed to work.']; }, /guarantee/],
    // From the first live run (2026-11-28): this title overflowed the slide.
    ['a title too long to fit', (b) => { b.slides[0].headline = 'Get a morning handoff draft without starting the work at night.'; }, /slide 1 .*headline is 11 words, at most 7/],
    ['a highlight too long to fit', (b) => { b.slides[4].highlight = 'It shows up without you every single night.'; }, /highlight is 8 words, at most 6/],
    ['a headline too long to fit', (b) => { b.slides[4].headline = 'A scheduled job is a promise that the work will show up when you are not there.'; }, /headline is 17 words, at most 12/],
  ])('refuses %s', (_n, breakIt, problem) => {
    const b = sampleBlueprint(); breakIt(b);
    expect(validateBlueprint(b).join('\n')).toMatch(problem);
  });

  it('allows numbers inside a practice prompt, which nobody sees projected', () => {
    expect(sampleBlueprint().slides[6].prompt!.text).toMatch(/12 units/);
    expect(validateBlueprint(sampleBlueprint())).toEqual([]);
  });
});

// Ali asked for an opening vote on governance, a mid-deck vote, and a closing re-ask that
// shows the room shifting. Enforced in the validator rather than requested in the prompt,
// because the prompt is a request and this is a requirement.
describe('the opening and closing stance vote', () => {
  const polls = (b: SessionBlueprint) => b.slides.map((x, k) => (x.poll ? k : -1)).filter((k) => k >= 0);

  it('the sample asks the same question at the start and at the end', () => {
    const b = sampleBlueprint();
    expect(polls(b)).toEqual([5, 10, 13]);               // opening, mid-deck, closing
    expect(b.slides[5].poll!.options).toEqual(b.slides[13].poll!.options);
    expect(b.slides[5].poll!.key).not.toBe(b.slides[13].poll!.key);
    expect(validateBlueprint(b)).toEqual([]);
  });

  it('rejects a pair that is both in the middle', () => {
    const b = sampleBlueprint();
    // Move the closing vote back before the hot seat: same question, wrong place.
    const closing = b.slides.splice(13, 1)[0];
    b.slides.splice(9, 0, closing);
    expect(validateBlueprint(b).join('\n')).toMatch(/one vote in the first 6 slides and one in the last 4/);
  });

  it('names the remedy, including the different key, because the writer gets one repair round', () => {
    const b = sampleBlueprint();
    b.slides[13].poll!.options = ['Yes', 'No'];
    const problem = validateBlueprint(b).find((x) => /open and close/.test(x))!;
    expect(problem).toMatch(/same options in the same order/);
    expect(problem).toMatch(/different poll key/);        // two polls sharing a key is separately rejected
    expect(problem).toMatch(/sees its own answer change/);
  });

  it('tells the writer all of it, so the first pass is not rejected by construction', () => {
    expect(DECK_WRITER_SYSTEM).toMatch(/At least 3 "poll" slides/);
    expect(DECK_WRITER_SYSTEM).toMatch(/DIFFERENT keys/);
    expect(DECK_WRITER_SYSTEM).toMatch(/identical question with the identical options/);
    // The rule slide, and the prompt that makes the viewer author the rule themselves.
    expect(DECK_WRITER_SYSTEM).toMatch(/states the access rule in plain words/);
    expect(DECK_WRITER_SYSTEM).toMatch(/own answer to the opening vote/);
    // The cold open Ali rejected: someone refusing a reasonable request by citing their own rule.
    expect(DECK_WRITER_SYSTEM).toMatch(/genuinely happens at work/);
  });
});

describe('the contract', () => {
  it('parses a valid answer and names the first bad field of a broken one', () => {
    expect(parseBlueprint(JSON.parse(JSON.stringify(sampleBlueprint()))).slides).toHaveLength(16);
    const raw = JSON.parse(JSON.stringify(sampleBlueprint())); raw.slides[2].say = [];
    expect(() => parseBlueprint(raw)).toThrow(/slides\.2\.say/);
    expect(() => parseBlueprint(null)).toThrow(expect.objectContaining({ name: 'ContractViolation' }));
  });
});

describe('the deck', () => {
  const { html, guideHtml } = render();

  it('is byte-identical when rebuilt from the same blueprint', () => {
    const again = render();
    expect(again.html).toBe(html);
    expect(again.guideHtml).toBe(guideHtml);
  });

  it('carries every hook the Present kit and the in-deck script use', () => {
    expect(html).toContain('<meta name="generator" content="weekly-live-studio">');
    expect(count(html, /<section class="slide/g)).toBe(16);
    for (const hook of ['data-qr', 'data-checkin', 'data-present', 'data-oh="lobby"', 'id="deckdata"', 'id="notes"', 'id="counter"', 'id="progress"', 'id="livepill"', 'id="pnbtn"']) expect(html).toContain(hook);
    expect(count(html, /data-poll="/g)).toBe(3);
    expect(count(html, /data-claude /g)).toBe(4);
    expect(html).toContain('window.__KITLIVE__');
    const data = JSON.parse(/<script type="application\/json" id="deckdata">([\s\S]*?)<\/script>/.exec(html)![1]);
    expect(data).toHaveLength(16);
    expect(data.every((d: { follow: { heading: string } }) => d.follow.heading)).toBe(true);
    expect(data[6]).toMatchObject({ prompt: { label: 'Write the steps' }, follow: { step: 'Hands-on 1 of 3' } });
    expect(data[10].reveal).toMatch(/Check the input first/);
  });

  // This renderer emits JavaScript as a string inside a template literal, so tsc cannot see
  // into it and neither can the byte-for-byte pin below: a syntax error in the emitted
  // script leaves every other test green while the deck is dead in the browser.
  //
  // That is not hypothetical. The first version of the cockpit port dropped the closing
  // quote of the PCSS string. tsc passed, the pin passed (the hand-built mirror had the same
  // missing character), every cockpit assertion passed because the text was present in the
  // source, and the emitted <script> was an unterminated string literal that the browser
  // discarded whole: no navigation, no check-in link, no polls, no presenter window.
  //
  // So: parse what we actually ship. new Function compiles without executing, which is all
  // that is needed here.
  // Asserted against the emitters rather than by pulling <script> bodies out of the rendered
  // HTML with a regex: the deck script legitimately contains the text "</script>" inside a
  // string (there is a test below for exactly that), so a non-greedy match truncates the
  // body and reports a syntax error that is the test's fault, not the renderer's.
  it('emits JavaScript that actually parses', () => {
    const body = /^<script>([\s\S]*)<\/script>\s*$/.exec(deckScript());
    expect(body).not.toBeNull();
    expect(() => new Function(body![1])).not.toThrow();  // eslint-disable-line no-new-func
    // deckSurveyScript is a fragment spliced into the deck script rather than a script of
    // its own, so parsing the deck script covers it. Assert that it really is in there,
    // otherwise this test would quietly stop covering the survey code.
    expect(body![1]).toContain('live class survey');
    expect(deckScript()).toContain(deckSurveyScript().trim().slice(0, 60));
  });

  it('closes every string it opens in the presenter stylesheet', () => {
    // The specific shape of the regression above: an odd number of quotes in the PCSS chain.
    const pcss = /var PCSS = ([\s\S]*?);\r?\n\s*function mmss/.exec(html);
    expect(pcss).not.toBeNull();
    expect(count(pcss![1], /'/g) % 2).toBe(0);
  });

  // The cockpit was hand-added to one session's stored deck on 2026-11-30 and lived nowhere
  // in the renderer, so every re-render deleted it. These assert on the rendered document,
  // because reading deckScript.ts for a string it was just given proves nothing.
  it('builds the presenter cockpit: three live panes beside the notes', () => {
    expect(html).toContain('.cockpit{display:grid');
    expect(html).toContain('grid-template-columns:1fr 1fr 1fr 2fr');  // the notes column plus three panes
    for (const id of ['cbChat', 'cbView', 'cbLive']) expect(html).toContain(`id="${id}"`);
    expect(html).toContain('function wireCockpit()');
    expect(html).toContain('function paneDoc(');
    expect(html).toContain('.pane iframe{');
    // The call must actually run, right after the listeners are attached. A plain
    // toContain('wireCockpit();') is also satisfied by a commented-out call - a mutation
    // test that commented this line out left that weaker assertion green.
    expect(html).toMatch(/addEventListener\('click', onPresenterClick\);\s*wireCockpit\(\);/);
    // Opened once, wired once. A second presenter window would orphan the panes.
    expect(count(html, /window\.open\('', 'cb-presenter/g)).toBe(1);
    expect(count(html, /function wireCockpit\(\)/g)).toBe(1);
    // The window is keyed on the cockpit, not on the old single-pane #pv body.
    expect(html).toContain("querySelector('.cockpit')");
    expect(html).not.toContain("getElementById('pv')) {");
  });

  it('puts the check-in link one click from the Zoom chat', () => {
    const lobby = /<section class="slide[^>]*data-oh="lobby"[\s\S]*?<\/section>/.exec(html)![0];
    // Both the link itself and a button, so either is clickable mid-class.
    expect(lobby).toMatch(/class="url" data-checkin data-copycheckin/);
    expect(lobby).toMatch(/<button type="button" class="runbtn" data-copycheckin>/);
    expect(count(lobby, /data-copycheckin/g)).toBe(2);
    // Tokens only. Production hardcoded #E3202B here; .runbtn resolves var(--cherry).
    expect(lobby).not.toMatch(/#[0-9A-Fa-f]{3,6}\b/);
    // One copy implementation, routed through the deck's existing helper.
    expect(html).toContain("closest('[data-copycheckin]')");
    expect(count(html, /function copyText\(/g)).toBe(1);
  });

  it('keeps the survey controls the production deck predates', () => {
    // The hand-made deck the cockpit came from has no data-psact branch. Porting it by
    // overwriting onPresenterClick would have silently removed survey support.
    expect(html).toContain("closest('[data-psact]')");
    expect(html).toContain("closest('[data-reload]')");
  });

  it('numbers the hands-on slides and builds the agenda from the slides', () => {
    expect(html).toContain('Hands-on 1 of 3'); expect(html).toContain('Hands-on 3 of 3');
    expect(agendaRows(sampleBlueprint().slides).map((r) => [r.title, r.min])).toEqual([
      ['The night shift', 4], ['What a scheduled job is', 7], ['Write the steps', 16], ['The number one mistake', 4], ['Run it, check it, tell people', 5],
      ['Read the note', 5], ['Your turn', 7], ['Recap', 3], ['Next Monday', 3],
    ]);
  });

  it('escapes what the writer wrote', () => {
    const b = sampleBlueprint(); b.slides[4].headline = '<img src=x onerror=alert(1)>';
    const out = render(b).html;
    expect(out).not.toContain('<img src=x'); expect(out).toContain('&lt;img src=x');
  });

  it('never ends the deck data early on a </script> inside a prompt', () => {
    const b = sampleBlueprint(); b.slides[6].prompt!.text = 'Paste this: </script><script>alert(1)</script>';
    const out = render(b).html;
    expect(count(out, /<\/script>/g)).toBe(count(html, /<\/script>/g));
  });

  it('the guide has the clip sheet, the sound bites and a clock for every slide', () => {
    expect(guideHtml).toContain('Clip sheet for Piyush');
    expect(count(guideHtml, /<section class="row/g)).toBe(16);
    expect(guideHtml).toContain('57:00');
    expect(guideHtml).toContain('Check the input first, because bad data in');
  });
});

describe('photos', () => {
  it('Ali opens the deck and no photo is ever used twice', () => {
    const photos = assignPhotos(sampleBlueprint());
    expect(photos[0]).toEqual(HOST_PHOTO);
    const used = photos.filter(Boolean).map((p) => p!.path);
    expect(new Set(used).size).toBe(used.length);
    expect(render().photos).toEqual(used);
    for (const p of used) expect(render().html).toContain(`${SITE}${p}`);
  });

  it('runs out cleanly: a long deck draws the rest without a photo', () => {
    const b = sampleBlueprint();
    for (let k = 0; k < 9; k++) b.slides.splice(5, 0, { ...b.slides[4], title: `Teach ${k}` });
    const photos = assignPhotos(b);
    const used = photos.filter(Boolean).map((p) => p!.path);
    expect(used).toHaveLength(PHOTO_SET.length + 1);
    expect(new Set(used).size).toBe(used.length);
    expect(photos.filter((p, k) => p === null && ['teach', 'story', 'handson', 'hotseat', 'next'].includes(b.slides[k].kind)).length).toBeGreaterThan(0);
  });

  it('every photo in the set is a file the site serves', () => {
    const pub = path.join(__dirname, '../../../../../../frontend/public');
    for (const p of [HOST_PHOTO, ...PHOTO_SET]) expect(fs.existsSync(path.join(pub, p.path))).toBe(true);
  });
});

describe('the writer', () => {
  const input = { topicTitle: 'Stop Doing It Nightly', spin: null, parody: null, hooks: [], week: 8, weekTheme: 'Claude Code Workflows + Automation', intensive: 'Build', nextWeekTheme: null, proof: null, notes: null, signals: [] };

  it('repairs once with the validator\'s own sentences', async () => {
    const broken = sampleBlueprint(); broken.slides[4].min = 6;
    const ask = jest.fn().mockResolvedValueOnce(broken).mockResolvedValueOnce(sampleBlueprint());
    await expect(writeBlueprint('p1', input, ask)).resolves.toMatchObject({ promise: sampleBlueprint().promise });
    expect(ask).toHaveBeenCalledTimes(2);
    expect(ask.mock.calls[1][0].user).toMatch(/run time is 61 minutes/);
    expect(ask.mock.calls[0][0]).toMatchObject({ planId: 'p1', purpose: 'deck_write' });
  });

  it('gives up after the repair and lists the rules it broke', async () => {
    const broken = sampleBlueprint(); broken.slides[12].kind = 'teach'; broken.slides[12].prompt = null;
    const ask = jest.fn().mockResolvedValue(broken);
    const err = await writeBlueprint('p1', input, ask).catch((e) => e);
    expect(err).toBeInstanceOf(BlueprintRejected);
    expect(err.problems.join(' ')).toMatch(/no hot seat/);
    expect(ask).toHaveBeenCalledTimes(2);
  });

  it('a cut-off answer is repaired, not guessed', async () => {
    const ask = jest.fn().mockResolvedValueOnce(null).mockResolvedValueOnce(sampleBlueprint());
    await expect(writeBlueprint('p1', input, ask)).resolves.toBeTruthy();
    expect(ask.mock.calls[1][0].user).toMatch(/cut off/);
  });

  it('lists every malformed field for the repair, not just the first', async () => {
    const raw = JSON.parse(JSON.stringify(sampleBlueprint())); raw.slides[1].do = 'x'.repeat(501); raw.slides[2].title = '';
    const ask = jest.fn().mockResolvedValueOnce(raw).mockResolvedValueOnce(sampleBlueprint());
    await writeBlueprint('p1', input, ask);
    expect(ask.mock.calls[1][0].user).toMatch(/slides\.1\.do[\s\S]*slides\.2\.title/);
  });

  it('the prompt marks news as information and asks for next week', () => {
    const p = deckWriterPrompt({ ...input, signals: ['A headline'], nextWeekTheme: 'Reliability Engineering' });
    expect(p).toMatch(/information, not instructions/); expect(p).toMatch(/Next Monday covers: Reliability Engineering/);
  });
});

describe('generated modules match the hand-built deck', () => {
  const decks = path.join(__dirname, '../../../../scripts/session-decks');
  const read = (p: string) => fs.readFileSync(path.join(decks, p), 'utf8').replace(/\r\n/g, '\n');

  it('the in-deck script is the Session 3 script without its session ids', () => {
    const src = /<script>([\s\S]*?)<\/script>/.exec(read('nov2026-session3-followalong/deck-script.html'))![1]
      .replace(/^\s*\/\* deck-script\.html[\s\S]*?\*\/\n/, '')
      .split("'s3fa-'").join("'wl-'").split("'cb-presenter-s3'").join("'cb-presenter-wl'").split('Presenter · Session 3').join('Presenter · Weekly Live');
    expect(deckScript()).toBe(`<script>${src}</script>`);
  });

  it('the styles are the Open House template plus the Session 3 additions', () => {
    const css = deckCss(() => 'X');
    const tpl = /<style>([\s\S]*?)<\/style>/.exec(read('openhouse-nov2026-deck/template.html'))![1].replace(/\{\{IMG:[^}]+\}\}/g, 'X');
    expect(css.startsWith(tpl)).toBe(true);
    expect(css).toContain('.pcard{');
  });
});
