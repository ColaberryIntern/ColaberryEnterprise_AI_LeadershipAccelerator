/**
 * SC6.3: the review after "Prepare their experience". Progress while it is prepared (polled), a failed run with its
 * reason and Retry, then "Ready to connect": tags in words, fit as a bar plus the word, what their card includes, an
 * editable follow-up, Preview their card (exactly the stored recipient payload), Approve and send (SC6.4: sends the
 * revision on screen once, says why when it did not go out, read-only once sent), Save for later. The API modules are
 * mocked; the contracts live in backend/src/routes/admin/__tests__/connectReviewRoutes.test.ts and
 * connectReviewSendRoutes.test.ts. Invented people only.
 */
const mockState = jest.fn();
const mockPrepare = jest.fn();
const mockGet = jest.fn();
const mockSave = jest.fn();
const mockApprove = jest.fn();
jest.mock('../../../services/connectCaptureApi', () => ({
  getPrepareState: (...a: unknown[]) => mockState(...a),
  prepareContact: (...a: unknown[]) => mockPrepare(...a),
}));
jest.mock('../../../services/connectReviewApi', () => ({
  ...jest.requireActual('../../../services/connectReviewApi'),
  getReview: (...a: unknown[]) => mockGet(...a),
  saveDraft: (...a: unknown[]) => mockSave(...a),
  approveAndSend: (...a: unknown[]) => mockApprove(...a),
}));

import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';
import ConnectReview, { MAX_POLLS, POLL_MS, PROGRESS, sentAt } from '../ConnectReview';
import type { Review } from '../../../services/connectReviewApi';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ID = '00000000-0000-4000-8000-0000000000bb';
const LINK = 'https://enterprise.colaberry.ai/ali/p/TTTTTTTTTTTTTTTTTTTTTT';
const state = (status: string, over: Record<string, unknown> = {}) => ({ prepare: { status, attempts: 1, max_attempts: 3, error_class: null, running: false, ...over } });
const REVIEW: Review = {
  contact: { id: ID, name: 'Jordan Reyes', first_name: 'Jordan', company: 'Brightline Tile Co', email: 'jordan@brightline.example', status: 'ready' },
  statements: [
    { text: 'Loses money on change orders', origin: 'told', label: 'They told you', page: null },
    { text: 'Owner at Brightline Tile Co', origin: 'card', label: 'From the card', page: null },
    { text: 'Installs commercial tile', origin: 'website', label: 'From their website', page: 'https://brightline.example/about' },
    { text: 'Likely runs estimating in spreadsheets', origin: 'assumption', label: 'Assumption', page: null },
  ],
  website: 'Read 1 page of their website.', research_reason: null,
  fit: [
    { offering: 'training', label: 'Corporate training', rating: 'high', why: 'They asked about training' },
    { offering: 'ai_for_business', label: 'Enterprise AI services', rating: 'possible', why: 'Owner' },
    { offering: 'fde', label: 'Forward deployed AI engineer program', rating: 'low', why: 'Not a hiring role' },
  ],
  includes: ['A personal greeting', 'Where you met', 'Three AI opportunities in construction'],
  card: {
    firstName: 'Jordan', greeting: 'Great meeting you, Jordan.', intro: 'Here are a few ideas from our conversation.', company: 'Brightline Tile Co',
    metAt: 'the Plano Builders Breakfast', industryName: 'Construction',
    opportunities: [
      { key: 'construction.change_order_capture', title: 'Change order capture', blurb: 'Catch scope changes before they cost you.', tag: 'We talked about this' },
      { key: 'construction.bid_leveling', title: 'Bid leveling', blurb: 'Compare subcontractor bids line by line.', tag: 'Common in construction' },
    ],
    moreWays: [{ offering: 'training', label: 'Corporate training', reason: 'You asked about this' }, { offering: 'speaking', label: 'Public speaking', reason: null }],
    preparedBy: 'Prepared by Ali Muwwakkil, Colaberry',
  },
  draft: { subject: 'Jordan, three ideas for Brightline Tile Co', body: `Jordan,\n\nGreat meeting you.\n\n${LINK}\n\nLet's stay connected.` },
  link: LINK, revision: 1, approved: false, expires_at: '2027-05-19T15:00:00.000Z', expired: false, problems: [],
  sent_at: null, sending: false, send_error: null,
};
const refusal = (error_class: string) => Object.assign(new Error('409'), { response: { status: 409, data: { error_class } } });

