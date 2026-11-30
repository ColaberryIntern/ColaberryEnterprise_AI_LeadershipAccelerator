/**
 * Voice AI Studio ticket artifact data: the Agent Builder, Release 1 (AB1.x, 2026-11-29). Same rules as
 * vsData.js: every figure comes from a command that was run (test counts, verifier scores, commit ids);
 * no phone number, prompt text, transcript or secret appears (the repo is public).
 */
const SESSION = 'CC-20261124-2ptc';
const OK = '#2e7d32';
const LADDER = ['done', 'done', 'done', 'active', 'active', 'todo'];
const SHIP = 'Built and tested on branch workstream/voice-agent-builder-r1. Ships in the Release 1 PR (AB1.5): not merged, not deployed yet. Everything stays OFF behind VOICE_STUDIO_UI_ENABLED.';

module.exports = {
  'AB1.1': {
    code: 'AB1.1', date: '2026-11-29', session: SESSION,
    short: 'A full admin can create a new phone agent from the console; it starts as a draft and calls nobody',
    title: 'Create a new agent from the console', docName: 'AB1_1_CREATE_AGENT', status: 'PASS 12/12 (attempt 3)',
    commits: 'a3916cc5b, 7c0cbb8a1, 5a649213e (+ test fix in fd5f1bae2)',
    decision: 'One for later, not blocking: a database rule making an agent key unique in every direction (closes a same-instant race). It is a schema change, so it waits for you.',
    ladder: LADDER,
    asked: 'A "New agent" form in the Agents tab: name, key, brand, direction, engine, prompt and first message. Saving creates the agent and its first draft, for full admins only, with clear errors.',
    delivered: 'POST /api/admin/voice-studio/agents (full admins only) plus the New agent form. The first draft gets safe defaults: Engine A, US English, the standard AI disclosure, no tools, 10 minutes, booking always needs a person. An agent key is one agent in any direction. Repeating the same request writes nothing, and a create that failed halfway is finished by a repeat.',
    takeaway: 'You can now make a new phone agent without a developer. It cannot call anyone until a second person approves it, it is published, and a route uses it.',
    cards: [
      { n: '12 / 12', k: 'independent verifier (attempt 3)', color: OK },
      { n: '0', k: 'calls placed by creating an agent', color: OK },
      { n: '201 / 200 / 409', k: 'new / harmless repeat / key taken' },
      { n: '403', k: 'scoped staff refused, nothing written', color: OK },
    ],
    checks: [
      ['Full admins only; scoped staff 403, no login 401', true],
      ['Bad input refused with the reason (400), nothing written', true],
      ['Repeat is harmless; a half-finished create completes on retry', true],
      ['A key belongs to one agent in any direction', true],
      ['Same-instant race in two directions closed by a database rule', false],
    ],
    diagramTitle: 'What "create" does',
    mermaid: 'flowchart TB\n  A[Full admin fills the form] --> B{Key already used?}\n  B -- by another agent --> C[409, nothing written]\n  B -- by this same agent --> D[200, nothing written]\n  B -- free --> E[Agent + first DRAFT]\n  E --> F[Needs a second person to approve]\n  F --> G[Publish + route before any call]',
    sections: [
      { h: 'Three attempts, each fixing what the verifier found', p: ['Attempt 1 checked the key only in one direction, so the same key could become two agents. Attempt 2 checks it in every direction. Attempt 3 fixed an agent left without its first draft when the draft write failed: repeating the create now finishes it.'] },
      { h: 'Known limit, written in the code', p: ['Two creates of the same key at the same instant, in different directions, can both pass the check, because the database index covers (tenant, key, direction). Closing it needs a unique index on (tenant, key). That is a schema change, so it is raised with you rather than made here.'] },
    ],
    evidence: [
      ['Independent review', 'PASS 12/12 on commit 5a649213e, from a clean export'],
      ['Route tests', 'voiceStudioConsoleRoutes: create, refusals, repeats, stranded profile, race'],
      ['Postgres', 'profileStore.integration: one agent, one draft, a 409 for another direction'],
      ['UI', 'NewAgentForm: 3 tests incl. axe accessibility'],
      ['Types', 'backend and frontend tsc clean; test typecheck baseline matched'],
    ],
    notEstablished: ['The same-instant cross-direction race (needs the schema decision).', SHIP],
    evidenceLine: 'Verifier PASS 12/12; console route, Postgres and UI tests green; tsc clean.',
  },

  'AB1.2': {
    code: 'AB1.2', date: '2026-11-29', session: SESSION,
    short: 'The version editor now sets the voice, language, engine, call length and knowledge sources, and a wrong voice is refused',
    title: 'Full version editor (call settings)', docName: 'AB1_2_VERSION_EDITOR', status: 'PASS 11/12 (attempt 2)',
    commits: '6ef2b1591, fix 5f203d73a',
    decision: 'None. Note: max tool calls, transfer number and voicemail moved to Release 2, because nothing in the call path reads them yet.',
    ladder: LADDER,
    asked: 'The version editor exposes the fields an agent needs: voice, language, engine, longest call, knowledge sources, tools, max tool calls, transfer and voicemail. Bad values are refused, and four-eyes approval still applies.',
    delivered: 'A "Call settings" panel: engine (switching it resets the voice), a voice picked from that engine\'s catalog, language (en-US, es-US, en-GB), longest call in minutes, and knowledge sources. The agent\'s own voice now reaches the call on both engines. The verifier\'s first pass found the voice was never checked, so a voice must now match its engine (the same format rule the server uses for its own default) at save, at validate and again before dialing.',
    takeaway: 'Each agent can now have its own voice and language, and a voice that does not belong to the engine is refused before anyone could hear it.',
    cards: [
      { n: '11 / 12', k: 'independent verifier (attempt 2)', color: OK },
      { n: '5', k: 'call settings now editable' },
      { n: '3 places', k: 'a wrong voice is refused: save, validate, dial', color: OK },
      { n: '3', k: 'fields moved to Release 2 (nothing reads them yet)' },
    ],
    checks: [
      ['Voice, language, engine, call length, knowledge sources editable', true],
      ['A voice from the wrong engine, a quote or a space is refused', true],
      ['Settings survive draft, approve (second admin), publish unchanged', true],
      ['The agent\'s voice reaches the call (Engine A answer)', true],
      ['Max tool calls, transfer, voicemail per agent', false],
    ],
    diagramTitle: 'Where the agent\'s voice is checked',
    mermaid: 'flowchart TB\n  A[Editor: pick a voice for this engine] --> B[Save draft: schema check]\n  B --> C[Validate: same check]\n  C --> D[Approve + publish]\n  D --> E[Before dialing: same check again]\n  E --> F[Call speaks the agent voice]\n  B -. wrong voice .-> X[Refused 400, nothing written]',
    sections: [
      { h: 'A behavior change to know about', p: ['Before this, an agent\'s stored voice did nothing. Now it sets the call voice. The Cory seed used to copy Synthflow\'s voice id, which is not known to work on our engine, so the seed now uses the server default voice instead. The Cory draft in production is only a draft, so no live call changes.'] },
      { h: 'Correction', p: ['The first commit said "only settings that take effect are shown". That was wrong for knowledge sources: the checkbox is saved and versioned, but nothing in the call path reads it yet. It stays because the ticket asks for it.'] },
    ],
    evidence: [
      ['Independent review', 'attempt 1 FAIL 7/12 (unchecked voice); attempt 2 PASS 11/12 on 5f203d73a'],
      ['Schema', 'versionContent: 5 refusal cases + accepted voices per engine'],
      ['Postgres', 'round trip draft, approve by a second admin, publish keeps all settings; a bad voice writes nothing'],
      ['Call path', 'wiring: the pinned voice reaches the Engine A answer; no voice means the default'],
      ['Suites', 'voice unit 1539 passed; integration tier 18 suites green; tsc clean'],
    ],
    notEstablished: ['Knowledge sources are stored but not yet used by a call.', SHIP],
    evidenceLine: 'Verifier PASS 11/12 (attempt 2); schema, Postgres round trip and call-path tests green.',
  },

  'AB1.3': {
    code: 'AB1.3', date: '2026-11-29', session: SESSION,
    short: 'A "Test call" button rings the authorized test phone with the draft being edited, inside every existing limit',
    title: '"Call me with this draft"', docName: 'AB1_3_TEST_THIS_DRAFT', status: 'PASS 11/12 (attempt 1), hardened after',
    commits: 'fd5f1bae2, 0c057ed37, hardening e04ec1659',
    decision: 'None. You are the one who answers the test phone when we run the Release 1 live check.',
    ladder: LADDER,
    asked: 'The Test Lab places its test call (allowed test number only, same caps) with the SELECTED version and engine, not the frozen test profile. A test call speaks the draft\'s greeting and prompt (checked in the call record); the same 3-a-day cap and test-number lock hold; never from CI.',
    delivered: 'A "Test call" button on each version that is not retired. The first click asks; only "Call the test phone" dials. The server renders that version with the same checks a real call uses before anything is reserved, pins it in memory for that one call, and writes the version id on the call record. If the call is refused it unpins, and a full session store is now a clean refusal.',
    takeaway: 'You can hear a draft on a real phone before approving it. The button cannot reach anyone but the test phone, and it cannot get around the daily limit.',
    cards: [
      { n: '11 / 12', k: 'independent verifier', color: OK },
      { n: 'test phone only', k: 'the server picks the number', color: OK },
      { n: '3 a day', k: 'same cap as before, unchanged', color: OK },
      { n: '2 clicks', k: 'nothing dials on the first' },
    ],
    checks: [
      ['The call speaks the selected version (unit + call record)', true],
      ['Only the authorized test number; same 3-a-day cap', true],
      ['Refused from CI; full admins only', true],
      ['A bad or retired version is refused before anything is reserved', true],
      ['Heard on a live call', false],
    ],
    diagramTitle: 'A draft test call, step by step',
    mermaid: 'flowchart TB\n  A[Test call, then confirm] --> B[Render the version: same checks as a real call]\n  B -- refused --> X[Plain reason, nothing reserved]\n  B --> C[Lock, caps, test number only]\n  C --> D[Call record names the version]\n  D --> E[Pin for this call only]\n  E --> F[Dial the test phone]\n  F -- refused --> G[Unpin]',
    sections: [
      { h: 'What the verifier checked, and the follow-up', p: ['It confirmed the button cannot dial anything but the test number, cannot get around a cap, cannot be started by scoped staff, and does not change real calls. Its one deduction was a circular import between the Test Lab and the voice runtime; the tool lists now live in their own module. It also noted that a full session store gave a 500 and left the call row blocking tests for 15 minutes; that is now a clean 503.'] },
      { h: 'What the call record proves', p: ['The record holds the version id, not the words: prompts are deliberately never stored with calls. That the greeting is the draft\'s is proven by tests, and will be heard on the Release 1 live check.'] },
    ],
    evidence: [
      ['Independent review', 'PASS 11/12 on 0c057ed37, from a clean export'],
      ['Unit', 'versionTestCall: render, pin, unpin on refusal, refusal before reserve, store full'],
      ['Postgres', 'testLabLimits: the call record carries the version id; a repeat writes nothing'],
      ['UI', 'TestCallButton: two-click dial, plain refusals, retired hidden, axe'],
      ['Suites', 'voice unit 1579 passed; integration 18 suites green; frontend 52/52; tsc clean'],
    ],
    notEstablished: ['Not yet heard on a live call: that is the Release 1 live check, with you on the test phone.', SHIP],
    evidenceLine: 'Verifier PASS 11/12; unit, Postgres and UI tests green; hardening commit e04ec1659.',
  },

  'AB1.4': {
    code: 'AB1.4', date: '2026-11-29', session: SESSION,
    short: 'Clone an agent into a new draft agent, and a Voice Studio link in the admin menu for full admins',
    title: 'Clone an agent, and a Voice Studio menu entry', docName: 'AB1_4_CLONE_AND_MENU', status: 'PASS 12/12 (attempt 1)',
    commits: '86e7b593f',
    decision: 'None.',
    ladder: LADDER,
    asked: 'Clone copies an agent\'s current version into a new agent as a draft; the admin navigation gets a Voice Studio link (admins only). Acceptance: Clone creates an independent agent with one draft; the nav link appears for admins and not for scoped staff.',
    delivered: '"Clone this agent" in the Agents tab asks for a new name and key, then makes a new agent whose one draft copies the source\'s published version (or, if none, its newest version that is not retired). Only the words and settings are copied; the source is untouched and the copy is unpublished. The admin menu shows "Voice Studio" to full administrators only, by the same rule the server uses to allow changes; mentors, support and other scoped staff do not see it.',
    takeaway: 'A working agent can now be the starting point for the next one, without touching the original. Voice Studio is one click from the admin menu for full admins.',
    cards: [
      { n: '12 / 12', k: 'independent verifier', color: OK },
      { n: '1 draft', k: 'per clone; a repeat writes nothing', color: OK },
      { n: '0', k: 'changes to the source agent', color: OK },
      { n: '12 roles', k: 'of scoped staff do not see the link' },
    ],
    checks: [
      ['Clone makes an independent agent with exactly one draft', true],
      ['Copies the published version, not a newer unapproved draft', true],
      ['Same key rules as create; full admins only', true],
      ['Menu link for full admins; hidden from every scoped role', true],
      ['Seen in production', false],
    ],
    diagramTitle: 'What "clone" does',
    mermaid: 'flowchart TB\n  A[Clone this agent: new name + key] --> B{Source has a version?}\n  B -- no --> X[409, nothing written]\n  B -- yes --> C[Pick published, else newest not retired]\n  C --> D[New agent + one DRAFT: content only]\n  D --> E[Source untouched]\n  D --> F[Needs a second person, publish and a route]',
    sections: [
      { h: 'Why the menu link sits outside the normal menu sections', p: ['The admin menu shows links by section, and every section is also held by some scoped role (the Platform role holds System, for example). No section means "full admin", so the link is shown by the same test the server applies to every change in Voice Studio. Hiding a link authorizes nothing: every write is still checked on the server.'] },
      { h: 'Worth knowing', p: ['The link shows even while Voice Studio is switched off on a server; it then opens the existing "switched off" message. Scoped staff can still read Voice Studio pages if they type the address, by the original console design; they cannot change anything.'] },
    ],
    evidence: [
      ['Independent review', 'PASS 12/12 on 86e7b593f, from a clean export'],
      ['Route', '5 clone tests: source choice, fallback, refusals, create rules, revalidation'],
      ['Postgres', 'one new agent, one draft, same content hash, source still published, repeat writes nothing'],
      ['Menu', 'isFullAdmin over every scoped role; sidebar rendered for owner, mentor and platform'],
      ['Suites', 'frontend 2494 nav/domain/Campus tests pass; integration 18 green; tsc clean'],
    ],
    notEstablished: [SHIP],
    evidenceLine: 'Verifier PASS 12/12; route, Postgres and sidebar tests green.',
  },
};
