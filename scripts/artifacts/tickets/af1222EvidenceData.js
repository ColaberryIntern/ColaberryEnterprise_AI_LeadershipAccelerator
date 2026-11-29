/**
 * Builder evidence for AF12.22, from Sarbjit Kaur's own words on 28 Nov 2026.
 *
 * AF12.22 says the instruction a builder reads does not name the artifact the grader will look
 * for. That is an argument until a builder asks the question unprompted. On 28 Nov she sent two
 * emails to her accountable manager, and two of her ten questions are exactly that question,
 * asked before she would start work.
 *
 * Quoted verbatim, trimmed only of greeting and signature. Her email address is deliberately not
 * recorded here: the ticket needs the questions, not the address.
 *
 * ONE data module behind both PDFs, so a quote on the visual is the same quote in the document.
 */

const BUILDER = 'Sarbjit Kaur';
const DOMAIN = 'marketing';
const CAPABILITY = 'Social Signal Discovery (public-platform buying-signal discovery)';
const MEASURED_ON = '29 Nov 2026';

/**
 * Where her board actually sits, measured in accelerator_prod. She is asking L1 questions on a
 * board whose L1 rung has not started and whose L0 rung carries no credit.
 */
const BOARD = [
  ['L0-CHOOSE', 'in_progress', 'Answered by email 28 Nov. Not credited.'],
  ['L0-SCOPE-SHEET', 'not_started', 'No credit'],
  ['L0-ASK-FOR-A-SCREEN', 'not_started', 'No credit'],
  ['L1-BY-HAND', 'not_started', 'She is working on it today'],
  ['L2-IN-THE-APP', 'not_started', 'No credit'],
  ['L3-TOOL-REQUEST', 'not_started', 'No credit'],
  ['L4-AGENT-WATCHED', 'not_started', 'No credit'],
];

/** Her first email, 28 Nov 2026, 8:45 AM. Six numbered questions, verbatim. */
const EMAIL_ONE = {
  when: '28 Nov 2026, 8:45 AM',
  to: 'Sohail, with Ali copied',
  subject: 'R0 manual validation for the Social Signal Discovery capability',
  lead: 'I am working through the R0 manual validation for the Social Signal Discovery capability. '
    + 'Before proceeding further, I need clarification on a few items:',
  questions: [
    'Which keywords should we use to identify potential enterprise AI buyers?',
    'What specifically qualifies as a buying signal versus general AI interest?',
    'Which Discourse forums should be included?',
    'Is signed-in browsing permitted, or should research be limited to publicly accessible pages?',
    'Does the local research register count as the required outcome for this exercise?',
    'Should the research findings remain in the private working folder, or is a sanitized summary also expected?',
  ],
  closing: 'I have started an exploratory Reddit search, but I am keeping those findings '
    + 'provisional until the criteria are confirmed.',
};

/** Her second email the same day, 5:03 PM, after no answer arrived. */
const EMAIL_TWO = {
  when: '28 Nov 2026, 5:03 PM',
  to: 'Sohail, with Ali copied',
  subject: 'Re: R0 manual validation for the Social Signal Discovery capability',
  lead: 'Before I start the L1 by-hand research, I would like to confirm the keyword list and '
    + 'what we should count as a buyer signal.',
  sections: [
    ['Draft keywords', 'Existing seven in the scanner: AI training, enterprise AI, AI leadership, '
      + 'AI upskilling, AI transformation, GenAI workforce, AI bootcamp. Five proposed additions: '
      + 'how to train employees on AI, AI training for my team, AI adoption roadmap, AI center of '
      + 'excellence, Chief AI Officer.'],
    ['Target buyer', 'The capability description refers to an enterprise AI-leadership buyer, '
      + 'while the training website also serves individual professionals, beginners and founders. '
      + 'Should this first pass focus on enterprise buyers, individual learners, or both?'],
    ['Research size', 'All twelve keywords, or a smaller set for the first manual pass? She '
      + 'suggests the three the scanner searches on a cold start plus three to five approved additions.'],
    ['Proposed signal criteria', 'Count a result as a potential signal when it shows a real need '
      + 'involving AI training, workforce upskilling, AI adoption or AI leadership; a connection to '
      + 'a decision-maker, team leader, executive or organization; and evidence of intent, such as '
      + 'asking for recommendations, options, providers or help. General AI discussion, news, tool '
      + 'announcements and job postings would not qualify on their own.'],
  ],
  closing: 'I will record the approved keywords and criteria in the private L1 research worksheet '
    + 'once confirmed.',
};

/**
 * Which of her ten questions this ticket is about, and which belong elsewhere.
 *
 * The honest split matters: most of what she asks is domain judgment that is correctly her
 * manager's to give. Only two are the platform's fault, and they are the two AF12.22 names.
 */
const MAPPING = [
  ['Q5 Does the local research register count as the required outcome?', 'AF12.22', true,
    'This is the ticket, word for word. The L1 acceptance asks for a run log, and nothing tells '
    + 'her whether her register is it.'],
  ['Q6 Private folder, or is a sanitized summary also expected?', 'AF12.22', true,
    'The second half of the same gap: not what to produce, but where to put it so the grader '
    + 'finds it.'],
  ['Q4 Is signed-in browsing permitted?', 'Unowned', false,
    'A governance question with no named owner. Not this ticket, and not her manager either.'],
  ['Q1, Q2, Q3 and all of the second email', 'Her manager', false,
    'Keywords, buyer definition, forum list, signal criteria and research size are domain '
    + 'judgment. Correctly asked, correctly addressed to Sohail.'],
];

/** What the grader would actually need, measured from the verifier on origin/main. */
const GRADER_WANTS = [
  ['A tick in .colaberry/progress.json', 'In HER repository', 'She has not been told this'],
  ['A commit naming marketing.CAP.<capability>.L1-BY-HAND', 'In HER repository', 'She has not been told this'],
  ['The repo tree', 'Negative evidence only', 'Cannot credit anything on its own'],
];

module.exports = {
  BUILDER, DOMAIN, CAPABILITY, MEASURED_ON,
  BOARD, EMAIL_ONE, EMAIL_TWO, MAPPING, GRADER_WANTS,
};