let container: HTMLDivElement;
let root: Root | null = null;
beforeEach(() => {
  jest.clearAllMocks();
  jest.useFakeTimers();
  container = document.createElement('div');
  container.className = 'sc-page';
  document.body.appendChild(container);
});
afterEach(() => {
  act(() => { root?.unmount(); });
  root = null;
  container.remove();
  jest.useRealTimers();
});

const flush = async () => { await act(async () => { await Promise.resolve(); await Promise.resolve(); }); };
async function render(): Promise<void> {
  await act(async () => { root = createRoot(container); root.render(<ConnectReview contactId={ID} />); });
  await flush();
}
async function tick(ms = POLL_MS): Promise<void> { await act(async () => { jest.advanceTimersByTime(ms); }); await flush(); }
const button = (text: string) => Array.from(container.querySelectorAll('button')).find((b) => b.textContent?.includes(text));
async function click(el: Element | null | undefined): Promise<void> {
  if (!el) throw new Error('element not found');
  await act(async () => { (el as HTMLElement).click(); });
  await flush();
}
function typeInto(el: Element | null, value: string): void {
  if (!el) throw new Error('field not found');
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  act(() => { Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(el, value); el.dispatchEvent(new Event('input', { bubbles: true })); });
}
async function ready(review: Review = REVIEW): Promise<void> {
  mockState.mockResolvedValue(state('ready'));
  mockGet.mockResolvedValue({ review });
  await render();
}
const text = () => container.textContent ?? '';

describe('progress while it is prepared', () => {
  it('shows the five lines, polls, and opens "Ready to connect" when the job is done', async () => {
    mockState.mockResolvedValueOnce(state('preparing')).mockResolvedValueOnce(state('preparing', { attempts: 2 })).mockResolvedValue(state('ready'));
    mockGet.mockResolvedValue({ review: REVIEW });
    await render();
    PROGRESS.forEach((p) => expect(text()).toContain(p));
    expect(text()).toContain('Working on it. You review it before anything is sent.');
    expect(mockGet).not.toHaveBeenCalled();
    await tick();
    expect(text()).toContain('Working on it, try 2 of 3.');
    await tick();
    expect(mockGet).toHaveBeenCalledWith(ID);
    expect(container.querySelector('.scr-ready h2')?.textContent).toBe('Ready to connect');
    expect(text()).toContain('Jordan Reyes, Brightline Tile Co');
  });

  it('a failed run shows its reason and Retry; Retry starts it again and goes back to waiting', async () => {
    mockState.mockResolvedValueOnce(state('prepare_failed', { attempts: 3, error_class: 'UpstreamUnavailable' })).mockResolvedValue(state('preparing'));
    mockPrepare.mockResolvedValue(state('preparing'));
    await render();
    expect(container.querySelector('[role="alert"]')?.textContent).toBe('This did not finish: a service it needs was unavailable. Nothing was sent.');
    await click(button('Retry'));
    expect(mockPrepare).toHaveBeenCalledWith(ID);
    expect(text()).toContain('Working on it');
    expect(button('Retry')).toBeUndefined();
  });

  it('an unknown failure class still says what happened; a dropped poll is said and retried', async () => {
    mockState.mockRejectedValueOnce(new Error('offline')).mockResolvedValue(state('prepare_failed', { error_class: 'Weird' }));
    await render();
    expect(text()).toContain('The connection dropped. Still checking.');
    await tick();
    expect(text()).toContain('This did not finish: something went wrong. Nothing was sent.');
  });

  it('closing the screen mid-check schedules no further check', async () => {
    let answer: (v: unknown) => void = () => undefined;
    mockState.mockImplementationOnce(() => new Promise((r) => { answer = r; }));
    await render();
    act(() => { root?.unmount(); }); root = null;
    await act(async () => { answer(state('preparing')); });
    await tick(POLL_MS * 3);
    expect(mockState).toHaveBeenCalledTimes(1);
  });

  it('stops polling after the cap and offers Check again', async () => {
    mockState.mockResolvedValue(state('preparing'));
    await render();
    for (let i = 0; i < MAX_POLLS; i += 1) await tick();
    expect(mockState).toHaveBeenCalledTimes(MAX_POLLS);
    expect(text()).toContain('This is taking longer than usual. Nothing was sent.');
    await tick(POLL_MS * 3);
    expect(mockState).toHaveBeenCalledTimes(MAX_POLLS);
    await click(button('Check again'));
    expect(mockState).toHaveBeenCalledTimes(MAX_POLLS + 1);
  });
});

