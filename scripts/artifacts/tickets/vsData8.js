/**
 * Voice AI Studio ticket artifact data: Agent Builder Release 2 (AB2.x, 2026-11-29). Same rules as vsData.js:
 * figures come from commands that were run (test counts, verifier scores, commit ids); no phone number,
 * prompt text, transcript or secret appears (the repo is public).
 */
const SESSION = 'CC-20261124-2ptc';
const OK = '#2e7d32';
const LADDER = ['done', 'done', 'done', 'active', 'active', 'todo'];
const SHIP = 'Built and tested on branch workstream/voice-agent-builder-r2. Ships in the Release 2 PR (AB2.4): not merged, not deployed yet. Everything stays OFF behind VOICE_STUDIO_UI_ENABLED.';

module.exports = {
  'AB2.1': {
    code: 'AB2.1', date: '2026-11-29', session: SESSION,
    short: 'Put a published agent version on a route by picking it, and the page now says what actually moves calls',
    title: 'Use a published version on a route', docName: 'AB2_1_VERSION_ON_ROUTE', status: 'PASS 11/12 (attempt 2)',
    commits: '18666fd32 (attempt 2), follow-up in 92b006c80',
    decision: 'None.',
    ladder: LADDER,
    asked: 'Route editor gets a version picker (published versions only) instead of a raw id; an agent page action "Use on route" opens the two-step validate/apply with the version preselected; the publish message says what actually moves calls. Acceptance: no typed id; live still needs the typed confirmation; publishing alone never moves traffic and the UI says so.',
    delivered: 'The route editor picks from published versions by name ("Cory v3, Engine A"). A new Agent column shows what each route points at, and warns when it points at a version that is no longer published. "Use on route" fills in the version for the first route you open, and nothing changes until you validate and apply. Publishing now tells the truth: no calls move onto the new version until a route names it, and routes that were carrying calls on the previous version now send them to Synthflow until re-pointed.',
    takeaway: 'Moving calls onto an agent is now a pick-and-confirm, not a pasted id, and the page warns you when publishing takes calls off the agent.',
    cards: [
      { n: '11 / 12', k: 'independent verifier (attempt 2)', color: OK },
      { n: '0', k: 'version ids to type', color: OK },
      { n: '2 steps', k: 'validate, then apply (live still typed)' },
      { n: '1 fix', k: 'a false "new calls use it" message removed', color: OK },
    ],
    checks: [
      ['Choosing a version needs no typed id', true],
      ['Live mode still needs the typed confirmation', true],
      ['The page says publishing moves no calls onto the version', true],
      ['Routes left on a retired version are named (calls go to Synthflow)', true],
      ['Seen in production', false],
    ],
    diagramTitle: 'Publishing and routes, as the system really works',
    mermaid: 'flowchart TB\n  A[Publish v4] --> B[v3 retired automatically]\n  B --> C[Routes still naming v3: calls go to Synthflow]\n  A --> D[No calls on v4 yet]\n  D --> E[Use on route: pick v4]\n  E --> F[Validate, then apply]\n  F --> G[Calls on that route use v4]',
    sections: [
      { h: 'What the verifier caught, twice', p: ['The first attempt said "publishing does not move any calls", which is false for routes already on the agent: publishing retires the old version, and their calls drop to Synthflow. The wording now says exactly that and names only the routes that were carrying calls. A second pass pointed out the fallback is always Synthflow for this case, whatever the route\'s fallback column says, and the message now names Synthflow.'] },
    ],
    evidence: [
      ['Independent review', 'attempt 1 FAIL 9/12; attempt 2 PASS 11/12 on 18666fd32'],
      ['Logic', 'routeUsage.ts unit tests: exact messages, singular and plural, only carrying routes'],
      ['UI', 'picker, preselect used once, agent list failure keeps numbers and routes, live confirmation'],
      ['Suites', 'frontend voiceStudio 66/66 at that commit; tsc clean'],
    ],
    notEstablished: [SHIP],
    evidenceLine: 'Verifier PASS 11/12 (attempt 2); routeUsage and routing tab tests green.',
  },

  'AB2.2': {
    code: 'AB2.2', date: '2026-11-29', session: SESSION,
    short: 'Numbers in the console: register a number we own, choose the agent that answers it, and switch inbound on or off, all audited',
    title: 'Numbers in the console', docName: 'AB2_2_NUMBERS', status: 'PASS 12/12 (attempt 1), hardened after',
    commits: '92b006c80, hardening 9d9225882 and d29d7dd9e',
    decision: 'None to ship. Pointing a real line at us at Twilio stays your step; the console never changes it.',
    ladder: LADDER,
    asked: 'Admin UI for register a Twilio number we already own, assign it to an agent, turn inbound answering on or off, with the owner-approval step for pointing a real line at us. Acceptance: works from the UI with audit rows; no number is ever shown in full; turning inbound on for a real line requires an explicit confirmation.',
    delivered: 'A full admin registers a number by its Twilio SID (never by typing the number); it becomes a Test Lab line and only its last 4 digits are ever shown. Each line can be given an agent: an inbound call to it then speaks that agent\'s published version, and anything unexpected keeps the test profile. Turning inbound on needs the typed phrase "ANSWER CALLS TO <line>". Every change writes an audit row in the same transaction. Lines that belong to Cory or Cora can never be taken over.',
    takeaway: 'Numbers no longer need a script: register, assign and switch inbound from the console, with an audit trail, and no way to touch a production line.',
    cards: [
      { n: '12 / 12', k: 'independent verifier', color: OK },
      { n: 'last 4', k: 'digits are all that is ever shown', color: OK },
      { n: '1 row', k: 'of audit per change, same transaction', color: OK },
      { n: '0', k: 'changes made at Twilio' },
    ],
    checks: [
      ['Register, assign and inbound on/off work from the UI', true],
      ['Each change writes an audit row atomically', true],
      ['No number is shown in full anywhere', true],
      ['Inbound on needs the typed phrase; repointing at Twilio stays with the owner', true],
      ['Used on a real call in production', false],
    ],
    diagramTitle: 'What a call to a Test Lab line speaks now',
    mermaid: 'flowchart TB\n  A[Call to a Test Lab line, inbound on] --> B{Agent assigned with a published version?}\n  B -- no --> C[Frozen test profile, as before]\n  B -- yes --> D{Engine A, brand matches, passes checks?}\n  D -- no --> C\n  D -- yes --> E[Record the version on the call]\n  E --> F[Speak that agent]',
    sections: [
      { h: 'Hardening after the review', p: ['The verifier passed it and listed small gaps, now closed: two assigns at the same moment can no longer leave two agents on one line (the line is locked; a test removing the lock fails 3 of 3 runs); a change that matches no line writes no audit row; the version is recorded on the call before the agent is pinned; and switching inbound on or off keeps the hours and fallback already set.'] },
    ],
    evidence: [
      ['Independent review', 'PASS 12/12 on 92b006c80; mutation of the other-tenant guard fails a test'],
      ['Postgres', 'numberStore: audit rows, repeats, one agent per line, Cory line untouched, 10 parallel assigns'],
      ['Inbound', 'assignedAgent: published only, Engine A, brand match, failures keep the test profile'],
      ['UI', 'NumbersPanel: register, agent picker, typed phrase, axe'],
      ['Suites', 'integration tier 20 green; voice unit and frontend green; gate green'],
    ],
    notEstablished: ['No real line points at us; that is your step at Twilio.', SHIP],
    evidenceLine: 'Verifier PASS 12/12; hardening commits 9d9225882 and d29d7dd9e with tests.',
  },

  'AB2.3': {
    code: 'AB2.3', date: '2026-11-29', session: SESSION,
    short: 'Call detail shows tool runs and, on request, a logged and redacted transcript; live calls can be hung up',
    title: 'Call detail, transcripts and live calls', docName: 'AB2_3_CALL_DETAIL', status: 'PASS 11/12 (attempt 2), widened after',
    commits: '4e29e894a, fix dc00a39f3, follow-up b0bbbce02',
    decision: 'None to ship. Before switching the console on, know that tens words ("five fifty five") are the one stated gap in transcript redaction.',
    ladder: LADDER,
    asked: 'Call detail shows the redacted transcript (admins only, access logged) and each tool run (name, decision, status, timing); a live-calls list with hang-up for any direct-engine call. Acceptance: transcript shows only to admins and each view is logged; hang-up ends a live call through the carrier; nothing shows a phone number.',
    delivered: 'Call detail lists each tool the agent used, with its decision, status and how long it took (never its inputs or results). The transcript loads only when a full admin clicks "Show transcript (this view is logged)": the view is written to the audit log first, and if that fails nothing is shown. Phone numbers are removed in any spoken shape. A Live calls panel lists calls in progress on our engines, with a two-click hang-up that goes through the carrier and is audited. Synthflow calls are never listed.',
    takeaway: 'You can see what an agent did on a call and, when you need it, what was said, with every look recorded and no phone number on screen.',
    cards: [
      { n: '11 / 12', k: 'independent verifier (attempt 2)', color: OK },
      { n: '36', k: 'spoken phone shapes tested, all removed', color: OK },
      { n: 'log first', k: 'no view without an audit row', color: OK },
      { n: '2 clicks', k: 'to end a live call' },
    ],
    checks: [
      ['Transcript only for full admins; each view logged first', true],
      ['Phone numbers removed in every tested spoken shape', true],
      ['Each tool run with decision, status and timing', true],
      ['Hang-up ends a live call through the carrier, audited', true],
      ['Tens words in spoken numbers ("five fifty five")', false],
    ],
    diagramTitle: 'Reading a transcript',
    mermaid: 'flowchart TB\n  A[Full admin clicks Show transcript] --> B{Post-call record has one?}\n  B -- no --> C[Says none is kept, e.g. test calls]\n  B -- yes --> D[Write the audit row]\n  D -- fails --> E[Show nothing]\n  D --> F[Redact phone numbers, emails, links]\n  F --> G[Show the text]',
    sections: [
      { h: 'What the verifier caught', p: ['The first version reused a redactor built for vendor settings, which only knows the dashed three-three-four shape; speech-to-text writes numbers as pairs, single digits, words, with fillers. A transcript-specific redactor now removes any run of seven or more digits in any of those shapes, including a number split across two of the caller\'s lines. It is deliberately broad: a long date in a transcript is blanked too.'] },
    ],
    evidence: [
      ['Independent review', 'attempt 1 FAIL 10/12 (redaction); attempt 2 PASS 11/12; follow-up closes the remaining shapes'],
      ['Redaction', '36 tests; ordinary speech kept; 40k characters in under 5 ms'],
      ['Routes', 'audit-before-view order; view refused when the audit fails; 403/401/400; hang-up refusals never touch the carrier'],
      ['Postgres', 'live list filters; transcript only from the post-call record; audit rows never hold words'],
      ['UI', 'tool table, transcript on click only, live calls with two-click hang-up, axe'],
    ],
    notEstablished: ['Tens words ("five fifty five") are not counted as digits.', SHIP],
    evidenceLine: 'Verifier PASS 11/12 (attempt 2); redaction widened with 14 more tests.',
  },

  'AB2.4': {
    code: 'AB2.4', date: '2026-11-29', session: SESSION,
    short: 'Release 2 of the Agent Builder is live in production, switched off, and independently verified',
    title: 'Ship Release 2: one PR, one deploy, production verification', docName: 'AB2_4_RELEASE_2_REVIEW', status: 'Production verifier PASS',
    commits: 'PR 4522 merged as 2e58278f9 (Ali approved; merged on his request); deployed 10:11 PM CT',
    decision: 'None to ship. To try it: turn on VOICE_STUDIO_UI_ENABLED. Inbound agent answering also needs VOICE_TEST_ENABLED, and a real line answers only after you repoint it at Twilio.',
    ladder: LADDER,
    asked: 'Full gate, one PR, Ali merges, deploy, independent production verification. Acceptance: CI green; deployed; production verifier PASS; release review.',
    delivered: 'One PR carried AB2.1, AB2.2, AB2.3 and the per-agent tool limit. All CI checks passed, Ali approved, the image built on main, and deploy-prod.sh shipped backend and nginx. An independent verifier checked the LIVE site: the running images are exactly the merged build, every new screen and route is served, Release 2 is off, anonymous requests are refused, inbound calls cannot be answered by an agent, there are no new errors, and no data changed. It also caught two mistakes in the rollback note, now fixed and proven: the previous images still exist and the revert command is correct for a merge.',
    takeaway: 'Routes, numbers, live calls and transcripts can now be managed from the console, and all of it is in production and off.',
    cards: [
      { n: 'PASS', k: 'independent production verifier', color: OK },
      { n: '10 / 10', k: 'CI checks green', color: OK },
      { n: '12 / 12', k: 'anonymous requests refused', color: OK },
      { n: '0', k: 'rows changed by the deploy', color: OK },
    ],
    checks: [
      ['CI green; Ali approved; image built on the main tip', true],
      ['Running images match the merged build by digest', true],
      ['New screens and routes served; Release 2 switched off', true],
      ['Rollback proven: previous images exist, revert command correct', true],
      ['Signed-in admin journey seen in production', false],
    ],
    diagramTitle: 'How Release 2 reached production',
    mermaid: 'flowchart TB\n  A[3 tickets + tool limit, each independently verified] --> B[PR 4522: all CI green]\n  B --> C[Ali approves; merged]\n  C --> D[Image built on main]\n  D --> E[deploy-prod.sh backend nginx]\n  E --> F[Independent check of the LIVE site: PASS]\n  F --> G[Off until switched on]',
    sections: [
      { h: 'Another tab turned on two switches; this release stays off', p: ['Shortly before this deploy the Career Prep tab switched on VOICE_STUDIO_ENABLED and VOICE_CAREER_PREP_MOCK_ENABLED for its phone mock interviews. That is its work, not this release. Release 2 is gated on VOICE_STUDIO_UI_ENABLED, which is unset, and the verifier confirmed that no number can be answered by an agent: customer lines are refused before any switch is read, and the test line needs VOICE_TEST_ENABLED, which is off.'] },
    ],
    evidence: [
      ['PR', 'https://github.com/ColaberryIntern/ColaberryEnterprise_AI_LeadershipAccelerator/pull/4522'],
      ['Image', 'running backend and nginx digests equal the Build images output for 2e58278f9'],
      ['Off', 'VOICE_STUDIO_UI_ENABLED and VOICE_TEST_ENABLED unset; 12 anonymous probes 401'],
      ['Health', '/health ok; 0 restarts; voice config valid; no voice errors since start'],
      ['Rollback', 'previous main 8d785bf0a; its images exist in the registry; revert -m 1 for the merge'],
    ],
    notEstablished: ['The signed-in admin journey on production (feature off).'],
    evidenceLine: 'Production verifier PASS on 2e58278f9 (check 9 re-graded after the rollback-note fix).',
  },
};
