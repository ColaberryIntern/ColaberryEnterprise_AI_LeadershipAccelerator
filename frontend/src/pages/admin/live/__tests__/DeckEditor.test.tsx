import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';
import axe from 'axe-core';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** WL9.6: Ali edits the session plan behind a Studio deck; saved edits are kept on a new plan and can be unlocked. */
jest.mock('../../../../services/weeklyLiveWorkspaceApi', () => ({
  ...jest.requireActual('../../../../services/weeklyLiveWorkspaceApi'), getBlueprint: jest.fn(), editBlueprint: jest.fn(), unlockBlueprint: jest.fn(),
}));

import * as wsApi from '../../../../services/weeklyLiveWorkspaceApi';
import DeckEditor from '../workspace/DeckEditor';
import { changedEdits, pathLabel, planFields, slideFields } from '../workspace/deckEditorFields';

const api = wsApi as jest.Mocked<typeof wsApi>;
const SLIDE = {
  kind: 'teach', min: 5, title: 'The note', kicker: '', headline: 'Nobody reads the note.', highlight: '', body: 'Long body', bullets: ['One', 'Two'],
  do: 'Show it', say: ['Say this'], read: '', clip: '', follow: { step: '', icon: '', heading: 'Do this', body: '', bullets: [] }, prompt: null,
  poll: { key: 'q-one', kind: 'trivia', q: 'Which?', options: ['A', 'B'], answer: 1, reveal: '' }, pair: null, steps: [],
};
const BP = { promise: 'One job that runs while you sleep.', slides: [SLIDE], soundBites: [], nextWeek: { question: 'What next?', promise: 'More.' } };
const view = (over: Partial<wsApi.BlueprintView> = {}): wsApi.BlueprintView => ({ blueprint: BP, locked: [], notPlaced: [], ...over });

describe('the fields', () => {
  const fields = slideFields(BP)[0].fields;
  it('lists every text and number on a slide, and never the keys the server refuses', () => {
    const paths = fields.map((f) => f.path);
    expect(paths).toEqual(expect.arrayContaining(['slides.0.min', 'slides.0.headline', 'slides.0.bullets.1', 'slides.0.follow.heading', 'slides.0.poll.q', 'slides.0.poll.options.0']));
    expect(paths.some((p) => /\.(kind|key|answer)$/.test(p))).toBe(false);
    expect(fields.find((f) => f.path === 'slides.0.bullets.1')!.label).toBe('Bullets 2');
    expect(slideFields(BP)[0].heading).toBe('Slide 1: The note (teach)');
  });
  it('plan fields are the promise and next week', () => {
    expect(planFields(BP).map((f) => f.path)).toEqual(['promise', 'nextWeek.question', 'nextWeek.promise']);
  });
  it('only changed values become edits; numbers stay numbers; blanks and whitespace changes are ignored', () => {
    expect(changedEdits(fields, { 'slides.0.headline': 'Nobody reads the note.  ', 'slides.0.min': '6', 'slides.0.title': 'New' })).toEqual([{ path: 'slides.0.min', value: 6 }, { path: 'slides.0.title', value: 'New' }]);
    expect(changedEdits(fields, { 'slides.0.min': '' })).toEqual([]);
    expect(changedEdits(fields, { 'slides.0.min': '5.5' })).toEqual([]);
  });
  it('paths read as Ali reads them', () => {
    expect(pathLabel('slides.3.headline')).toBe('Slide 4 headline');
    expect(pathLabel('slides.9.follow.bullets.0')).toBe('Slide 10 follow bullets 1');
    expect(pathLabel('graphic')).toBe('Topic graphic');
  });
});

