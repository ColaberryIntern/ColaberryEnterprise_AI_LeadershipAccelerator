/**
 * Facts for the AF12.27 closeout artifacts: nine one-page visuals covering the twelve finished
 * tickets on the intern-domain ladder.
 *
 * ## Why a data module and not nine hand-written pages
 *
 * Nine visuals sharing numbers is nine chances for one of them to drift. The capability counts,
 * the test counts and the identity ids appear on more than one page, so they are written once
 * here and read from here. A number that is not in this file does not go on a page.
 *
 * Every figure below was MEASURED this session, not estimated. Where the source is a production
 * query, the page says so; where it is a CI run, the run id is given. The two numbers most likely
 * to be challenged are the UUID collision rate (counted over 300,000 real randomUUID values, not
 * derived from the pattern) and the backend suite total (read off the CI summary line, not the
 * local run, because local is missing packages).
 *
 * Session CC-20261201-h8m2.
 */

const SESSION = 'CC-20261201-h8m2';
const LIST_URL = 'https://app.basecamp.com/3945211/buckets/7463955/todolists/10563443818';

/** The two domains this release created. Manager ids are org_members.id, builders are the plain
 *  TEXT names the loader string-matches on. */
const DOMAINS = [
  {
    key: 'recruiting',
    seq: 11,
    manager: 'Vivek',
    managerId: '318f46f8-d380-4563-9f66-a786d2117d20',
    builder: 'Harpreet Kaur',
    role: 'recruiter',
    sections: ['dashboard', 'placement'],
    capabilities: 13,
    stories: 28,
    purpose: 'Submit hire.refactored.ai applicants for jobs and find them work.',
  },
  {
    key: 'communications',
    seq: 12,
    manager: 'Jackie',
    managerId: 'a6db5276-2993-4e0b-ace9-0052ba841c80',
    builder: 'Megan Dimiyo-Mbenoun',
    role: 'communications',
    sections: ['dashboard', 'comms_hub'],
    capabilities: 14,
    stories: 29,
    purpose: 'Work the Comms Hub dashboard.',
  },
];

/** The ladder. `gate` names what the ticket proves; `state` is the shipping state, never "done". */
const LADDER = [
  ['T0', 'Ticket ladder in Basecamp', 'closing', 'The ladder itself, 14 tickets'],
  ['T1', 'tsc --noEmit clean on both stacks', 'closing', 'Backend and frontend typecheck'],
  ['T2', 'Frontend surface checked', 'closing', 'Section labels and the role dropdown'],
  ['T3', 'Backend suites green', 'closing', 'Unit tier, measured in CI'],
  ['T4', 'Session log written', 'closing', 'docs/sessions, PROGRESS.md is sealed'],
  ['T5', 'One commit, one PR', 'closing', 'PR 4605, then 4608'],
  ['T6', 'CI green on the PR', 'closing', 'Six required checks'],
  ['T7', 'MERGE (Ali)', 'closing', 'Merged, not just approved'],
  ['T8', 'One deploy', 'closing', 'Registry mode, image published'],
  ['T9', 'Production step 1: constraint, members, elevations', 'closing', 'Roles and identities'],
  ['T10', 'Production step 2: the story ladders', 'closing', '28 and 29 stories'],
  ['T11', 'Production verification: can they see it', 'closing', 'Sign-in path, end to end'],
  ['T12', 'Handoff and close', 'open', 'Waits on the candidate seed'],
  ['T13', 'BLOCKER: nothing seeds the L0-CHOOSE list', 'open', 'Waits on PR 4611 merge'],
];

/** The five places the mgmt-role and section lists are written down, plus the by-value pin that
 *  behaves like a sixth. `caught` is whether this copy failed on a change TODAY. */
const COPIES = [
  ['backend/src/services/access/mgmtRoles.ts', 'The nominal source of truth', 'edited', false],
  ['backend/src/server.ts (CHECK literal)', 'Self-widens: DROP and re-ADD every boot', 'edited', false],
  ['frontend/src/services/communityAdminApi.ts', 'Role union type and label map', 'caught me', true],
  ['.../communityRoles/ExtraSectionsEditor.tsx', 'Section labels; missing = bare key shown', 'edited', false],
  ['.../campus/hq/__tests__/hqModel.test.ts', 'PARSES mgmtRoles.ts and asserts a COUNT', 'caught me', true],
  ['.../board/__tests__/boardServices.test.ts', 'Pins resolved sections BY VALUE', 'caught me', true],
];

