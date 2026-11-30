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
};
