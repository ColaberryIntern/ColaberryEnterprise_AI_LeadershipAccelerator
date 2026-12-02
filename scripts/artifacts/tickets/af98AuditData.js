/**
 * The AF9.8 pre-handoff audit, 2026-12-02: every check run against the two new builders' setup
 * before any message went out to them.
 *
 * ## The method, because it is the reason the findings are real rather than imagined
 *
 * Ali asked for a hundred things that could have gone wrong. Inventing a hundred plausible risks
 * is easy and worth nothing. So the method was: enumerate every table in the database that keys on
 * a domain, an agent or a builder (32 of them), then DIFF the two new builders against the seven
 * established ones across each. A field the seven carry and the two do not is a gap by
 * construction, not by opinion. Where the platform had its own checker, that checker was run
 * rather than reimplemented.
 *
 * Every row below was measured in production. `verdict` is one of:
 *   PASS      measured at parity with the seven
 *   FIXED     a real gap, found and corrected in this session
 *   OPEN      a real gap that is NOT ours to close, named with whose it is
 *   NOT-OURS  a platform-wide condition that is the same for all nine, so not a gap for these two
 */

const SESSION = 'CC-20261201-h8m2';
const DEPLOY = 'db938de4045b';

/** [area, check, verdict, note] */
const CHECKS = [
  // ---- identity and sign-in -------------------------------------------------------------
  ['Identity', 'community_members row exists for each builder', 'PASS', 'both present'],
  ['Identity', 'display_name resolves to EXACTLY one row', 'PASS',
    'the loader returns nothing if two names match, silently; 1 row each'],
  ['Identity', 'community role is staff', 'PASS', 'required for the management bridge'],
  ['Identity', 'mgmt_role is set', 'PASS', 'recruiter and communications'],
  ['Identity', 'enrollment row exists', 'PASS', 'the bridge mints a token from it'],
  ['Identity', 'email resolves from the roster, not a hardcoded list', 'PASS',
    'a name is not an identity and one builder has two accounts'],
  ['Identity', 'known = true, so a sign-in code will actually send', 'PASS',
    'the route says a code is on its way either way; this is the real check'],
  ['Identity', 'negative control: an unknown address stays unknown', 'PASS',
    'without it a check that passes for everyone looks like a passing check'],
  ['Identity', 'sections include dashboard', 'PASS', 'agent-domains-mine requires it'],
  ['Identity', 'sections include agents', 'FIXED',
    'all seven held it as an extra section; both new ones had none, so the Agent Factory page would have refused them'],

  // ---- the domain record ----------------------------------------------------------------
  ['Domain', 'agent_domain_projects row exists', 'PASS', ''],
  ['Domain', 'domain_key present in the code registry', 'PASS', 'seq 11 and 12'],
  ['Domain', 'intended_builder set', 'PASS', ''],
  ['Domain', 'intended_builder_state is verified_active', 'PASS', 'the only state granting read access'],
  ['Domain', 'manager_identity_id set', 'PASS', 'Vivek and Jackie'],
  ['Domain', 'manager_identity_id resolves to a real org_members row', 'PASS',
    'an earlier reading said Vivek had none; that was from a truncated listing and was wrong'],
  ['Domain', 'capability matrix manager id agrees with the database', 'PASS',
    'the provision plan reads the JSON, not the registry, which is how it diverged before'],
  ['Domain', 'manager_can_reach flag matches the computed answer', 'FIXED',
    'stored false on communications and null on recruiting while both compute true'],
  ['Domain', 'agent_id linked to the domain', 'FIXED', 'both were null until AF9.8'],
  ['Domain', 'student_project_id set', 'PASS', ''],
  ['Domain', 'tenant_id set', 'PASS', ''],

  // ---- the agent ------------------------------------------------------------------------
  ['Agent', 'ai_agents row exists', 'FIXED', 'created by the boot seed from two registry entries'],
  ['Agent', 'enabled is false', 'PASS', 'Release Zero floor'],
  ['Agent', 'status is idle', 'PASS', ''],
  ['Agent', 'autonomy_level is observe', 'PASS', 'auto-classified from an empty tool list'],
  ['Agent', 'tools_granted is empty', 'PASS', 'granting one is a separate decision'],
  ['Agent', 'category is a legal member of the union', 'PASS', 'operations, following the Sales precedent'],
  ['Agent', 'category is NOT outbound', 'PASS', 'that category means the agent sends; these send nothing'],
  ['Agent', 'agent_type is ai_employee', 'PASS', 'not ai_staff_mentor, which claims a student surface'],
  ['Agent', 'record_kind is employee', 'PASS', ''],
  ['Agent', 'reports_to_type is human', 'PASS', ''],
  ['Agent', 'reports_to_org_member_id set', 'PASS', 'Vivek and Jackie, from the domain manager'],
  ['Agent', 'admin_users row for the agent identity', 'PASS', '1 each, same as the seven'],
  ['Agent', 'agent enrollment row', 'PASS', '1 each'],
  ['Agent', 'agent community_members row', 'PASS', '1 each'],
  ['Agent', 'email_slug / display_name parity', 'PASS', 'null on all nine'],
  ['Agent', 'system_prompt and persona parity', 'PASS', 'null on all but Dara, who is further along'],
  ['Agent', 'no duplicate agent row created', 'PASS', 'the seed find-or-creates on agent_name'],

  // ---- the manager ----------------------------------------------------------------------
  ['Manager', 'manager holds a section that reaches the domain', 'FIXED',
    'Vivek was on support, whose entire grant is students: he could not open her board at all'],
  ['Manager', 'the fix did not widen the role for anyone else', 'PASS',
    'granted per member; zero other support users gained dashboard'],
  ['Manager', 'the platform audit agrees the manager can reach', 'FIXED',
    'it reported 1 of 12 cannot reach: recruiting. It now reports none'],
  ['Manager', 'at least one agent reports to the manager', 'PASS', ''],
  ['Manager', 'org member email matches the token email', 'PASS', ''],

  // ---- the board ------------------------------------------------------------------------
  ['Board', 'project row exists', 'PASS', ''],
  ['Board', 'project_stage, target_mode, name parity', 'PASS', 'identical to the seven'],
  ['Board', 'stories exist', 'PASS', '28 and 29'],
  ['Board', 'all seven ladder rungs present', 'PASS', 'exactly one story per rung per domain'],
  ['Board', 'Command Center present', 'PASS', ''],
  ['Board', 'Command Center is the FIRST story', 'PASS', 'position 0, like all nine'],
  ['Board', 'no duplicate story ids', 'PASS', '0 duplicates'],
  ['Board', 'stories sit on a single task list', 'PASS', '13 lists exist, 1 is used'],
  ['Board', 'release key is autonomy:R0 only', 'PASS', 'same as all nine'],
  ['Board', 'narrative, autonomy_stage, story_kind, build all populated', 'PASS', '100 percent'],

  // ---- the thing that mattered most ------------------------------------------------------
  ['Acceptance', 'capability_ladder stories carry acceptance', 'PASS', '14 of 14'],
  ['Acceptance', 'rung_gate stories carry acceptance', 'PASS', '2 of 2'],
  ['Acceptance', 'command_center story carries acceptance', 'FIXED', 'was 0 of 2'],
  ['Acceptance', 'implementation stories carry acceptance', 'FIXED', 'was 0 of 27'],
  ['Acceptance', 'research stories carry acceptance', 'FIXED', 'was 0 of 10'],
  ['Acceptance', 'legacy_migration stories carry acceptance', 'FIXED', 'was 0 of 2'],
  ['Acceptance', 'STORY-000 is byte-identical to the seven', 'FIXED',
    'copied from a live row after checking the seven agreed on exactly one value'],
  ['Acceptance', 'overall gradeable percentage matches the seven', 'FIXED',
    '28 percent before, 100 percent after; the seven are also 100 now'],
  ['Acceptance', 'five ungradeable stories on ESTABLISHED boards also fixed', 'FIXED',
    'four on admissions and one elsewhere, swept up by the same migration'],

  // ---- capabilities and candidates --------------------------------------------------------
  ['Capability', 'a capability matrix JSON exists for each domain', 'PASS', '13 and 14 capabilities'],
  ['Capability', 'all twelve matrices load without throwing', 'PASS', 'a missing file throws for everyone'],
  ['Capability', 'the matrices are inside the production image', 'PASS',
    'the Dockerfile copies the whole capabilities directory'],
  ['Candidates', 'four candidates per domain', 'PASS', '48 platform-wide'],
  ['Candidates', 'source is research', 'PASS', ''],
  ['Candidates', 'product_state is unchecked', 'PASS', ''],
  ['Candidates', 'no matched_feature_key while unchecked', 'PASS', 'the schema forbids one'],
  ['Candidates', 'every candidate carries a source note', 'PASS', '0 missing'],
  ['Candidates', 'offered capabilities 2 to 5, not 1 to 4', 'PASS',
    'the first is the one already in flight; offering it back is noise'],
  ['Candidates', 'each builder sees only their own domain', 'PASS', 'no cross-domain leakage'],

  // ---- reachability through the product itself --------------------------------------------
  ['Reachability', 'resolveOwnerIdentityIds returns an identity', 'PASS', 'run for all nine'],
  ['Reachability', 'loadMyDomains returns their own domain', 'PASS', 'run for all nine'],
  ['Reachability', 'listCandidates returns four', 'PASS', 'run for all nine'],
  ['Reachability', 'checked through the product functions, not a hand query', 'PASS',
    'a SELECT proves rows exist; this proves the route would find them'],

  // ---- genuinely still open ----------------------------------------------------------------
  ['Repo', 'a github connection linked to the domain project', 'OPEN',
    'MEGAN HAS NONE; HARPREET’S POINTS AT AN OLD PROJECT. Verification keys on project_id, so no story can ever verify until each connects the new one'],
  ['Repo', 'the seven connected their own repos', 'PASS',
    'six to seven days after their project was created, so this is the builder’s step and not provisioning'],
  ['Repo', 'a story anywhere tells a builder to connect a repo', 'OPEN',
    'ZERO stories mention it on any board. The seven were told out of band, so the handoff email must say it'],
  ['Repo', 'a stale connection cannot be graded as new work', 'PASS',
    'verification keys on project_id, so Harpreet’s old repo is inert rather than wrong'],

  // ---- platform-wide, the same for all nine -------------------------------------------------
  ['Platform', 'capability_agent_maps rows', 'NOT-OURS', '0 for all nine builders'],
  ['Platform', 'agent_report_subscriptions / cron_schedule_configs', 'NOT-OURS', 'none for any domain agent'],
  ['Platform', 'the Command Center backfill is safe to run', 'OPEN',
    'IT IS NOT. It reports "created" for all twelve domains because it scopes existence by task_list_id and targets the r0 list, while every board uses a different single list. Running it would duplicate twelve stories. NOT RUN'],
  ['Platform', 'the acceptance backfills are reachable in production', 'OPEN',
    'both are .js, so neither is in dist. They had to be copied into the container by hand. Any domain provisioned after October starts ungradeable'],
  ['Platform', 'the factory audit can see its own spine tables', 'OPEN',
    'it reports six tables missing that demonstrably exist, so its governance section reads empty'],
  ['Platform', 'other managers reach through a scoped login', 'NOT-OURS',
    'website reaches only via a legacy full-admin login; not one of ours'],
  ['Platform', 'unstaffed domains', 'NOT-OURS', 'website, learner_success and executive have no builder'],
];

