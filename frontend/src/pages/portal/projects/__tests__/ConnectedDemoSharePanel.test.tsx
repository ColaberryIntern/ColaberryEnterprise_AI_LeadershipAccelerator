import React from 'react';
import { createRoot, Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';
import ConnectedDemoSharePanel from '../ConnectedDemoSharePanel';
import * as shareApi from '../connectedDemoShareApi';
import { ConnectedDemoShareRequestError, type ConnectedDemoShareState } from '../connectedDemoShareApi';
import { pickFile, settles, slowTheFileReader } from './testEnv/filePickHarness';

/**
 * The student's publish control.
 *
 * Three properties carry this file, and two of them are negative:
 *
 *  1. It renders NO link unless the demo is published. A link that 404s is worse than no link,
 *     and the published state is the only one the backend returns a url for.
 *  2. It cannot be asked to publish a demo that does not exist yet without a data model. The
 *     button stays disabled until a valid file is picked, so the 400 is prevented rather than
 *     handled.
 *  3. Unpublishing does not destroy the demo, which is what makes it reversible. Asserted through
 *     the request it sends and the state it then shows.
 *
 * This repo has no @testing-library; tests render through react-dom/client + act and read
 * `container.textContent` (see `components/admin/agentDetailV2/__tests__`).
 */
jest.mock('../connectedDemoShareApi', () => {
  const actual = jest.requireActual('../connectedDemoShareApi');
  return {
    ...actual,
    getConnectedDemoShare: jest.fn(),
    setConnectedDemoShare: jest.fn(),
    getDemoPublishReview: jest.fn(),
  };
});

const PROJECT = '11111111-1111-4111-8111-111111111111';

const state = (over: Partial<ConnectedDemoShareState> = {}): ConnectedDemoShareState => ({
  project_id: PROJECT,
  enabled: false,
  url: null,
  has_spec: false,
  event_count: 0,
  // Explicit rather than omitted: the default case is a student-built project that does need the
  // file, and leaving the field out would also exercise the stale-bundle path by accident.
  can_publish_without_data_model: false,
  platform_demo_version: null,
  ...over,
});

const PUBLISHED = state({ enabled: true, url: '/api/public/demo/tok-abc', has_spec: true, event_count: 5 });
const GENERATED = state({ enabled: false, url: null, has_spec: true, event_count: 5 });
const NOTHING = state();
/**
 * A platform-built project: nothing stored on the project row yet, and a demo in the artifact
 * store that publishing adopts. The combination `has_spec: false` with
 * `can_publish_without_data_model: true` is what only this case produces.
 */
const ADOPTABLE = state({ can_publish_without_data_model: true, platform_demo_version: 4 });

let container: HTMLDivElement;
let root: Root;

const api = shareApi as jest.Mocked<typeof shareApi>;

async function render(hasStory = true): Promise<void> {
  container = document.createElement('div');
  document.body.appendChild(container);
  await act(async () => {
    root = createRoot(container);
    root.render(<ConnectedDemoSharePanel projectId={PROJECT} hasConnectedDemoStory={hasStory} />);
  });
}

const links = (): HTMLAnchorElement[] => Array.from(container.querySelectorAll('a[href]'));
const buttonSaying = (text: string): HTMLButtonElement | undefined =>
  Array.from(container.querySelectorAll('button'))
    .find((b) => (b.textContent || '').toLowerCase().includes(text.toLowerCase())) as HTMLButtonElement | undefined;

/*
 * The file picker's waiting rules live in `testEnv/filePickHarness`, which explains why a fixed
 * tick was never a safe wait (RND-29). `pick` binds the harness to this suite's container.
 */
const pick = (file: File): Promise<void> => pickFile(container, file);
const publishButtonEnabled = (): boolean => buttonSaying('build and publish')?.disabled === false;
const says = (text: string) => (): boolean => (container.textContent || '').includes(text);

/*
 * By default the review is UNAVAILABLE in these tests, which keeps every assertion written before
 * it existed meaning the same thing. It is also the behavior worth defaulting to: a panel whose
 * secondary read failed must still publish, so "review missing" is the state that must never
 * block. The tests that care about the review opt in by resolving this mock.
 */
beforeEach(() => {
  api.getDemoPublishReview.mockRejectedValue(new Error('no review in this test'));
});

afterEach(() => {
  act(() => { root?.unmount(); });
  container?.remove();
  jest.clearAllMocks();
});

describe('whether it renders at all', () => {
  it('renders nothing for a build with no story AND no demo of any kind', async () => {
    // Still the governing negative: a control for a demo that does not exist would be a promise
    // nothing can keep. What changed is WHY it is known to be absent. The panel now asks, because
    // a platform-built project has no STORY-900 row and does have a demo, and only the server can
    // tell those two apart. So the card is withheld on the answer rather than on the prop.
    api.getConnectedDemoShare.mockResolvedValue(NOTHING);
    await render(false);
    expect(container.textContent).toBe('');
    expect(api.getConnectedDemoShare).toHaveBeenCalledWith(PROJECT);
  });

  it('renders for a PLATFORM-built project: no story on the board, but a demo to publish', async () => {
    // The case that had no control at all. Without this the projects the platform builds are
    // exactly the projects that can never get a permanent public link.
    api.getConnectedDemoShare.mockResolvedValue(ADOPTABLE);
    await render(false);
    expect(container.textContent).toContain('Your demo link');
    expect(buttonSaying('Publish my demo')).toBeDefined();
    // And it does NOT ask for a file the student has no repository to take it from.
    expect(container.querySelectorAll('input[type="file"]')).toHaveLength(0);
  });

  it('publishes a platform-built demo without sending a data model', async () => {
    api.getConnectedDemoShare.mockResolvedValue(ADOPTABLE);
    api.setConnectedDemoShare.mockResolvedValue(
      state({ enabled: true, url: '/api/public/demo/tok-xyz', has_spec: true, event_count: 16, can_publish_without_data_model: true }),
    );
    await render(false);
    await act(async () => { buttonSaying('Publish my demo')!.click(); });
    expect(api.setConnectedDemoShare).toHaveBeenCalledWith(PROJECT, true, undefined);
    expect(links().map((a) => a.getAttribute('href'))).toContain('/api/public/demo/tok-xyz');
  });

  it('still asks a student-built project for the data model, so the two cases stay distinct', async () => {
    // The other direction. If `can_publish_without_data_model` were read as "true unless stated",
    // this project would get a publish button that can only refuse.
    api.getConnectedDemoShare.mockResolvedValue(NOTHING);
    await render(true);
    expect(container.querySelectorAll('input[type="file"]')).toHaveLength(1);
    // The build-and-publish button, not the adopt one. Matched on the word the two do not share,
    // because `buttonSaying` is a substring match and "Build and publish my demo" contains
    // "publish my demo" - an earlier version of this assertion passed for the wrong reason.
    expect(buttonSaying('Build and publish')).toBeDefined();
  });

  it('treats a response with the field ABSENT as needing the file (stale bundle, new backend)', async () => {
    const legacy = { ...NOTHING };
    delete (legacy as { can_publish_without_data_model?: boolean }).can_publish_without_data_model;
    api.getConnectedDemoShare.mockResolvedValue(legacy);
    await render(true);
    expect(container.querySelectorAll('input[type="file"]')).toHaveLength(1);
  });

  it('renders and reads the state for a build that has the story', async () => {
    api.getConnectedDemoShare.mockResolvedValue(NOTHING);
    await render(true);
    expect(api.getConnectedDemoShare).toHaveBeenCalledWith(PROJECT);
    expect(container.textContent).toContain('Your demo link');
  });
});

describe('published', () => {
  it('shows the link the server gave, opening safely', async () => {
    api.getConnectedDemoShare.mockResolvedValue(PUBLISHED);
    await render();
    expect(links()).toHaveLength(1);
    expect(links()[0].getAttribute('href')).toBe('/api/public/demo/tok-abc');
    expect(links()[0].getAttribute('rel')).toContain('noopener');
    expect(container.textContent).toContain('5 moments');
  });

  it('copies an ABSOLUTE link, because a relative one is useless to whoever it is pasted to', async () => {
    const writeText = jest.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    api.getConnectedDemoShare.mockResolvedValue(PUBLISHED);
    await render();
    await act(async () => { buttonSaying('copy link')!.click(); });
    expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/api/public/demo/tok-abc`);
    // Not the bare path: that is the mutation an independent verifier left in place unnoticed.
    expect(writeText).not.toHaveBeenCalledWith('/api/public/demo/tok-abc');
  });

  it('offers Unpublish, and says the demo survives it', async () => {
    api.getConnectedDemoShare.mockResolvedValue(PUBLISHED);
    await render();
    expect(buttonSaying('unpublish')).toBeDefined();
    expect(container.textContent).toContain('takes the link away');
  });

  it('unpublishing sends enabled:false with NO data model, and then shows no link', async () => {
    api.getConnectedDemoShare.mockResolvedValue(PUBLISHED);
    api.setConnectedDemoShare.mockResolvedValue(GENERATED);
    await render();
    await act(async () => { buttonSaying('unpublish')!.click(); });
    expect(api.setConnectedDemoShare).toHaveBeenCalledWith(PROJECT, false, undefined);
    // The state it lands in is "built, not published", so the link is gone and Publish is back.
    expect(links()).toHaveLength(0);
    expect(buttonSaying('publish my demo')).toBeDefined();
  });
});

describe('generated but not published', () => {
  it('shows NO link, and says the demo is private', async () => {
    api.getConnectedDemoShare.mockResolvedValue(GENERATED);
    await render();
    expect(links()).toHaveLength(0);
    expect(container.textContent).toContain('built and private');
  });

  it('publishes without asking for a data model again', async () => {
    // Sending it would regenerate a demo the student has already looked at, and a regenerated
    // demo is a different demo.
    api.getConnectedDemoShare.mockResolvedValue(GENERATED);
    api.setConnectedDemoShare.mockResolvedValue(PUBLISHED);
    await render();
    await act(async () => { buttonSaying('publish my demo')!.click(); });
    expect(api.setConnectedDemoShare).toHaveBeenCalledWith(PROJECT, true, undefined);
    expect(links()[0].getAttribute('href')).toBe('/api/public/demo/tok-abc');
  });

  it('offers no file picker, because there is nothing to generate', async () => {
    api.getConnectedDemoShare.mockResolvedValue(GENERATED);
    await render();
    expect(container.querySelectorAll('input[type="file"]')).toHaveLength(0);
  });
});

describe('no demo yet', () => {
  it('asks for the data model and keeps the button disabled until one is picked', async () => {
    // The 400 prevented rather than handled: the request the server would refuse cannot be sent.
    api.getConnectedDemoShare.mockResolvedValue(NOTHING);
    await render();
    expect(container.textContent).toContain('command-center/data-model.json');
    expect(container.querySelectorAll('input[type="file"]')).toHaveLength(1);
    const button = buttonSaying('build and publish')!;
    expect(button.disabled).toBe(true);
    expect(links()).toHaveLength(0);
  });

  it('enables the button and posts the PARSED file once a valid data model is picked', async () => {
    api.getConnectedDemoShare.mockResolvedValue(NOTHING);
    api.setConnectedDemoShare.mockResolvedValue(PUBLISHED);
    await render();

    const model = { app_name: 'Dispatch console', tables: [{ name: 'shift' }] };
    const file = new File([JSON.stringify(model)], 'data-model.json', { type: 'application/json' });
    await pick(file);
    await settles('enabled the publish button', publishButtonEnabled);

    const button = buttonSaying('build and publish')!;
    expect(button.disabled).toBe(false);
    await act(async () => { button.click(); });
    // Parsed, not raw text: the backend contract takes a document, not a string.
    expect(api.setConnectedDemoShare).toHaveBeenCalledWith(PROJECT, true, model);
    expect(links()[0].getAttribute('href')).toBe('/api/public/demo/tok-abc');
  });

  it('refuses a file too large to be a data model, before any upload is attempted', async () => {
    /*
     * The guard is a kindness, not a security control: the server would refuse it anyway. What
     * it buys is that nobody waits on a megabytes-long upload that was never going to be
     * accepted. Pinned because an independent verifier turned the condition into `if (false)`
     * and every test stayed green.
     */
    api.getConnectedDemoShare.mockResolvedValue(NOTHING);
    await render();
    const big = new File(['x'.repeat(10)], 'huge.json', { type: 'application/json' });
    Object.defineProperty(big, 'size', { value: 2_000_000 });
    await pick(big);
    /*
     * Waits for the refusal rather than for the button, because "still disabled" is also true
     * before the panel has done anything at all. The message is the only positive evidence that
     * the guard is what disabled it.
     */
    await settles('refused the oversized file', says('too large to be a data model'));
    expect(container.textContent).toContain('too large to be a data model');
    expect(buttonSaying('build and publish')!.disabled).toBe(true);
    expect(api.setConnectedDemoShare).not.toHaveBeenCalled();
  });

  it('accepts a file just under the ceiling, so the guard is a bound and not a wall', async () => {
    // The other direction. A guard that refused everything would satisfy the case above.
    api.getConnectedDemoShare.mockResolvedValue(NOTHING);
    await render();
    const ok = new File([JSON.stringify({ app_name: 'x' })], 'data-model.json', { type: 'application/json' });
    Object.defineProperty(ok, 'size', { value: 999_999 });
    await pick(ok);
    // This is the assertion that used to flake, and the wait is now the one it needs.
    await settles('accepted the file just under the ceiling', publishButtonEnabled);
    expect(container.textContent).not.toContain('too large');
    expect(buttonSaying('build and publish')!.disabled).toBe(false);
  });

  it('refuses a file that is not JSON, says so, and leaves the button disabled', async () => {
    api.getConnectedDemoShare.mockResolvedValue(NOTHING);
    await render();
    const file = new File(['not json at all'], 'notes.txt', { type: 'text/plain' });
    await pick(file);
    await settles('reported the file as unparseable', says('not valid JSON'));
    expect(container.textContent).toContain('not valid JSON');
    expect(buttonSaying('build and publish')!.disabled).toBe(true);
    expect(api.setConnectedDemoShare).not.toHaveBeenCalled();
  });

  it('accepts the file when the reader is SLOW, so the wait is on the result and not the clock', async () => {
    /*
     * RND-29, pinned. The four tests above wait for their condition rather than for one tick,
     * and this is the test that holds them to it: the reader announces three macrotasks late, on
     * purpose, which is what a loaded CI runner does to the real one. Revert any of those waits
     * to a fixed tick and this fails every single run, in place of the one-in-ten red check that
     * taxed two unrelated pull requests before the wait was fixed.
     */
    const restore = slowTheFileReader(3);
    try {
      api.getConnectedDemoShare.mockResolvedValue(NOTHING);
      await render();
      const ok = new File([JSON.stringify({ app_name: 'x' })], 'data-model.json', { type: 'application/json' });
      Object.defineProperty(ok, 'size', { value: 999_999 });
      await pick(ok);
      await settles('accepted the file from a slow reader', publishButtonEnabled);
      expect(buttonSaying('build and publish')!.disabled).toBe(false);
    } finally {
      restore();
    }
  });
});

describe('what it says when the server refuses', () => {
  it('shows the producer refusal as the student\'s problem to fix, not as our failure', async () => {
    api.getConnectedDemoShare.mockResolvedValue(GENERATED);
    api.setConnectedDemoShare.mockRejectedValue(
      new ConnectedDemoShareRequestError('refused_content', 'That data model could not be turned into a demo.'),
    );
    await render();
    await act(async () => { buttonSaying('publish my demo')!.click(); });
    expect(container.textContent).toContain('could not be turned into a demo');
    // And it did not pretend to publish: still no link.
    expect(links()).toHaveLength(0);
  });

  it('stays quiet about a 404, which is just a project with no demo row yet', async () => {
    api.getConnectedDemoShare.mockRejectedValue(
      new ConnectedDemoShareRequestError('not_found', 'This project could not be found.'),
    );
    await render();
    // No error text of ANY kind. Asserting only that one phrase is absent let a mutation that
    // reported every failure, 404 included, survive: it showed a different sentence.
    expect(container.querySelector('[role="alert"]')).toBeNull();
    expect(container.textContent).not.toContain('could not be found');
    expect(container.textContent).not.toContain('Could not read your demo settings');
    // It still offers the way forward rather than a dead panel.
    expect(container.querySelectorAll('input[type="file"]')).toHaveLength(1);
  });

  it('says something when the read genuinely fails', async () => {
    api.getConnectedDemoShare.mockRejectedValue(
      new ConnectedDemoShareRequestError('unknown', 'boom'),
    );
    await render();
    expect(container.textContent).toContain('Could not read your demo settings');
  });
});

/*
 * THE PRE-PUBLISH REVIEW.
 *
 * The property that carries this block is the asymmetry: the review BLOCKS only when it actually
 * found the client's wording. Every other outcome, including the review failing to load and the
 * review having nothing to compare against, must leave publishing possible. A reading aid that
 * can refuse to publish is a worse bug than the leak it was added to catch, and a tick-box
 * demanded of students who have no client at all is how a real warning stops being read.
 */
describe('ConnectedDemoSharePanel: the pre-publish review', () => {
  const review = (over: Partial<shareApi.DemoPublishReview> = {}): shareApi.DemoPublishReview => ({
    project_id: PROJECT,
    prose: [{ path: 'app.descriptor', text: 'From drawing takeoff to a signed millwork quote' }],
    overlaps: [],
    strings_scanned: 40,
    statements_compared: 12,
    compared: true,
    spec_source: 'build_artifact',
    published: false,
    understanding_missing: false,
    ...over,
  });

  const LIFTED: shareApi.DemoPublishOverlap = {
    path: 'screens.quotes.blurb',
    shared: 'quotes sit for three days before anyone prices them',
    words: 9,
    statement: { label: 'pain (their words)', text: 'our quotes sit for three days before anyone prices them', verbatim: true },
  };

  it('holds publishing until the reader says the lifted wording is fine', async () => {
    api.getConnectedDemoShare.mockResolvedValue(ADOPTABLE);
    api.getDemoPublishReview.mockResolvedValue(review({ overlaps: [LIFTED], compared: false }));
    await render();

    expect(container.textContent).toContain('1 place reuses');
    expect(container.textContent).toContain('quotes sit for three days before anyone prices them');
    expect(container.textContent).toContain('their words');
    expect(buttonSaying('publish my demo')?.disabled).toBe(true);

    const box = container.querySelector('input[type="checkbox"]') as HTMLInputElement;
    expect(box).toBeTruthy();
    // `box.click()` rather than setting `.checked` and firing a synthetic change: React keeps its
    // own value tracker for a controlled checkbox, so a hand-set property with a dispatched
    // `change` never reaches `onChange` and the assertion below fails against working code.
    await act(async () => { box.click(); });

    expect(buttonSaying('publish my demo')?.disabled).toBe(false);
  });

  it('counts the places rather than saying "1 place" for several', async () => {
    api.getConnectedDemoShare.mockResolvedValue(ADOPTABLE);
    api.getDemoPublishReview.mockResolvedValue(review({
      overlaps: [LIFTED, { ...LIFTED, path: 'events[2].why' }],
      compared: false,
    }));
    await render();
    expect(container.textContent).toContain('2 places reuse');
  });

  it('publishes freely when the comparison ran and found nothing, and says what it checked', async () => {
    api.getConnectedDemoShare.mockResolvedValue(ADOPTABLE);
    api.getDemoPublishReview.mockResolvedValue(review());
    await render();

    expect(container.textContent).toContain('Checked against 12 things your client said');
    expect(container.querySelector('input[type="checkbox"]')).toBeNull();
    expect(buttonSaying('publish my demo')?.disabled).toBe(false);
  });

  it('refuses to call "nothing to compare" a pass, and still does not block', async () => {
    api.getConnectedDemoShare.mockResolvedValue(ADOPTABLE);
    api.getDemoPublishReview.mockResolvedValue(review({
      statements_compared: 0,
      compared: false,
      understanding_missing: true,
    }));
    await render();

    expect(container.textContent).toContain('No client interview is on file');
    expect(container.textContent).toContain('This is not a pass');
    expect(buttonSaying('publish my demo')?.disabled).toBe(false);

    /*
     * The assertion this block exists for, and the one it was missing: a review that could not
     * run must NOT also carry the reassuring sentence. A mutation that merged the two branches
     * passed every other test here, and the result would have told the reader "none of their
     * wording appears in the demo" about a comparison that never happened. That is the precise
     * false reassurance the whole review exists to prevent, so it is pinned negatively.
     */
    expect(container.textContent).not.toContain('None of their wording appears');
    expect(container.textContent).not.toContain('Checked against');
  });

  it('distinguishes an interview that exists but was too thin from one that is absent', async () => {
    api.getConnectedDemoShare.mockResolvedValue(ADOPTABLE);
    api.getDemoPublishReview.mockResolvedValue(review({
      statements_compared: 0,
      compared: false,
      understanding_missing: false,
    }));
    await render();
    expect(container.textContent).toContain('had nothing long enough to compare');
    expect(container.textContent).not.toContain('No client interview is on file');
    // Same negative as above: thin is not clean either.
    expect(container.textContent).not.toContain('None of their wording appears');
  });

  it('publishes when the review itself failed to load, and shows no review at all', async () => {
    api.getConnectedDemoShare.mockResolvedValue(ADOPTABLE);
    api.getDemoPublishReview.mockRejectedValue(new Error('network'));
    await render();

    expect(container.querySelector('[data-testid="demo-publish-review"]')).toBeNull();
    expect(buttonSaying('publish my demo')?.disabled).toBe(false);
  });

  it('shows the demo prose on request and not before, so the card stays readable', async () => {
    api.getConnectedDemoShare.mockResolvedValue(ADOPTABLE);
    api.getDemoPublishReview.mockResolvedValue(review());
    await render();

    expect(container.querySelector('[data-testid="demo-publish-review-prose"]')).toBeNull();
    await act(async () => {
      buttonSaying('what the demo says in public')?.dispatchEvent(new Event('click', { bubbles: true }));
    });
    expect(container.querySelector('[data-testid="demo-publish-review-prose"]')).toBeTruthy();
    expect(container.textContent).toContain('From drawing takeoff to a signed millwork quote');
  });

  it('never asks for the review on an already published demo, whose link is already out', async () => {
    api.getConnectedDemoShare.mockResolvedValue(PUBLISHED);
    await render();
    expect(api.getDemoPublishReview).not.toHaveBeenCalled();
  });

  it('never asks for the review when there is no demo to read', async () => {
    api.getConnectedDemoShare.mockResolvedValue(NOTHING);
    await render();
    expect(api.getDemoPublishReview).not.toHaveBeenCalled();
  });

  it('reviews a student-built demo too, not just a platform-built one', async () => {
    api.getConnectedDemoShare.mockResolvedValue(GENERATED);
    api.getDemoPublishReview.mockResolvedValue(review({ overlaps: [LIFTED], compared: false }));
    await render();
    expect(api.getDemoPublishReview).toHaveBeenCalledWith(PROJECT);
    expect(buttonSaying('publish my demo')?.disabled).toBe(true);
  });
});