/** The builder join, step by step. The silent-failure column is the point of the page. */
const JOIN = [
  ['Email arrives', 'startSignIn(email)', 'Route answers "a code is on its way" either way'],
  ['Email to name', 'exactly ONE community_members.display_name', 'Two matches or none returns []'],
  ['Name to domain', 'lower(btrim(intended_builder)) string match', 'A typo grants nothing, silently'],
  ['Domain to known', 'agentDomains.length > 0', 'known false means no code is ever emailed'],
];

/** `known` is a disjunction. Any one true is enough, which is why the positive control matters. */
const KNOWN_TERMS = ['isApprover', 'staffGrant', 'admin_users', 'govMember', 'agentDomains.length > 0'];

/** Shipping ladder per PR. Five states, never collapsed into "done". */
const PRS = [
  ['4605', 'Domains, roles, capabilities', true, true, true, true, true],
  ['4608', 'Manager id read from the matrix', true, true, true, true, true],
  ['4611', 'Seed the L0-CHOOSE candidates', true, true, false, false, false],
  ['4612', 'Split registrants off Comms Hub', true, true, false, false, false],
  ['4613', 'Stop the redactor eating UUIDs', true, true, false, false, false],
];
const PR_STATES = ['built', 'tested', 'merged', 'deployed', 'prod-verified'];
const PR_BASE = 'https://github.com/ColaberryIntern/ColaberryEnterprise_AI_LeadershipAccelerator/pull/';

/** Test evidence. Counts are suite-level where a suite count exists, else test-level. */
const TESTS = [
  ['managerIdentityParity', 16, 'Registry and matrix agree for every domain'],
  ['candidateSeedPlan', 10, 'Four per domain, offset by one'],
  ['piiRedactionUuid', 21, 'Half assert the fix did not go too far'],
  ['agentFactoryDomainRoles', 32, 'Includes the no-role-was-widened guard'],
  ['mgmtSectionGate (17 suites)', 199, 'Every guarded path is classified'],
  ['boardServices', 17, 'Sections pinned by value'],
  ['commsHubRegistrantRoutes', 12, 'Who reaches registrants'],
  ['grantCommsHubAccess', 5, 'The grant script'],
];

/** The CI tier totals, read off the summary line rather than counted by hand. */
const CI = {
  suites: 3612,
  tests: 58985,
  failedSuites: 1,
  run: '46752209220',
  requiredChecks: 6,
  nonGating: 'Integration tier (Postgres)',
  flakeSuite: 'whatsappClaim.integration.test.ts',
};

/** The L0-CHOOSE blocker, measured against production. */
const BLOCKER = {
  domains: 12,
  buildersStuck: 9,
  candidateRows: 0,
  perDomain: 4,
  total: 48,
  offsetFrom: 2,
  offsetTo: 5,
  askedBy: ['Sarbjit Kaur, by email', 'Victoria Spencer-Auber, change request in the product'],
};

/** The PII redactor measurement. Counted, not derived. */
const PII = {
  sampled: 300000,
  matched: 360,
  rate: '1 in 833',
  predicted: '1 in 1,153',
  why: 'The pattern also matches runs spanning the later groups, which arithmetic over the first three missed.',
};

/** What this release does NOT establish. Every line is a deliberate absence, not an oversight. */
const NOT_DONE = [
  ['Neither agent is built', 'agent_id is null on both domains, not a fabricated id'],
  ['No capability is validated', 'Every record is draft; Vivek and Jackie confirm scope themselves'],
  ['Nobody gained approver rights', 'TOOL_GRANT_APPROVERS is still Ali and Kes'],
  ['The candidate list is still empty', 'The seeder only reaches prod through dist, so it waits on a merge'],
  ['Megan still reaches event registrants', 'Names, emails and phone numbers, until PR 4612 merges'],
  ['The four builders have not been told', 'The message asks them to choose from a list that is empty'],
  ['Victoria\'s change request is unanswered', 'Held so the reply can point at a populated list'],
  ['llmCallWrapper and openaiInstrumented', 'Call the redactor and still have no suites of their own'],
];