const COUNTS = CHECKS.reduce((a, [, , v]) => { a[v] = (a[v] || 0) + 1; return a; }, {});

/** The four fixes that changed production, for the summary panel. */
const FIXES = [
  ['41 stories had no acceptance criteria',
    'command_center, implementation, research and legacy_migration. The generator emits acceptance for ladder stories only; the rest came from one-time backfills that ran in October, before these domains existed.',
    'Ran both backfills plus a guarded copy for STORY-000. 28 percent to 100 percent, and five established-board stories fixed with them.'],
  ['Vivek could not open Harpreet’s board at all',
    'His mgmt_role is support, whose entire grant is the students section. Every other manager holds dashboard through their role. The platform’s own audit called it: 1 of 12 cannot reach.',
    'Granted dashboard as a per-member extra section. Role untouched, no other support user affected, audit now reports none.'],
  ['Neither builder could open the Agent Factory page',
    'All seven established builders carry the agents section as a per-member extra. Both new ones had an empty list, so that page would have refused them.',
    'Granted agents the same way the seven have it, rather than widening either role definition.'],
  ['manager_can_reach was wrong on both domains',
    'Stored false on communications and null on recruiting, while the computation says both managers can reach. The column feeds reports.',
    'Set to match the computed answer, and only after re-running the audit to confirm it.'],
];

module.exports = { SESSION, DEPLOY, CHECKS, COUNTS, FIXES };
