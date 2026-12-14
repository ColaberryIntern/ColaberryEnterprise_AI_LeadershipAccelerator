/**
 * The three product-demo defects an enterprise test client found on 2026-12-12, each pinned so it
 * cannot return quietly. Ali's words, verbatim, because they are the test names' only authority:
 *
 *   "It never specified exactly what it was building for me."
 *   "It didn't allow me to see and play with it."
 *   "it's using incorrect logos on the Colaberry Enterprise branding."
 *
 * Every assertion here failed against the brief that produced that deck. The suite is written
 * against `productDemoPrompt` and `platformProductDemoPrompt` rather than against a rendered page,
 * because none of the three was the runner disobeying: each was the brief asking for the wrong
 * thing, asking for nothing, or asking for an asset it did not supply.
 */
import { productDemoPrompt, PRODUCT_DEMO_ACCEPTANCE } from '../productDemoStory';
import { platformProductDemoPrompt } from '../platformBuild/prompts';
import { checkProductDemo } from '../platformBuild/uploadContract';
import { resolveServePath } from '../platformBuild/serveMap';
import { ENTERPRISE_LOCKUP_HTML, ENTERPRISE_MARK_SIGNATURE } from '../colaberryMark';
import type { BuildPlan, PlanStory } from '../planContract';
import type { PlanFormFactor } from '../planFormFactor';

/**
 * A plan shaped like the one that shipped the defect: more stories than screens, several stories
 * sharing one workspace. 14 workspace stories across 5 places is the real ratio from project
 * a7df001e, and it is the whole reason the story list and the screen list have to differ.
 */
function planWith(opts: { formFactor?: PlanFormFactor | null } = {}): BuildPlan {
  const place = (id: string, ref: string, title: string): PlanStory => ({
    id,
    title,
    release: 'r0',
    requirements: ['FUNC-001'],
    acceptance: ['Given a thing, when it happens, then it works.'],
    workspace: { kind: 'workspace', ref, action: 'review' },
  } as unknown as PlanStory);

  const stories: PlanStory[] = [
    place('STORY-001', 'Call Intake Dashboard', 'Automate call intake'),
    place('STORY-002', 'Call Intake Dashboard', 'Log the caller'),
    place('STORY-003', 'Call Tracking Dashboard', 'Track arrival times'),
    place('STORY-004', 'Invoice Management', 'Draft invoices'),
    place('STORY-005', 'Invoice Management', 'Approve invoices'),
    place('STORY-006', 'Dispatcher Dashboard', 'Warn before the window'),
    place('STORY-007', 'Service Manager Dashboard', 'Contract performance'),
    {
      id: 'STORY-008',
      title: 'Nightly renewal sweep',
      release: 'r1',
      requirements: ['FUNC-002'],
      acceptance: ['Given a night, when it runs, then it sweeps.'],
      workspace: { kind: 'headless', ref: 'renewal-sweep', action: 'run' },
    } as unknown as PlanStory,
  ];

  return {
    project_name: 'Maintenance Agreement Automation System',
    descriptor: 'service contract operations',
    ...(opts.formFactor === undefined ? {} : opts.formFactor === null ? {} : { form_factor: opts.formFactor }),
    requirements: [
      { id: 'FUNC-001', statement: 'Intake calls', kind: 'FUNC', priority: 'must', cluster: 'intake', from_dimensions: [] },
      { id: 'NFR-001', statement: '95% of calls answered', kind: 'NFR', priority: 'must', cluster: 'intake', from_dimensions: [] },
      { id: 'SAFE-001', statement: 'A person releases every invoice', kind: 'SAFE', priority: 'must', cluster: 'billing', from_dimensions: [] },
    ],
    releases: [
      { key: 'r0', name: 'Intake', goal: 'calls land', demo: 'intake', week_start: 1, week_end: 2 },
      { key: 'r1', name: 'Billing', goal: 'invoices flow', demo: 'billing', week_start: 3, week_end: 4 },
    ],
    stories,
  } as unknown as BuildPlan;
}

