import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import ResultsPanel from '../ResultsPanel';
import * as resultsModule from '../../../../../services/brandResultsApi';

/** BE7.3: the Results tab. Server counts as they are, unmatched rows picked by a person, only whole numbers typed. */

jest.mock('../../../../../services/brandResultsApi', () => ({
  ...jest.requireActual('../../../../../services/brandResultsApi'), getResults: jest.fn(), importFile: jest.fn(), saveNumbers: jest.fn(), saveTags: jest.fn(),
}));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const api = resultsModule as jest.Mocked<typeof resultsModule>;
const BRAND = '280162e1-3e36-434a-a23c-342545777e1b';
const NONE: resultsModule.Line = { clicks: 0, sign_ups: 0, booked: 0 };
const numbers = (over: Partial<resultsModule.NetworkNumbers>): resultsModule.NetworkNumbers => ({
  source: 'import', captured_on: '2026-12-14', period_days: 7, impressions: null, engagements: null, reactions: null, comments: null, shares: null, clicks: null,
  views: null, watch_minutes: null, subscribers_gained: null, ...over,
});
const row = (id: string, over: Partial<resultsModule.ResultRow> = {}): resultsModule.ResultRow => ({
  ...NONE, kind: 'post', id, title: `Title ${id}`, url: `https://www.linkedin.com/feed/update/${id}/`, published_at: '2026-12-16T04:30:00.000Z',
  pillar: 'build', format: 'text', first_for: 0, numbers: null, post_kind: null, ...over,
});
const results = (over: Partial<resultsModule.Results> = {}): resultsModule.Results => ({
  rows: [row('p1', { clicks: 1200, sign_ups: 3, booked: 1, first_for: 2, numbers: numbers({ impressions: 5400, comments: 0 }) }), row('v1', { kind: 'video', url: null })],
  profile: { clicks: 4, sign_ups: 0, booked: 0 }, direct: NONE, gone: NONE, totals: { clicks: 1204, sign_ups: 3, booked: 1 },
  tag_choices: {
    post_kinds: [{ key: 'role_shift', label: 'Role Shift' }, { key: 'other', label: 'Other' }],
    pillars: [{ key: 'build', label: 'Build' }, { key: 'pov', label: 'Point of view' }],
    formats: [{ key: 'document', label: 'Document' }, { key: 'text', label: 'Text' }],
  },
  ...over,
});
const done = (over: Partial<resultsModule.ImportResult> = {}): resultsModule.ImportResult => ({
  saved: 1, created: 1, updated: 0, captured_on: '2026-12-14', period_days: 7, unmatched: [], unreadable: [], ...over,
});
const err = (status: number, error: string) => Object.assign(new Error('x'), { response: { status, data: { error } } });

let host: HTMLDivElement;
let root: Root;
const flush = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const $ = (sel: string) => host.querySelector(sel) as HTMLElement | null;
const button = (label: string, within: ParentNode = host) => Array.from(within.querySelectorAll('button')).find((b) => b.textContent === label) as HTMLButtonElement;
const click = async (el: Element | null) => { if (!el) throw new Error('missing'); await act(async () => { (el as HTMLElement).click(); }); await flush(); };
function set(el: HTMLInputElement | HTMLSelectElement, value: string) {
  const proto = el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
  act(() => { Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(el, value); el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true })); });
}
async function pick(file: File) {
  const input = $('[data-testid="results-file"]') as HTMLInputElement;
  Object.defineProperty(input, 'files', { value: [file], configurable: true });
  await act(async () => { input.dispatchEvent(new Event('change', { bubbles: true })); });
  await flush();
}
const mount = async () => { await act(async () => { root.render(<ResultsPanel brandId={BRAND} />); }); await flush(); };
const XLSX = new File(['x'], 'Content.xlsx');

