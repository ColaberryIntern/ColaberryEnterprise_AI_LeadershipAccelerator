/**
 * Voice AI Studio ticket artifact data: VS2.7, the M2 live test calls (2026-11-29). Same rules as vsData.js.
 * Figures come from Twilio's own call records, the production database (call meter) and the run log;
 * call ids are shortened and no phone number or provider call id appears (the repo is public).
 */
const SESSION = 'CC-20261124-2ptc';
const OK = '#2e7d32';

module.exports = {
  'VS2.7': {
    code: 'VS2.7', date: '2026-11-29', session: SESSION,
    short: 'Both engines took real phone calls to the authorized test number, inside every limit',
    title: 'Live test calls LIVE-01 to LIVE-03 (M2)', docName: 'LIVE_TEST_CALLS', status: 'PASS 11/12 (attempt 1), 3 live calls',
    commits: 'deployed builds d9dd41a0a, 4c330fbda and 66a6c21d7; evidence commit db0c5f5ac',
    decision: 'None for this ticket. Next owner decisions: the retention period and the per-assistant moves (M4).',
    ladder: ['done', 'done', 'done', 'active', 'active', 'todo'],
    asked: 'Inside the window the owner confirms at M2, run the readiness check, then real calls on Engine A and Engine B to the one authorized number: greeting with AI disclosure, a Colaberry question, an interruption, one read-only tool. Record the provider read-back, cost and the owner\'s feedback. At most 3 attempts, 180 s each, $5, never from CI.',
    delivered: 'Three calls, run live-20261129: LIVE-01 on Engine A (OpenAI gpt-4o, Twilio ConversationRelay), LIVE-02 on Engine B (OpenAI Realtime), LIVE-03 on Engine A again after the call meter shipped. All three were answered and completed. Test mode was switched on only around the calls and is off. The calls exposed that no code recorded turns or usage; PR 4494 fixed that and LIVE-03 is the first call with those records.',
    takeaway: 'Both engines held a real conversation on the first try. Three calls, 114 seconds, 4.2 cents of carrier cost, nothing outside the limits.',
    cards: [
      { n: '3 of 3', k: 'calls answered and completed', color: OK },
      { n: '114 s', k: 'total talk time (43, 42, 29)' },
      { n: '$0.042', k: 'Twilio carrier cost, of the $5 budget', color: OK },
      { n: '0.53 to 0.85 s', k: 'time to first word, LIVE-03', color: OK },
    ],
    checks: [
      ['Two answered conversations with owner feedback', true],
      ['Attempts within 3, every call within 180 s and $5', true],
      ['Only the authorized number was dialed', true],
      ['A read-only tool used on a live call', false],
      ['A barge-in recorded on a live call', false],
    ],
    diagramTitle: 'How one test call runs',
    mermaid: 'flowchart LR\n  P[Readiness check] --> T[Test Lab: 1 of 3 attempts]\n  T --> W[Twilio dials the one allowed number]\n  W --> E{Engine}\n  E -->|A| R[ConversationRelay + gpt-4o]\n  E -->|B| S[Media Stream + Realtime]\n  R --> M[Call meter: turns and tokens]\n  S --> M',
    sections: [
      { h: 'The three calls', p: [
        'LIVE-01, Engine A: answered after about 5 s, 43 s long, 4 replies all successful, first text typically 0.56 s (slowest 0.77 s). Owner: "voice was fine".',
        'LIVE-02, Engine B: 42 s long. One warning: our cancel reached OpenAI after its own voice detection had already stopped the reply. Harmless; now logged as expected (PR 4494). Owner: no real difference from Engine A.',
        'LIVE-03, Engine A with the call meter: 29 s, 3 caller and 3 agent turns, time to first word 527, 854 and 673 ms, 1,313 input and 75 output tokens (recorded, not yet priced).',
      ] },
      { h: 'What the calls found', p: ['Nothing wrote the per-turn or usage tables, so the latency alarm, the Studio call detail and the spend views were blank. PR 4494 added the call meter, and made the spend guard count a call at the worst-case rate until its usage is priced. Graded 12/12 independently; deployed 3:51 PM CST.'] },
      { h: 'Not proven on a live call', p: [
        'The calendar tool: the owner did not ask about booking on any call. Proven instead without a call, in production: asked "When can I book a strategy call with your team?", Engine A chose the tool, the read-only lookup succeeded, and it answered with three real Central Time slots.',
        'A barge-in: none was recorded. Twilio\'s answered_by is empty because answering-machine detection is off, so "a person answered" rests on the owner\'s feedback.',
      ] },
    ],
    evidence: [
      ['Readiness', 'voice:preflight --mode test: READY, 0 blockers, each time test mode was switched on (before LIVE-01 and before LIVE-03)'],
      ['Provider read-back', 'Twilio call records: completed, 43 / 42 / 29 s, $0.014 each'],
      ['Call meter', 'LIVE-03 rows in voice_turns and voice_usage on production'],
      ['Limits', '3 attempts used of 3, run live-20261129; test mode off afterwards (startup line testEnabled=false)'],
      ['Number safety', 'test-number digits in the added lines: 0 (checked on the host)'],
      ['Restricted record', 'full call records kept on the production host only, owner-only file'],
    ],
    notEstablished: ['Engine B under the call meter: LIVE-02 ran before the meter shipped.', 'Model cost in dollars: tokens are recorded but unpriced until a dated official rate card.'],
    evidenceLine: 'deployed d9dd41a0a, 4c330fbda, 66a6c21d7; evidence db0c5f5ac; restricted record on the production host',
  },
};