const WEB_APP: PlanFormFactor = { kind: 'web_app', also: [], note: null };

describe('"It never specified exactly what it was building for me"', () => {
  it('names the asset AND orders it onto the first screen when the plan records one', () => {
    const p = productDemoPrompt(planWith({ formFactor: WEB_APP }));
    expect(p).toContain('**What this product is:** Web application.');
    // The defect was not the missing label. It was that nothing told the runner to PRINT it.
    expect(p).toContain('Put that on the first screen, in those words.');
  });

  it('carries the plan\'s own nuance when it has one, rather than dropping it', () => {
    const p = productDemoPrompt(planWith({
      formFactor: { kind: 'web_app', also: ['mobile_app'], note: 'capture happens on the phone' },
    }));
    expect(p).toContain('Web application, plus Mobile app');
    expect(p).toContain('capture happens on the phone');
  });

  /*
   * UPDATED 2026-12-13, intent kept, wording changed. These three pinned the behaviour of a brief
   * that could only say "Not established", and the whole of Ali's next complaint was that saying
   * only that tells a client nothing. The brief now DERIVES the surfaces from the plan in that
   * case (see planSurfaces.ts). What must not change is the thing these tests were really for:
   * an unanswered question is never presented as an answered one, and is never guessed.
   */
  it('REFUSES to be silent when the plan records nothing: the page must say so', () => {
    const p = productDemoPrompt(planWith({ formFactor: null }));
    expect(p).toContain('**What this product is:** Not established.');
    // Silent is the one thing it may not be. It now says what the plan describes AND that the
    // kind itself was never recorded, which is two statements where there used to be none.
    expect(p).toContain('never formally recorded');
    expect(p).toContain('read from the plan rather than agreed');
    expect(p).toContain('do NOT present it as settled');
  });

  it('treats undecided as a stated answer, not as a licence to guess', () => {
    const p = productDemoPrompt(planWith({ formFactor: { kind: 'undecided', also: [], note: null } }));
    // An explicit `undecided` is somebody's decision to leave it open, NOT an empty field, and
    // the brief must not report it as "never recorded" - that would misdescribe our own work.
    expect(p).toContain('looked at and deliberately left open');
    expect(p).not.toContain('never formally recorded');
    expect(p).not.toContain('Put that on the first screen, in those words.');
  });

  it('is graded on it: a criterion demands the asset kind on the first screen', () => {
    const first = PRODUCT_DEMO_ACCEPTANCE[0];
    expect(first).toContain('kind of digital asset');
    expect(first).toContain('names what is being built');
  });
});

