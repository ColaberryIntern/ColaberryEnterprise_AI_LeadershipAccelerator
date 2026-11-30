/**
 * Voice AI Studio ticket artifact data: Agent Builder Release 3 (AB3.x, 2026-11-29/30). Same rules as vsData.js:
 * figures come from commands that were run; no phone number, prompt text, transcript or secret appears (public repo).
 */
const SESSION = 'CC-20261124-2ptc';
const OK = '#2e7d32';
const LADDER = ['done', 'done', 'done', 'active', 'active', 'todo'];
const SHIP = 'Built and tested on branch workstream/voice-agent-builder-r3. Ships in the Release 3 PR (AB3.5): not merged, not deployed yet. Everything stays OFF behind VOICE_STUDIO_UI_ENABLED, and no webhook can reach anything until hosts are listed in VOICE_WEBHOOK_ALLOWED_HOSTS.';

module.exports = {
  'AB3.1': {
    code: 'AB3.1', date: '2026-11-30', session: SESSION,
    short: 'Custom tools: an agent can look things up in an outside system you allow, with signed, checked, time-limited requests',
    title: 'Custom webhook tools', docName: 'AB3_1_CUSTOM_TOOLS', status: 'PASS 12/12 (attempt 2)',
    commits: '32c073097, security fix 2e73370d3',
    decision: 'Yours, when you want to use it: list the hosts tools may call in VOICE_WEBHOOK_ALLOWED_HOSTS. Until then nothing is ever sent.',
    ladder: LADDER,
    asked: 'An admin defines a tool (name, description, input fields, HTTPS endpoint, timeout, read-only or approval-required); the broker calls it with a signed request, checked input, a timeout and no retry; secrets stay on the server. Acceptance: a test tool round-trips on a test call; invalid input is refused; a slow endpoint times out cleanly; consequential tools need human approval.',
    delivered: 'Full admins define tools per agent made in the console. A call sends one signed HTTPS request, only to a host you listed, after checking the input against the tool\'s own fields. Private and internal network addresses are refused in every written form, checked at the moment of connecting. A tool that changes something never runs on a call, because calls have no human approval step. The signing secret is shown once and never again.',
    takeaway: 'Agents can now use your own systems for lookups, and only the systems you name, with every request signed and checked.',
    cards: [
      { n: '12 / 12', k: 'independent verifier (attempt 2)', color: OK },
      { n: '52', k: 'private-address spellings tried, all refused', color: OK },
      { n: '1 s', k: 'a slow-drip endpoint is cut off on time', color: OK },
      { n: '0', k: 'hosts reachable until you list one' },
    ],
    checks: [
      ['A test tool round-trips through the real test-call path', true],
      ['Invalid input is refused before anything is sent', true],
      ['A slow endpoint is cut off cleanly', true],
      ['A tool that changes something never runs on a call', true],
      ['Used against a real outside system', false],
    ],
    diagramTitle: 'One custom tool call',
    mermaid: 'flowchart TB\n  A[Agent asks for a lookup] --> B{Input matches the tool fields?}\n  B -- no --> X[Refused, nothing sent]\n  B -- yes --> C{Host on your allowlist? Address public?}\n  C -- no --> X\n  C -- yes --> D[Signed HTTPS request, hard deadline]\n  D --> E[Reply returned as untrusted information]',
    sections: [
      { h: 'What the verifier caught', p: ['The first version checked private addresses by their text, so the same address written in another IPv6 form slipped through. It now reads every address as bytes and checks the real ranges, including an IPv4 address hidden inside an IPv6 one. The verifier tried 52 spellings and all were refused; a real connection to a disguised local address is refused before it is made.'] },
    ],
    evidence: [
      ['Independent review', 'attempt 1 FAIL 8/12 (address forms); attempt 2 PASS 12/12'],
      ['Egress', 'byte-level address checks; DNS checked at connect; hard deadline; no redirects; 16 KB reply cap'],
      ['Storage', 'secret returned once, never listed or audited; tools load by the exact agent'],
      ['Suites', 'integration tier green; tools, egress and route tests; UI with axe'],
    ],
    notEstablished: ['No real outside system has been called yet.', SHIP],
    evidenceLine: 'Verifier PASS 12/12 (attempt 2) on 2e73370d3.',
  },
  'AB3.2': {
    code: 'AB3.2', date: '2026-11-30', session: SESSION,
    short: 'Knowledge base: admins write the answers an agent may use, and each agent reads only the sources its version lists',
    title: 'Knowledge base per agent', docName: 'AB3_2_KNOWLEDGE_BASE', status: 'PASS 11/12 (attempt 2), then hardened',
    commits: 'd553875c8, fix 3bc61cc1f, attempt 2 079e6b987, hardening e6a1f8cd3',
    decision: 'None. It is ready to use once the console is switched on.',
    ladder: LADDER,
    asked: 'Admins create knowledge sources and their answers in the console; a version lists which sources it may use; on a call the agent searches only those. Acceptance: an answer added in the console is used on the next test call, and an agent without the source cannot read it.',
    delivered: 'A Knowledge tab where full admins create sources and add, edit and retire answers, every change audited. A version picks its sources from a list loaded from the server, and saving a version that names a missing source is refused. On a call the agent gets one lookup tool fixed to that version\'s sources; the caller cannot widen it. Answers come back marked as information, never instructions. Maya\'s admissions lookup is still offered when a version lists it.',
    takeaway: 'Agents can now answer from material you write and control, and each one sees only the sources it was given.',
    cards: [
      { n: '11 / 12', k: 'independent verifier (attempt 2)', color: OK },
      { n: '0', k: 'sources an agent can read beyond its version', color: OK },
      { n: '1', k: 'active answer per title per source', color: OK },
      { n: '2', k: 'production call paths proven to carry it' },
    ],
    checks: [
      ['An answer added in the console is found on the next call', true],
      ['An agent without the source cannot read it', true],
      ['A retired answer is never used', true],
      ['Adding the same answer twice does not duplicate it', true],
      ['Used on a real phone call', false],
    ],
    diagramTitle: 'Where an answer comes from',
    mermaid: 'flowchart TB\n  A[Admin writes an answer in a source] --> B[Version lists that source]\n  B --> C[Call starts: lookup tool fixed to those sources]\n  C --> D{Caller asks}\n  D --> E[Search active answers in those sources only]\n  E --> F[Returned as information, not instructions]',
    sections: [
      { h: 'What the verifier caught', p: ['Attempt 1 had no test proving a version\'s sources reach a real call, and no way to edit an answer. Attempt 2 added both and passed 11 of 12. The verifier then noted that adding the same answer twice made a duplicate, and that removing the production wiring broke no test. Both are now fixed: a repeat returns the existing answer, and a test against the real database fails if either call path loses its knowledge.'] },
    ],
    evidence: [
      ['Independent review', 'attempt 1 FAIL 10/12; attempt 2 PASS 11/12; both remaining notes then fixed'],
      ['Search', 'bound parameters only; active answers of the given sources only; capped, labelled results'],
      ['Idempotency', 'unique active title per source; repeat add returns the same answer; a clash is refused, not duplicated'],
      ['Suites', 'integration tier green; store, tool, route and call-path tests; UI with axe'],
    ],
    notEstablished: ['No real phone call has used a console knowledge source yet.', SHIP],
    evidenceLine: 'Verifier PASS 11/12 (attempt 2) on 079e6b987; hardening e6a1f8cd3 closes both notes.',
  },
  'AB3.3': {
    code: 'AB3.3', date: '2026-11-30', session: SESSION,
    short: 'Call variables and post-call webhooks: personalize each call, and send a signed summary to your system when it ends',
    title: 'Call variables and post-call webhooks', docName: 'AB3_3_VARIABLES_AND_WEBHOOKS', status: 'PASS 12/12 (attempt 2)',
    commits: 'b9191c3ff, attempt 2 3af208784',
    decision: 'Yours, when you want to use it: list the receiving hosts in VOICE_WEBHOOK_ALLOWED_HOSTS. Until then no summary is ever sent.',
    ladder: LADDER,
    asked: 'An agent declares variables with defaults that fill its prompt per call, and an admin adds post-call webhooks that receive a signed summary when a call ends, with retries and a dead letter. Acceptance: variables render on a test call; a webhook is delivered once per call, retried on failure, and visible when it fails.',
    delivered: 'An agent declares up to 10 variables, each with a default. The prompt fills from the call\'s values or the defaults. The spoken greeting takes only declared variables, so private instructions are never read aloud. After a call ends, each active webhook gets one signed summary, retried after 1, 5, 30 and 120 minutes, then parked as failed where an admin can send it again. The transcript is included only if the webhook asks for it, and it is redacted.',
    takeaway: 'Each call can now be personalized, and your own systems hear about every finished call, signed and exactly once per call.',
    cards: [
      { n: '12 / 12', k: 'independent verifier (attempt 2)', color: OK },
      { n: '1', k: 'summary per call per webhook', color: OK },
      { n: '5', k: 'attempts before it is parked for an admin' },
      { n: '0', k: 'hosts reachable until you list one' },
    ],
    checks: [
      ['Variables render on a test call (defaults)', true],
      ['One delivery per call per webhook, even with two sweeps at once', true],
      ['A failed delivery retries, then shows as failed with its reason', true],
      ['The receiver can verify the signature', true],
      ['Delivered to a real outside system', false],
    ],
    diagramTitle: 'After a call ends',
    mermaid: 'flowchart TB\n  A[Call ends] --> B[One delivery queued per webhook]\n  B --> C[Sweep claims it with a lease]\n  C --> D[Signed HTTPS summary to your allowed host]\n  D -- ok --> E[Marked delivered]\n  D -- fails --> F[Retry after 1, 5, 30, 120 min]\n  F -- 5th failure --> G[Parked as failed, admin can send again]',
    sections: [
      { h: 'What the verifier caught', p: ['The first version could read the private per-call instructions aloud in the greeting, counted a database hiccup after a successful send as a failed send, and had not proven the signature end to end. Now only declared variables are spoken, a successful send is never retried because of a bookkeeping error, and a test receiver checks the real signature.'] },
    ],
    evidence: [
      ['Independent review', 'attempt 1 FAIL 8/12; attempt 2 PASS 12/12'],
      ['Delivery', 'unique per call and webhook; lease plus skip-locked claim; delivery id for the receiver to drop a repeat'],
      ['Variables', 'kept in the existing engine settings; versions without variables hash exactly as before'],
      ['Suites', 'integration tier green; delivery, store and route tests; UI with axe'],
    ],
    notEstablished: ['A test call uses defaults only; it cannot yet pass per-call values.', 'No real outside system has received a summary yet.', SHIP],
    evidenceLine: 'Verifier PASS 12/12 (attempt 2) on 3af208784.',
  },
};