/** Production verification, T11. Each row is a query that was actually run. */
const PROD_CHECKS = [
  ['Harpreet resolves to exactly one name', 'matches the registry string', true],
  ['Megan resolves to exactly one name', 'matches the registry string', true],
  ['known is true for both', 'so a sign-in code will actually send', true],
  ['Both are recorded humans', 'not agent rows', true],
  ['Story ladders exist', '28 and 29 stories', true],
  ['First turn is the same as the other seven', 'Build your Command Center', true],
  ['Both managers resolve', 'manager_identity_id to org_members.id', true],
  ['Positive control: Kalkidan', 'an untouched builder still resolves', true],
];

/** The three decisions taken after the domains landed. */
const DECISIONS = [
  ['Seed candidates from the capability matrices', '4611',
    'Not by hand, and not by routing through twelve managers.'],
  ['Split registrants onto their own section key', '4612',
    'Megan\'s role reached names, emails and phone numbers.'],
  ['Narrow the card redactor, do not retune it', '4613',
    'Tightening the pattern would trade a false positive for a false negative.'],
];

/** The deploy-proof trick worth remembering: the constraint text is the receipt. */
const DEPLOY_PROOF = {
  constraint: 'ck_community_members_mgmt_role',
  before: 'contained neither recruiter nor communications',
  after: 'contains both',
  why: 'server.ts DROPs and re-ADDs this constraint every boot, so its text proves the image is new.',
};

/** The trap that decided the seeder\'s file extension. */
const DIST_TRAP = {
  what: 'tsc compiles .ts and does not copy .js',
  effect: 'A hand-written .js under src/scripts/ is ABSENT from the production image.',
  evidence: 'provisionAgentDomainProjects.js documents a run path that does not exist in the container.',
  fix: 'seedAgentDomainCandidates was written as .ts so it lands in dist.',
};


/** The seed, as it actually landed in production on 2026-12-01. Measured, both ends. */
const SEED_RESULT = {
  before: 0,
  after: 48,
  perDomain: 4,
  domains: 12,
  secondRunLeft: 48,
  deployedSha: '613885950c04f8b18ca570e97e4817c47d89dc8b',
  distProof: 'dist/scripts/seedAgentDomainCandidates.js is in the image; the hand-written '
    + 'provisionAgentDomainProjects.js is NOT, which is the trap that decided the file extension.',
};

/** Reachability, proved by calling the product's own functions rather than a hand-written SELECT. */
const REACH = [
  ['Harpreet Kaur', 'recruiting', 4, true],
  ['Megan Dimiyo-Mbenoun', 'communications', 4, true],
  ['Kalkidan Bezabeh, positive control', 'admissions', 4, true],
  ['nobody@example.invalid, negative control', '(none)', 0, true],
];

/** The defect found by running the seeder, not by reading it. */
const COUNTER_BUG = {
  symptom: 'The run wrote all 48 rows and printed "written": 0.',
  cause: 'sequelize.query with no type resolves an INSERT to [insertId, affectedRows], so the '
    + 'second element is a NUMBER. Reading .rowCount off a number gives undefined, and ?? 0 '
    + 'turned every successful insert into a reported zero.',
  whyItMatters: 'A run that wrote everything and a re-run that correctly wrote nothing printed '
    + 'IDENTICAL output, so the idempotency guarantee could not be checked from the output of '
    + 'the very script that makes it.',
  fix: 'ON CONFLICT DO NOTHING RETURNING id, so the returned set length IS the number written. '
    + 'That answer comes from Postgres, not from the metadata shape of an ORM.',
  crossCheck: 'main() now compares the counter against the before/after row count and fails loudly '
    + 'if the two disagree.',
  pr: '4615',
  dataIsFine: 'Production data was always correct: 48 rows, and a second apply left them at 48. '
    + 'This fixes the REPORT, not the data.',
};

module.exports = {
  SESSION, LIST_URL, DOMAINS, LADDER, COPIES, JOIN, KNOWN_TERMS,
  PRS, PR_STATES, PR_BASE, TESTS, CI, BLOCKER, PII, NOT_DONE, PROD_CHECKS,
  DECISIONS, DEPLOY_PROOF, DIST_TRAP, SEED_RESULT, REACH, COUNTER_BUG,
};