describe('"It didn\'t allow me to see and play with it"', () => {
  it('counts SCREENS, not stories: 7 workspace stories across 5 places is 5 screens', () => {
    const p = productDemoPrompt(planWith({ formFactor: WEB_APP }));
    // The defect verbatim: the old brief said "One walkthrough for each place a person works:"
    // and then listed every story, so a 5-screen product was briefed as 14 walkthroughs.
    expect(p).toContain('This product has **5 screens**');
    expect(p).not.toContain('One walkthrough for each place a person works');
  });

  it('names every distinct place exactly once, with its stories beneath it', () => {
    const p = productDemoPrompt(planWith({ formFactor: WEB_APP }));
    for (const ref of ['Call Intake Dashboard', 'Call Tracking Dashboard', 'Invoice Management',
      'Dispatcher Dashboard', 'Service Manager Dashboard']) {
      expect(p.split(`**${ref}**`).length - 1).toBe(1);
    }
    // Two stories share Invoice Management, so the heading has to say so rather than appear twice.
    expect(p).toContain('**Invoice Management** - the 2 stories that happen here');
    expect(p).toContain('**Call Tracking Dashboard** - the story that happens here');
  });

  it('demands navigation of its own, and says slide stepping is not it', () => {
    const p = productDemoPrompt(planWith({ formFactor: WEB_APP }));
    expect(p).toContain('let the reader MOVE BETWEEN THEM');
    expect(p).toContain('Back and Next through slides is not that');
    expect(p).toContain('reachable in one click from any other');
  });

  it('asks for a drawn screen, not a labelled box', () => {
    const p = productDemoPrompt(planWith({ formFactor: WEB_APP }));
    expect(p).toContain('not a box with its name in it');
  });

  it('still refuses to invent a screen for a plan that has none', () => {
    const headlessOnly = planWith({ formFactor: { kind: 'headless_service', also: [], note: null } });
    const stripped = { ...headlessOnly, stories: (headlessOnly.stories ?? []).filter((s) => s.workspace?.kind !== 'workspace') };
    const p = productDemoPrompt(stripped as BuildPlan);
    expect(p).toContain('no screen of its own');
    expect(p).toContain('Do not invent a screen');
    expect(p).not.toContain('This product has **');
  });

  it('is graded on it: a criterion demands every workspace reachable in one click', () => {
    const joined = PRODUCT_DEMO_ACCEPTANCE.join('\n');
    expect(joined).toContain('reachable in one click from any other');
  });
});

describe('"it\'s using incorrect logos on the Colaberry Enterprise branding"', () => {
  it('SUPPLIES the mark instead of naming one', () => {
    const p = productDemoPrompt(planWith({ formFactor: WEB_APP }));
    // The defect: the brief said "our wordmark" and gave the runner no way to obtain it, so the
    // only available compliance was to invent one. It did.
    expect(p).toContain(ENTERPRISE_LOCKUP_HTML);
    expect(p).toContain(ENTERPRISE_MARK_SIGNATURE);
    expect(p).toContain('#2E6A86');
  });

  it('forbids drawing or approximating one', () => {
    const p = productDemoPrompt(planWith({ formFactor: WEB_APP }));
    expect(p).toContain('Do not draw a Colaberry mark of your own');
    expect(p).toContain('do not approximate this one from memory');
  });

  it('warns that the platform refuses a page without it', () => {
    const p = platformProductDemoPrompt(planWith({ formFactor: WEB_APP }), {});
    expect(p).toContain('refuses a product demo that does not contain that exact geometry');
  });

  it('is graded on it: a criterion demands the supplied geometry, unaltered', () => {
    const joined = PRODUCT_DEMO_ACCEPTANCE.join('\n');
    expect(joined).toContain('the lockup geometry the brief supplies, unaltered');
  });
});

