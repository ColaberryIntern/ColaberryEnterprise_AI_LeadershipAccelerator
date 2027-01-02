import fs from 'fs';
import path from 'path';

/**
 * Guard for the case study page (/stories/:slug). Its article is `.cbv2-story`, and CRA bundles every stylesheet
 * globally, so any other stylesheet that styles that class restyles the whole case study. On 2026-12-26 growth.css
 * did exactly that (a 250px scroll cap meant for the funding log), squeezing every case study into a small box
 * above "Keep reading". Only the story stylesheets (story*.css) may style `.cbv2-story` itself.
 */
const DIR = path.join(__dirname, '..');
const STORY_ROOT = /\.cbv2-story(?![\w-])/;

const stylesheets = fs.readdirSync(DIR).filter((f) => f.endsWith('.css'));

describe('the case study article class belongs to the story stylesheets', () => {
  it('finds the stylesheets', () => {
    expect(stylesheets).toEqual(expect.arrayContaining(['servicesV2.css', 'storyDetailV2.css']));
  });

  it.each(stylesheets.filter((f) => !f.startsWith('story')))('%s does not style .cbv2-story', (file) => {
    const css = fs.readFileSync(path.join(DIR, file), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    expect(css).not.toMatch(STORY_ROOT);
  });

  it('the story stylesheet never caps the article height', () => {
    const css = fs.readFileSync(path.join(DIR, 'storyDetailV2.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    const rules = css.match(/[^{}]*\.cbv2-story\s*\{[^}]*\}/g) || [];
    rules.forEach((rule) => expect(rule).not.toMatch(/max-height|overflow\s*:\s*(auto|scroll|hidden)/));
  });
});