beforeEach(() => {
  jest.clearAllMocks();
  api.getResults.mockResolvedValue(results());
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => { act(() => root.unmount()); host.remove(); });

it('shows the server\'s counts, the day in Central, and each network number with where it came from', async () => {
  await mount();
  expect($('[data-testid="results-totals"]')?.textContent).toBe('Clicks1,204Sign-ups3Booked calls1');
  const post = $('[data-testid="result-p1"]')!;
  expect(post.textContent).toContain('Post, Tue, Dec 15'); // 10:30 PM on the 15th in Central
  expect(post.textContent).toContain('Clicks1,200Sign-ups3Booked calls1');
  expect(post.textContent).toContain('The first post 2 people who signed up came from.');
  expect($('[data-testid="numbers-p1"]')?.textContent).toBe('LinkedIn, 7 days to Dec 14 (from the file): 5,400 impressions, 0 comments.');
  expect($('[data-testid="numbers-v1"]')?.textContent).toBe('No YouTube numbers yet.');
  expect($('[data-testid="result-v1"] a')).toBeNull();
  expect($('[data-testid="result-profile"]')?.textContent).toContain('Clicks4');
  expect($('[data-testid="result-direct"]')).toBeNull();
});

it('says so when nothing is live, and offers Try again when the results do not load', async () => {
  api.getResults.mockRejectedValueOnce(err(500, 'Could not load the results. Try again.')).mockResolvedValueOnce(results({ rows: [], profile: NONE, totals: NONE }));
  await mount();
  expect($('[role="alert"]')?.textContent).toContain('Could not load the results.');
  await click(button('Try again'));
  expect(host.textContent).toContain('No post or video is live yet.');
});

describe('import', () => {
  it('sends the file, says what changed and loads the results again', async () => {
    api.importFile.mockResolvedValue(done({ unreadable: [{ url: 'u', reason: 'r' }] }));
    await mount();
    await pick(XLSX);
    expect(api.importFile).toHaveBeenCalledWith(BRAND, XLSX, {});
    expect($('[data-testid="results-import-done"]')?.textContent).toBe('1 post updated, numbers to Dec 14. 1 row could not be read.');
    expect(api.getResults).toHaveBeenCalledTimes(2);
    expect($('[data-testid="results-unmatched"]')).toBeNull();
  });

  it('lists a row it could not match, and saves only what Ali picks, with the same file', async () => {
    const unmatched = ['urn:li:activity:1', 'urn:li:activity:2'].map((ref) => ({ ref, url: `https://www.linkedin.com/feed/update/${ref}`, published_on: '2026-12-15', reason: 'No post here has this LinkedIn id.' }));
    api.importFile.mockResolvedValueOnce(done({ saved: 0, created: 0, unmatched })).mockResolvedValueOnce(done());
    await mount();
    await pick(XLSX);
    expect($('[data-testid="results-import-done"]')?.textContent).toBe('No posts were updated.');
    expect(button('Save my choices').disabled).toBe(true);
    const select = $('select[data-ref="urn:li:activity:1"]') as HTMLSelectElement;
    expect(Array.from(select.options).map((o) => o.textContent)).toEqual(['Not one of these', 'Title p1']); // a video is never offered
    set(select, 'p1');
    await click(button('Save my choices'));
    expect(api.importFile).toHaveBeenLastCalledWith(BRAND, XLSX, { 'urn:li:activity:1': 'p1' });
    expect($('[data-testid="results-unmatched"]')).toBeNull();
  });

  it('refuses a wrong file without sending it, and shows the server\'s own words for a bad one', async () => {
    await mount();
    await pick(new File(['x'], 'photo.png'));
    expect($('[data-testid="results-import-error"]')?.textContent).toBe('Choose the .xlsx or .csv file LinkedIn exported.');
    expect(api.importFile).not.toHaveBeenCalled();
    api.importFile.mockRejectedValue(err(400, 'No posts were found in that file.'));
    await pick(XLSX);
    expect($('[data-testid="results-import-error"]')?.textContent).toBe('No posts were found in that file.');
  });
});

describe('typed numbers', () => {
  it('sends only what was typed, as whole numbers, then shows the new results', async () => {
    api.saveNumbers.mockResolvedValue({ created: true });
    await mount();
    const card = $('[data-testid="result-v1"]')!;
    await click(button('Type numbers', card));
    expect(Array.from(card.querySelectorAll('input')).map((i) => i.dataset.key)).toEqual(['views', 'watch_minutes', 'subscribers_gained', 'comments']);
    set(card.querySelector('[data-key="views"]') as HTMLInputElement, '1,250');
    await click(button('Save numbers', card));
    expect(api.saveNumbers).toHaveBeenCalledWith(BRAND, expect.objectContaining({ kind: 'video', id: 'v1' }), { views: 1250 });
    expect($('[data-testid="type-v1"]')).toBeNull();
    expect(api.getResults).toHaveBeenCalledTimes(2);
  });

  it.each(['-1', '1.5', 'many'])('cannot send "%s"', async (bad) => {
    await mount();
    await click(button('Type numbers', $('[data-testid="result-p1"]')!));
    set($('[data-key="impressions"]') as HTMLInputElement, bad);
    expect(button('Save numbers').disabled).toBe(true);
    expect($('[data-testid="type-p1"] [role="alert"]')?.textContent).toBe('Use whole numbers only.');
  });

  it('keeps what was typed when the save fails, and says why', async () => {
    api.saveNumbers.mockRejectedValue(err(404, 'That is not a live post or video of this brand.'));
    await mount();
    await click(button('Type numbers', $('[data-testid="result-p1"]')!));
    set($('[data-key="impressions"]') as HTMLInputElement, '10');
    await click(button('Save numbers'));
    expect($('[data-testid="result-p1"] > [role="alert"]')?.textContent).toBe('That is not a live post or video of this brand.');
    expect(($('[data-key="impressions"]') as HTMLInputElement).value).toBe('10');
  });
});

describe('tags (Release 5, W1)', () => {
  const tagSelect = (id: string, key: string) => $(`[data-testid="tags-${id}"] select[data-key="${key}"]`) as HTMLSelectElement;

  it('a post shows kind, pillar and format with the server\'s lists; a video has none', async () => {
    await mount();
    expect(Array.from(tagSelect('p1', 'post_kind').options).map((o) => o.textContent)).toEqual(['Not tagged', 'Role Shift', 'Other']);
    expect(tagSelect('p1', 'pillar').value).toBe('build');
    expect(tagSelect('p1', 'format').value).toBe('text');
    expect($('[data-testid="tags-v1"]')).toBeNull();
  });

  it('one choice sends only that key, then reloads the results', async () => {
    api.saveTags.mockResolvedValue({ post_kind: 'role_shift', pillar: 'build', format: 'text' });
    await mount();
    set(tagSelect('p1', 'post_kind'), 'role_shift');
    await flush();
    expect(api.saveTags).toHaveBeenCalledWith(BRAND, 'p1', { post_kind: 'role_shift' });
    expect(api.getResults).toHaveBeenCalledTimes(2);
    expect($('[data-testid="tags-p1"] [role="status"]')?.textContent).toBe('Saved.');
  });

  it('choosing the empty option clears the tag with null', async () => {
    api.saveTags.mockResolvedValue({ post_kind: null, pillar: null, format: 'text' });
    await mount();
    set(tagSelect('p1', 'pillar'), '');
    await flush();
    expect(api.saveTags).toHaveBeenCalledWith(BRAND, 'p1', { pillar: null });
  });

  it('a refused tag shows the server\'s sentence and keeps the results', async () => {
    api.saveTags.mockRejectedValue(err(400, '"x" is not a pillar this brand uses.'));
    await mount();
    set(tagSelect('p1', 'format'), 'document');
    await flush();
    expect($('[data-testid="tags-p1"] [role="alert"]')?.textContent).toBe('"x" is not a pillar this brand uses.');
    expect(api.getResults).toHaveBeenCalledTimes(1);
  });

  it('a stored value that is not in the lists is still shown as itself', async () => {
    api.getResults.mockResolvedValue(results({ rows: [row('p1', { pillar: 'old_pillar' })] }));
    await mount();
    expect(tagSelect('p1', 'pillar').value).toBe('old_pillar');
    expect(Array.from(tagSelect('p1', 'pillar').options).map((o) => o.value)).toEqual(['', 'build', 'pov', 'old_pillar']);
  });

  it('a list the brand does not have is offered as nothing and cannot be changed', async () => {
    api.getResults.mockResolvedValue(results({ tag_choices: { post_kinds: [{ key: 'other', label: 'Other' }], pillars: [], formats: [] } }));
    await mount();
    expect(tagSelect('p1', 'pillar').disabled).toBe(true);
    expect(tagSelect('p1', 'post_kind').disabled).toBe(false);
  });
});