describe('Ready to connect', () => {
  it('tags every line in words, with the page read for website lines (color is never the only signal)', async () => {
    await ready();
    const tags = Array.from(container.querySelectorAll('.scr-src'));
    expect(tags.map((t) => t.textContent)).toEqual(['They told you', 'From the card', 'From their website', 'Assumption']);
    expect(tags.map((t) => t.className)).toEqual(['scr-src scr-src-told', 'scr-src scr-src-card', 'scr-src scr-src-website', 'scr-src scr-src-assumption']);
    expect(text()).toContain('https://brightline.example/about');
    expect(text()).toContain('Read 1 page of their website.');
  });

  it('fit: every offering with a bar and its rating word', async () => {
    await ready();
    const rows = Array.from(container.querySelectorAll('.scr-fit li'));
    expect(rows.map((r) => [r.querySelector('.scr-fit-label')?.textContent, r.querySelector('.scr-level')?.textContent, r.querySelector('.scr-bar')?.className])).toEqual([
      ['Corporate training', 'High', 'scr-bar scr-bar-high'], ['Enterprise AI services', 'Possible', 'scr-bar scr-bar-possible'],
      ['Forward deployed AI engineer program', 'Low', 'scr-bar scr-bar-low'],
    ]);
    expect(rows[0].querySelector('.scr-bar')?.getAttribute('aria-hidden')).toBe('true');
  });

  it('their card includes, To, and the safety line with their first name', async () => {
    await ready();
    expect(Array.from(container.querySelectorAll('.scr-checks li')).map((l) => l.textContent)).toEqual(REVIEW.includes);
    expect(text()).toContain('To: jordan@brightline.example');
    expect(container.querySelector('.scr-safety')?.textContent?.trim()).toBe('Nothing reaches Jordan until you approve it.');
  });

  it('boundaries: no email and no first name are said plainly', async () => {
    await ready({ ...REVIEW, contact: { ...REVIEW.contact, email: null, first_name: null } });
    expect(text()).toContain('To: No email on file');
    expect(container.querySelector('.scr-safety')?.textContent?.trim()).toBe('Nothing reaches them until you approve it.');
  });
});