describe('"wasn\'t connected to the Command Center instead it was connected to the mgmt demo"', () => {
  /*
   * The only one of the four that was not a defect when reported: it was Ali's own rule of 29 Nov,
   * which brief 3 cited in its header. Asked rather than changed, and reversed the same day:
   * "yes link the command center too".
   */
  it('links BOTH surfaces, at the paths that work on this surface', () => {
    const p = platformProductDemoPrompt(planWith({ formFactor: WEB_APP }), {});
    expect(p).toContain('Link to BOTH, each in a new tab: the demo as `../demo/`, and the Command Center as `../`');
  });

  it('no longer forbids the link it is now required to carry', () => {
    const p = platformProductDemoPrompt(planWith({ formFactor: WEB_APP }), {});
    expect(p).not.toContain('Do NOT link to the Command Center');
    expect(p).not.toContain('link the demo only');
  });

  it('warns that the repository paths the student brief names would 404 here', () => {
    // The brief below still says `command-center/index.html`, which is right in a repo. Silently
    // contradicting it is how a runner ends up guessing; saying which path wins is not.
    const p = platformProductDemoPrompt(planWith({ formFactor: WEB_APP }), {});
    expect(p).toContain('would 404 on this surface');
    expect(p).toContain('command-center/index.html');
  });

  it('points at a path the serve map actually resolves, so the link is not a dead door', () => {
    // THE reason the demo brief still forbids its own Command Center link: there, the path
    // resolves to nothing. Here it resolves to the Command Center, which is what makes Ali's
    // reversal implementable rather than a broken promise. Asserted against the serve map itself
    // so a change to either side fails rather than shipping a 404 to a client.
    expect(resolveServePath('')).toEqual({ kind: 'cc_file', path: 'index.html' });
    expect(resolveServePath('index.html')).toEqual({ kind: 'cc_file', path: 'index.html' });
    // And the page doing the linking is served one level below it, so `../` is the right hop.
    expect(resolveServePath('product-demo/')).toEqual({ kind: 'product_demo' });
  });

  it('the graded criterion requiring both links is now satisfiable', () => {
    const joined = PRODUCT_DEMO_ACCEPTANCE.join('\n');
    // Reworded 2026-12-13 when the criterion grew from "links both" to "a screen for each".
    // The link requirement is still in it; it is no longer the whole of it.
    expect(joined).toContain('command-center/index.html');
    expect(joined).toContain('demo/index.html');
    expect(joined).toContain('in a new tab');
    // Before the reversal this criterion graded the platform page on a link the platform brief
    // forbade, so no platform product demo could ever pass it.
    const p = platformProductDemoPrompt(planWith({ formFactor: WEB_APP }), {});
    expect(p).toContain('the Command Center as `../`');
  });
});

describe('the upload contract, which is what makes the brief more than advice', () => {
  const page = (body: string): string => `<!DOCTYPE html><html><body>${body}</body></html>`;

  it('accepts a page that pasted the lockup in', () => {
    const r = checkProductDemo(page(ENTERPRISE_LOCKUP_HTML));
    expect(r.problems).toEqual([]);
    expect(r.html).not.toBeNull();
  });

  it('REFUSES the page that shipped: right words, invented glyph', () => {
    const shipped = page('<div class="brand" aria-label="Colaberry Enterprise">'
      + '<svg viewBox="0 0 24 24"><path d="M20 6.5a9 9 0 1 0 0 11M16 12h6"/></svg>'
      + '<span>Colaberry <em>Enterprise</em></span></div>');
    const r = checkProductDemo(shipped);
    expect(r.html).toBeNull();
    expect(r.problems.map((p) => p.problem).join(' ')).toContain('does not carry the Colaberry Enterprise lockup');
  });

  it('still refuses an <img>, and reports BOTH problems rather than the first', () => {
    const r = checkProductDemo(page('<img src="logo.png">'));
    const problems = r.problems.map((p) => p.problem).join(' | ');
    expect(problems).toContain('<img>');
    expect(problems).toContain('does not carry the Colaberry Enterprise lockup');
  });

  it('leaves an absent product demo alone: not every build is asked for one', () => {
    expect(checkProductDemo(null)).toEqual({ html: null, bytes: 0, problems: [] });
  });

  it('names the remedy in the refusal, so a runner can act on it', () => {
    const r = checkProductDemo(page('<span>Colaberry Enterprise</span>'));
    expect(r.problems[0].problem).toContain('paste the SVG the brief supplies');
  });
});

/*
 * ── The SAME account, read again on 2026-12-13 ──────────────────────────────────────────────
 *
 * Kahn Mechanical Contractors (intake f691b79b, project a7df001e) is the engagement that found
 * the four defects above. Its deck was generated at 13:50 on 2026-12-12 and the fix for those
 * four deployed at 19:14, so what Ali read was the OLD brief's output. Two complaints survived
 * that explanation, and neither was fixed by the deploy:
 *
 *   "This doesn't show what we are building for them."
 *   "Doesn't have a slide for command center etc..."
 *
 * The first is not the same as "It never specified exactly what it was building for me". That one
 * was the brief never printing the field. This one is the field being EMPTY - 167 plans carry no
 * `form_factor`, Kahn's among them - so printing it faithfully still says nothing. The second is
 * the difference between a link and an explanation.
 */
