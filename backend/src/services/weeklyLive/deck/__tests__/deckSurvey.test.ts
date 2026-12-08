import { BLUEPRINT_JSON_SCHEMA, parseBlueprint, type SessionBlueprint } from '../deckBlueprint';
import { DECK_WRITER_SYSTEM } from '../deckPrompts';
import { agendaRows, renderDeck } from '../deckRender';
import { deckScript } from '../deckScript';
import { deckSurveyScript } from '../deckSurveyScript';
import { validateBlueprint } from '../validateBlueprint';
import { sampleBlueprint } from './sampleBlueprint';

/** WL5.6: the class survey slide in the generated deck (contract, rules, renderer, script hooks). */
const SURVEY = { key: 'eats-your-week', q: 'What eats your week at work?', ask: 'Pick the one we should automate first.' };
function withSurvey(): SessionBlueprint {
  const b = sampleBlueprint();
  const chain = b.slides[9];
  b.slides[9] = { ...chain, kind: 'survey', title: 'Class survey', headline: 'Class survey', steps: [], survey: SURVEY };
  return b;
}
const render = (bp: SessionBlueprint) => renderDeck({ blueprint: bp, title: 'Stop Doing It Nightly', episode: 'Week 8', dateLabel: 'Monday, December 7', siteUrl: 'https://enterprise.colaberry.ai' });

describe('contract', () => {
  it('blueprints saved before WL5.6 (no survey field) still parse; a survey parses too', () => {
    const old = JSON.parse(JSON.stringify(sampleBlueprint()));
    expect(old.slides[0]).not.toHaveProperty('survey');
    expect(parseBlueprint(old).slides).toHaveLength(16);
    expect(parseBlueprint(JSON.parse(JSON.stringify(withSurvey()))).slides[9].survey).toEqual(SURVEY);
  });
  it('the writer schema always asks for survey (strict mode needs every key) and the prompt explains it', () => {
    const slide = (BLUEPRINT_JSON_SCHEMA.properties as { slides: { items: { required: string[]; properties: Record<string, unknown> } } }).slides.items;
    expect(slide.required).toContain('survey');
    expect((slide.properties.kind as { enum: string[] }).enum).toContain('survey');
    expect(DECK_WRITER_SYSTEM).toMatch(/"survey" slide.*5 words or less/);
  });
  it('a bad survey key is malformed', () => {
    const raw = JSON.parse(JSON.stringify(withSurvey())); raw.slides[9].survey.key = 'Eats Your Week';
    expect(() => parseBlueprint(raw)).toThrow(/slides\.9\.survey\.key/);
  });
});

describe('rules', () => {
  it('a deck with one survey passes', () => expect(validateBlueprint(withSurvey())).toEqual([]));
  it('a survey slide needs its question, and only a survey slide carries one', () => {
    const a = withSurvey(); a.slides[9].survey = null;
    expect(validateBlueprint(a).join('\n')).toMatch(/a survey slide needs its question/);
    const b = withSurvey(); b.slides[4].survey = SURVEY;
    expect(validateBlueprint(b).join('\n')).toMatch(/only a survey slide carries a survey/);
  });
  it('a survey key may not repeat a poll key; the question is at most 20 words', () => {
    const a = withSurvey(); a.slides[9].survey = { ...SURVEY, key: 'night-task' };
    expect(validateBlueprint(a)).toContain('two polls share a key');
    const b = withSurvey(); b.slides[9].survey = { ...SURVEY, q: Array(21).fill('word').join(' ') };
    expect(validateBlueprint(b).join('\n')).toMatch(/survey question is 21 words/);
  });
});

describe('renderer and script', () => {
  const { html, guideHtml } = render(withSurvey());
  it('draws the survey slide from data attributes, escaped', () => {
    expect((html.match(/data-survey="/g) || []).length).toBe(1);
    expect(html).toContain('data-survey="eats-your-week" data-q="What eats your week at work?" data-ask="Pick the one we should automate first."');
    const b = withSurvey(); b.slides[9].survey = { ...SURVEY, q: 'Is <b>this</b> "safe"?' };
    expect(render(b).html).toContain('data-q="Is &lt;b&gt;this&lt;/b&gt; &quot;safe&quot;?"');
  });
  it('the script broadcasts a survey question, reads the word chart, and builds the prompt after closing answers', () => {
    const js = deckScript();
    expect(js).toContain("if (s.dataset.survey) return surveyQuestion(s);");
    expect(js).toContain("kind: 'survey'");
    expect(js).toContain("K.surveyUrl + '/' + encodeURIComponent(key)");
    expect(js).toMatch(/act === 'prompt'[\s\S]*pstate\[s\.dataset\.survey\] = 'locked'; broadcast\(\);/);
    expect(js).toContain('fetchSurvey();');
    // The survey part never reads or shows who answered.
    expect(deckSurveyScript()).not.toMatch(/correctResponders|\.name\b|guest/i);
  });
  it('the guide tells Ali what to do and the agenda folds the survey into the slide before it', () => {
    expect(guideHtml).toContain('CLASS SURVEY');
    expect(guideHtml).toContain('Pick the one we should automate first.');
    const rows = agendaRows(withSurvey().slides);
    expect(rows.some((r) => r.title === 'Class survey')).toBe(false);
  });
  it('a deck without a survey renders no survey section', () => {
    expect(render(sampleBlueprint()).html).not.toContain('data-survey="');
  });
});