describe('the editor', () => {
  let container: HTMLDivElement; let root: Root;
  beforeEach(() => { jest.clearAllMocks(); container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container); });
  afterEach(() => { act(() => root.unmount()); container.remove(); });
  const flush = () => act(async () => { await Promise.resolve(); await Promise.resolve(); });
  const button = (t: string) => Array.from(container.querySelectorAll('button')).find((b) => b.textContent?.trim() === t) as HTMLButtonElement | undefined;
  const type = (id: string, v: string) => act(() => {
    const el = container.querySelector(`#${id}`) as HTMLInputElement | HTMLTextAreaElement;
    const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(el, v);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
  const mount = async (onSaved = jest.fn()) => { act(() => root.render(<DeckEditor planId="p1" onSaved={onSaved} />)); await flush(); return onSaved; };

  it('saves only what changed, then reports it and tells the card', async () => {
    api.getBlueprint.mockResolvedValue(view());
    api.editBlueprint.mockResolvedValue(view({ locked: ['slides.0.headline'] }));
    const onSaved = await mount();
    expect(button('No changes yet')!.disabled).toBe(true);
    type('bp-slides-0-headline', 'The note nobody reads.');
    expect(button('Save 1 change and rebuild')).toBeDefined();
    act(() => { button('Save 1 change and rebuild')!.click(); }); await flush();
    expect(api.editBlueprint).toHaveBeenCalledWith('p1', [{ path: 'slides.0.headline', value: 'The note nobody reads.' }]);
    expect(onSaved).toHaveBeenCalled();
    expect(container.textContent).toContain('1 change saved. The deck was rebuilt.');
    expect(container.textContent).toContain('Kept on a new plan:');
  });

  it('a refused edit shows every rule it broke', async () => {
    api.getBlueprint.mockResolvedValue(view());
    api.editBlueprint.mockRejectedValue({ response: { status: 400, data: { error: 'That edit breaks a rule for the deck.', code: 'bad_edit', problems: ['run time is 72 minutes'] } } });
    const onSaved = await mount();
    type('bp-slides-0-min', '17');
    act(() => { button('Save 1 change and rebuild')!.click(); }); await flush();
    const alert = container.querySelector('[role="alert"]')!;
    expect(alert.textContent).toContain('That edit breaks a rule for the deck.');
    expect(alert.textContent).toContain('run time is 72 minutes');
    expect(onSaved).not.toHaveBeenCalled();
  });

  it('unlocks a kept edit', async () => {
    api.getBlueprint.mockResolvedValue(view({ locked: ['slides.0.headline'], notPlaced: ['slides.0.headline'] }));
    api.unlockBlueprint.mockResolvedValue(view());
    await mount();
    expect(container.textContent).toContain('no matching slide for: Slide 1 headline');
    act(() => { (container.querySelector('[aria-label="Unlock Slide 1 headline"]') as HTMLButtonElement).click(); }); await flush();
    expect(api.unlockBlueprint).toHaveBeenCalledWith('p1', ['slides.0.headline']);
    expect(container.textContent).not.toContain('Kept on a new plan:');
  });

  it('shows the topic graphic and can remove it', async () => {
    api.getBlueprint.mockResolvedValue(view({ blueprint: { ...BP, graphic: { svg: '<svg xmlns="http://www.w3.org/2000/svg"></svg>', alt: 'Sticky notes' } } }));
    api.editBlueprint.mockResolvedValue(view());
    await mount();
    expect(container.querySelector('img[alt="Sticky notes"]')!.getAttribute('src')).toMatch(/^data:image\/svg\+xml;charset=utf-8,%3Csvg/);
    expect(button('Use this graphic')!.disabled).toBe(true);
    act(() => { button('Remove the graphic')!.click(); }); await flush();
    expect(api.editBlueprint).toHaveBeenCalledWith('p1', [{ path: 'graphic', value: null }]);
  });

  it('a load error says so', async () => {
    api.getBlueprint.mockRejectedValue({ response: { status: 409, data: { error: 'The session plan is not written yet.' } } });
    await mount();
    expect(container.querySelector('[role="alert"]')!.textContent).toBe('The session plan is not written yet.');
  });

  it('has no axe violations', async () => {
    api.getBlueprint.mockResolvedValue(view({ locked: ['slides.0.headline'] }));
    await mount();
    const r = await axe.run(container, { rules: { 'color-contrast': { enabled: false } } });
    expect(r.violations.map((v) => v.id)).toEqual([]);
  });
});