describe('"This doesn\'t show what we are building for them"', () => {
  it('names the surfaces the plan describes when no form_factor was ever recorded', () => {
    const p = productDemoPrompt(planWith());
    expect(p).toContain('Read from the plan itself:');
    expect(p).toContain('screens your team opens in a browser');
    expect(p).toContain('runs with no screen at all');
  });

  it('counts SCREENS, not stories, in what it tells the client', () => {
    // The fixture is 7 workspace stories across 5 places plus 1 headless story.
    const p = productDemoPrompt(planWith());
    expect(p).toContain('5 screens your team opens in a browser');
    expect(p).not.toContain('7 screens your team opens in a browser');
  });

  it('marks a derived answer as read from the plan, never as agreed', () => {
    const p = productDemoPrompt(planWith());
    expect(p).toMatch(/never formally recorded/);
    expect(p).toMatch(/read from the plan rather than agreed/);
  });

  it('forbids upgrading a derived answer to a device the plan never named', () => {
    const p = productDemoPrompt(planWith());
    expect(p).toMatch(/no phones, no app stores, no browser extensions unless the plan says so/);
  });

  it('a DECIDED form_factor still states the decision, not the derivation', () => {
    const p = productDemoPrompt(planWith({ formFactor: { kind: 'web_app', also: [], note: null } }));
    expect(p).toContain('**What this product is:** Web application.');
    expect(p).toContain('Put that on the first screen, in those words.');
    expect(p).not.toContain('Read from the plan itself:');
  });

  it('a plan describing nothing says so, and derives nothing', () => {
    const p = productDemoPrompt({ ...planWith(), stories: [] });
    expect(p).toContain('the kind of asset has not been settled yet');
    expect(p).not.toContain('Read from the plan itself:');
  });

  it('the graded criterion asks for what is being built, both ways', () => {
    const first = PRODUCT_DEMO_ACCEPTANCE[0];
    expect(first).toContain('the surfaces the plan itself describes');
    expect(first).toContain('read from the plan rather than agreed');
  });
});

describe('"Doesn\'t have a slide for command center etc..."', () => {
  it('requires a screen for each of the other two surfaces, not a line', () => {
    const p = productDemoPrompt(planWith());
    expect(p).toContain('### The other two surfaces: one screen each');
    expect(p).toContain('**Screen: the Command Center.**');
    expect(p).toContain('**Screen: the operating demo.**');
  });

  it('says those screens are placed after the product and before the close', () => {
    expect(productDemoPrompt(planWith())).toMatch(/after the product and before the close/);
  });

  it('tells each screen what a CLIENT needs from it, not what we need', () => {
    const p = productDemoPrompt(planWith());
    expect(p).toMatch(/nothing about the build is hidden from them/);
    expect(p).toMatch(/satisfy themselves the automation behaves before it touches a live customer/);
  });

  it('still forbids reproducing either surface inside this one', () => {
    expect(productDemoPrompt(planWith())).toMatch(/Three surfaces, one build, no \s*duplication/);
  });

  it('the platform brief calls the two screens REQUIRED, with the paths that resolve there', () => {
    const p = platformProductDemoPrompt(planWith());
    expect(p).toContain('TWO SCREENS the brief requires');
    expect(p).toContain('REQUIRED, not optional');
    expect(p).toContain('../demo/');
    expect(p).toContain('the Command Center as `../`');
  });

  it('the graded criterion asks for both screens and both links', () => {
    const c = PRODUCT_DEMO_ACCEPTANCE.find((x) => x.includes('the other two surfaces')) ?? '';
    expect(c).toContain('one screen for the Command Center and one for the operating demo');
    expect(c).toContain('in client terms');
  });
});