describe('Preview their card', () => {
  it('shows exactly the stored recipient card, and none of the private review lines', async () => {
    await ready();
    expect(container.querySelector('.rc-card')).toBeNull();
    await click(button('Preview their card'));
    const card = container.querySelector('.rc-card')!;
    expect(card.querySelector('h3')?.textContent).toBe(REVIEW.card.greeting);
    expect(card.textContent).toContain(REVIEW.card.intro);
    expect(card.textContent).toContain('Prepared for Brightline Tile Co');
    expect(Array.from(card.querySelectorAll('.rc-opps li b')).map((b) => b.textContent)).toEqual(REVIEW.card.opportunities.map((o) => o.title));
    expect(Array.from(card.querySelectorAll('.rc-tag')).map((t) => t.textContent)).toEqual(REVIEW.card.opportunities.map((o) => o.tag));
    expect(Array.from(card.querySelectorAll('.rc-ways li')).map((l) => l.textContent)).toEqual(['Corporate training You asked about this', 'Public speaking']);
    expect(card.textContent).toContain(REVIEW.card.preparedBy);
    for (const s of REVIEW.statements) expect(card.textContent).not.toContain(s.text);
    for (const f of REVIEW.fit) expect(card.textContent).not.toContain(f.why);
    expect(card.textContent).not.toMatch(/High|Possible|Low/);
    await click(button('Hide their card'));
    expect(container.querySelector('.rc-card')).toBeNull();
  });
});

describe('edit and Save for later', () => {
  it('saves the edited draft at the revision on screen and says nothing was sent', async () => {
    await ready();
    const edited = REVIEW.draft.body.replace('Great meeting you.', 'Great meeting you. Let me know what you think.');
    mockSave.mockResolvedValue({ review: { ...REVIEW, revision: 2, draft: { ...REVIEW.draft, body: edited } }, outcome: 'saved' });
    typeInto(container.querySelector('textarea'), edited);
    await click(button('Save for later'));
    expect(mockSave).toHaveBeenCalledWith(ID, 1, { subject: REVIEW.draft.subject, body: edited });
    expect(text()).toContain('Saved for later. Nothing was sent.');
    expect((container.querySelector('textarea') as HTMLTextAreaElement).value).toBe(edited);
  });

  it('an unchanged draft saves without a call; a saved draft with problems lists them', async () => {
    await ready();
    await click(button('Save for later'));
    expect(mockSave).not.toHaveBeenCalled();
    expect(text()).toContain('Saved for later. Nothing was sent.');
    mockSave.mockResolvedValue({ review: { ...REVIEW, revision: 2, problems: ['a number or figure (the email carries no figures)'] }, outcome: 'saved' });
    typeInto(container.querySelector('input'), 'Jordan, 40 ideas');
    await click(button('Save for later'));
    expect(text()).toContain('Before you approve:');
    expect(text()).toContain('a number or figure (the email carries no figures)');
    expect(text()).toContain('Saved. Fix the draft before approving. Nothing was sent.');
  });

  it('a stale screen says so and reloads the draft on request', async () => {
    await ready();
    mockSave.mockRejectedValue(refusal('Stale'));
    typeInto(container.querySelector('textarea'), `${REVIEW.draft.body} More.`);
    await click(button('Save for later'));
    expect(container.querySelector('[role="alert"]')?.textContent).toBe('This draft changed on another screen. Reload it before you continue.');
    mockGet.mockResolvedValue({ review: { ...REVIEW, revision: 3 } });
    await click(button('Reload the draft'));
    expect(mockGet).toHaveBeenCalledTimes(2);
    expect(button('Reload the draft')).toBeUndefined();
  });

  it('a failed save never claims success', async () => {
    await ready();
    mockSave.mockRejectedValue(new Error('network'));
    typeInto(container.querySelector('textarea'), `${REVIEW.draft.body} More.`);
    await click(button('Save for later'));
    expect(container.querySelector('[role="alert"]')?.textContent).toBe('That did not save. Try again; nothing was sent.');
    expect(text()).not.toContain('Saved for later');
  });
});

describe('Approve and send', () => {
  const SENT_REVIEW: Review = { ...REVIEW, approved: true, sent_at: '2027-02-18T21:05:00.000Z', contact: { ...REVIEW.contact, status: 'sent' } };

  it('the time sent is always said in Central, whatever zone the browser is in', () => {
    const spy = jest.spyOn(Date.prototype, 'toLocaleString');
    sentAt('2027-07-01T17:00:00.000Z');
    expect(spy).toHaveBeenCalledWith('en-US', expect.objectContaining({ timeZone: 'America/Chicago' }));
    spy.mockRestore();
  });

  it('says before the tap that it goes out right away and once', async () => {
    await ready();
    expect(text()).toContain('Approve and send emails Jordan right away, from your address, with a copy to you. It goes out once.');
  });

  it('sends the revision on screen, says where it went, and the draft becomes read-only with the time sent (Central)', async () => {
    await ready();
    mockApprove.mockResolvedValue({ review: SENT_REVIEW, outcome: 'sent' });
    await click(button('Approve and send'));
    expect(mockApprove).toHaveBeenCalledWith(ID, 1, 'jordan@brightline.example');
    expect(mockSave).not.toHaveBeenCalled();
    expect(text()).toContain('Sent to jordan@brightline.example. A copy is in your inbox.');
    expect(text()).toContain('Sent to jordan@brightline.example on Feb 18, 3:05 PM CST. A copy went to your inbox.');
    expect(button('Approve and send')).toBeUndefined();
    expect(button('Save for later')).toBeUndefined();
    expect((container.querySelector('textarea') as HTMLTextAreaElement).readOnly).toBe(true);
    expect(text()).not.toContain('Nothing reaches Jordan');
  });

  it('sends the To address shown, and an address changed since the screen loaded says so, sends nothing and offers a reload', async () => {
    await ready();
    expect(text()).toContain('To: jordan@brightline.example');
    mockApprove.mockRejectedValueOnce(refusal('RecipientChanged'));
    await click(button('Approve and send'));
    expect(mockApprove).toHaveBeenCalledWith(ID, 1, 'jordan@brightline.example');
    expect(container.querySelector('[role="alert"]')?.textContent).toBe('Their email address was changed since this screen loaded. Nothing was sent. Reload it and check the To line.');
    expect(text()).not.toContain('Sent to');
    mockGet.mockResolvedValue({ review: { ...REVIEW, contact: { ...REVIEW.contact, email: 'jordan@elsewhere.example' } } });
    await click(button('Reload the draft'));
    expect(text()).toContain('To: jordan@elsewhere.example');
  });

  it('a send that did not go out says why, keeps the draft editable, and offers Try sending again', async () => {
    await ready();
    mockApprove.mockResolvedValueOnce({ review: { ...REVIEW, approved: true, send_error: 'SendStopped' }, outcome: 'send_failed' });
    await click(button('Approve and send'));
    expect(container.querySelector('[role="alert"]')?.textContent).toBe('Sending is paused right now. Nothing was sent.');
    expect(text()).not.toContain('Sent to');
    expect((container.querySelector('textarea') as HTMLTextAreaElement).readOnly).toBe(false);
    mockApprove.mockResolvedValueOnce({ review: SENT_REVIEW, outcome: 'sent' });
    await click(button('Try sending again'));
    expect(mockApprove).toHaveBeenCalledTimes(2);
    expect(text()).toContain('A copy went to your inbox.');
  });

  it('an interrupted send offers Try sending again and says it will not send twice', async () => {
    await ready({ ...REVIEW, approved: true, send_error: 'Interrupted' });
    expect(container.querySelector('[role="alert"]')?.textContent).toBe('An earlier send was interrupted before it finished. Try sending again; it will not send twice.');
    expect(button('Try sending again')?.disabled).toBe(false);
    mockApprove.mockResolvedValueOnce({ review: SENT_REVIEW, outcome: 'sent' });
    await click(button('Try sending again'));
    expect(text()).toContain('A copy went to your inbox.');
  });

  it('an unknown send failure still says nothing was sent; an in-flight one does not claim that', async () => {
    await ready({ ...REVIEW, approved: true, send_error: 'UpstreamUnavailable' });
    expect(container.querySelector('[role="alert"]')?.textContent).toBe('The email did not go out. Nothing was sent. Try again.');
    act(() => { root?.unmount(); }); root = null;
    await ready({ ...REVIEW, approved: true, send_error: 'InFlight' });
    expect(container.querySelector('[role="alert"]')?.textContent).toMatch(/^An earlier try is still marked as sending/);
    expect(container.querySelector('[role="alert"]')?.textContent).not.toContain('Nothing was sent');
  });

  it('while another tap is sending, both buttons wait and Check again reloads; a Sent refusal reloads to show it went out', async () => {
    await ready({ ...REVIEW, approved: true, sending: true });
    expect(button('Approve and send')?.disabled).toBe(true);
    expect(button('Save for later')?.disabled).toBe(true);
    expect(text()).toContain('This follow-up is being sent now.');
    mockGet.mockResolvedValue({ review: SENT_REVIEW });
    await click(button('Check again'));
    expect(text()).toContain('on Feb 18, 3:05 PM CST');
    act(() => { root?.unmount(); }); root = null;
    await ready();
    mockApprove.mockRejectedValue(refusal('Sent'));
    mockGet.mockResolvedValue({ review: SENT_REVIEW });
    await click(button('Approve and send'));
    await flush();
    expect(text()).toContain('This follow-up was already sent.');
    expect(text()).toContain('A copy went to your inbox.');
  });

  it('an edited draft is saved first, then the new revision is approved', async () => {
    await ready();
    const edited = `${REVIEW.draft.body}\nCheers to the busy season.`;
    mockSave.mockResolvedValue({ review: { ...REVIEW, revision: 2, draft: { ...REVIEW.draft, body: edited } }, outcome: 'saved' });
    mockApprove.mockResolvedValue({ review: { ...REVIEW, revision: 2, approved: true, draft: { ...REVIEW.draft, body: edited } }, outcome: 'approved' });
    typeInto(container.querySelector('textarea'), edited);
    await click(button('Approve and send'));
    expect(mockSave).toHaveBeenCalledWith(ID, 1, { subject: REVIEW.draft.subject, body: edited });
    expect(mockApprove).toHaveBeenCalledWith(ID, 2, 'jordan@brightline.example');
  });

  it('sends the address Ali saw, not one that arrived with the save: an address edited meanwhile is the server\'s to refuse', async () => {
    await ready();
    const edited = `${REVIEW.draft.body}\nCheers to the busy season.`;
    mockSave.mockResolvedValue({ review: { ...REVIEW, revision: 2, contact: { ...REVIEW.contact, email: 'jordan@elsewhere.example' }, draft: { ...REVIEW.draft, body: edited } }, outcome: 'saved' });
    mockApprove.mockRejectedValueOnce(refusal('RecipientChanged'));
    typeInto(container.querySelector('textarea'), edited);
    await click(button('Approve and send'));
    expect(mockApprove).toHaveBeenCalledWith(ID, 2, 'jordan@brightline.example');
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('Nothing was sent.');
  });

  it('a draft with problems is not approved; a refused approval says why; an expired card cannot be approved', async () => {
    await ready({ ...REVIEW, problems: ['em dash'] });
    await click(button('Approve and send'));
    expect(mockApprove).not.toHaveBeenCalled();
    expect(text()).toContain('Fix the draft before approving.');
    act(() => { root?.unmount(); }); root = null;
    await ready();
    mockApprove.mockRejectedValue(refusal('DraftProblems'));
    await click(button('Approve and send'));
    expect(text()).toContain('Fix the draft before approving.');
    act(() => { root?.unmount(); }); root = null;
    await ready({ ...REVIEW, expired: true });
    expect(button('Approve and send')?.disabled).toBe(true);
    expect(text()).toContain('This card has expired. Prepare it again.');
  });
});
