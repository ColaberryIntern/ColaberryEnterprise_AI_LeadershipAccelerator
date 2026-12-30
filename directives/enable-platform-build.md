# Enable the platform-built Command Center and Demo (L13.1)

## Purpose

Two options, chosen per project when its build starts (`setupMode`):

| Mode | Who makes the Command Center and demo | Cost to us | Who uses it |
|---|---|---|---|
| `student` (default) | The student: STORY-000 and STORY-900 are tasks on their board | none | every student project |
| `platform` | The platform builds, stores and hosts them; those two stories do not exist | about $2 a project | client demos from the enterprise intake (`services/sbp/clientDemo.ts`) |

Student projects are never built by the platform (Ali, 2026-11-25). No student route accepts the mode.

## Inputs

| Input | Where | Notes |
|---|---|---|
| `OPENAI_API_KEY` | GitHub repo **Actions secret** | The stored production key (Ali, 2026-11-24). Only the step that starts the key proxy sees it. Rotating the backend key means updating this secret too. |
| `SBP_PLATFORM_BUILD` | backend env | Master switch: `on`, or anything else for off (default). It does not choose projects; the older `all` and id-list values mean off. |
| `PLATFORM_BUILD_DAILY_MAX` | backend env | Most platform builds in any 24 hours, all projects together. Default 5 (about $10). |
| `PLATFORM_BUILD_CLIENT_ENROLLMENT` | backend env | The one enrollment that holds client demo projects. Empty refuses client demos. |
| `GITHUB_TOKEN` | backend env (already set in production) | Needs `workflow` scope to dispatch the runner. Production's token has it. |
| `PLATFORM_API_BASE` | GitHub repo **Actions variable**, optional | Defaults to `https://enterprise.colaberry.ai` |
| `PLATFORM_BUILD_MODEL` | GitHub repo **Actions variable**, optional | Defaults to `gpt-6.2-sol`. Must have a price in `scripts/platformBuild/codexConfig.cjs`. |
| `.github/workflows/platform-build-runner.yml` | must be on `main` | The backend only accepts OIDC tokens from this file on `refs/heads/main` |

## Steps

1. **Add the secret.** GitHub, repository Settings, Secrets and variables, Actions, New repository
   secret: `OPENAI_API_KEY`. Success: `gh secret list` shows it.
2. **Deploy the backend** with `scripts/deploy-prod.sh` (never a hand-run compose). Success: the
   boot log has no `[boot] platform build schema unavailable` line, and
   `SELECT to_regclass('platform_build_runs'), to_regclass('platform_build_artifacts');`
   returns two non-null values.
3. **Turn it on.** Set `SBP_PLATFORM_BUILD=on` and `PLATFORM_BUILD_CLIENT_ENROLLMENT=<enrollment id>` in
   the production backend env and redeploy the backend. Success: both are visible in
   `docker exec accelerator-backend printenv SBP_PLATFORM_BUILD PLATFORM_BUILD_CLIENT_ENROLLMENT`.
4. **Start a client demo.** The enterprise intake does it when an interview finishes
   (`services/enterpriseIntake/enterpriseIntakeDemo.ts`, retried by the 5-minute sweep for interviews from
   the last 7 days, so **turning the switch on also builds for recent interviews that were refused while it
   was off**, at most one per sweep, up to the daily cap). By hand:
   `startClientDemo({ understandingId })`. Success: a log line
   `"event":"platform_build_dispatched"` with the project id, and a new run in the repository's
   Actions tab named "Platform build runner".
5. **Wait for the run** (typically 15 to 40 minutes). Success: the run is green, its log ends with
   `{"event":"uploaded",...}`, and `platform_build_runs.status = 'uploaded'` for that run.
6. **Read the status** (`clientDemoStatus(understandingId)`). Success: `state: "ready"` with both links,
   and both pages render.
7. **Confirm students are untouched.** Success: a new student project has STORY-000 and no row in
   `platform_build_runs`.

## Outputs

- `platform_build_runs`: one row per attempt, `queued -> dispatched -> building -> uploaded | failed`.
- `platform_build_artifacts`: one row per stored version per kind (`command_center`, `demo`),
  exactly one `active` per kind. Versions are never deleted.
- Served pages under `/api/platform-view/<signed token>/` (Command Center), `.../demo/` (Demo).
- Log events (service `sbp-platform-build`): `platform_build_dispatched`,
  `platform_build_not_queued`, `platform_build_dispatch_failed`, `platform_build_bundle_served`,
  `platform_build_uploaded`, `platform_build_upload_refused`, `platform_build_runner_failed`,
  `platform_build_runner_refused`, `platform_build_stale_runs_failed`, `platform_view_failed`.

## Verification

- `SELECT status, error_class, cost_usd FROM platform_build_runs WHERE project_id = '<id>' ORDER BY created_at DESC;`
  shows `uploaded` with a cost.
- `SELECT kind, version, status, bytes FROM platform_build_artifacts WHERE project_id = '<id>';`
  shows an active `command_center` row (and normally an active `demo` row).
- The portal project read (`GET /api/portal/projects/<id>`) contains `platform_build.state = "ready"`
  and two `/api/platform-view/...` URLs.

## A client's build plan waits for approval (2026-12-29)

A client's first publish puts the plan and the hosted pages up and loads **no tasks**. A later plan version for a client
is published only by "Approve and load tasks" on the admin client page; every other publish of it answers
`409 ClientPlanNotApproved`. The rule is one function, `clientPublishDecision` in `services/sbp/clientBuildGate.ts`.

- "Client" means `build_intake.client_build = true`, or a project an Enterprise intake's understanding was handed to.
  It is never `setup_mode = 'platform'` alone: gov and Open House builds use that mode and are not held.
- Dates come from `services/sbp/clientBuildSchedule.ts`: working days, about eight weeks, no demo-prep block. Until
  tasks are loaded a client's pages show no dates.
- If the lookup fails, a platform-mode publish answers `503 ClientBuildUnknown` and changes nothing. Try again.

## Edge cases / failure modes

Once a rebuild has replaced a finished run, use **Rebuild the pages** wherever this table says to publish again.

| What happens | What the system does | What you do |
|---|---|---|
| Republish of a built project | Nothing new is built (`already_built_or_running`). The Command Center reads plan, progress and schedule live, so it is already current. | Nothing. |
| GitHub dispatch fails | Run marked `failed` with `AuthError`, `RateLimitError`, `ContractViolation` or `UpstreamUnavailable`. Next publish retries. | If `AuthError`: check the backend `GITHUB_TOKEN` scopes. |
| Runner never starts, or dies silently | After 120 minutes the next publish marks it `StaleRun` and queues a new one. If a rebuild ever replaced a finished run, a publish does not: after the same 120 minutes the Build plan card says the build failed and offers the button. | Nothing, unless it repeats. In that case: **Rebuild the pages**. |
| `OPENAI_API_KEY` missing or rejected | Runner reports `AuthError` and the run fails. | Step 1. |
| Agent fails or runs too long | Runner reports `AgentIncomplete`, `AgentTimeout` (30 min Command Center, 15 min demo), `QuotaError`, `RateLimitError` or `ModelUnavailable`; nothing is stored. | Re-publish, or raise `PLATFORM_BUILD_MINUTES_*` in the workflow. |
| Sandbox cannot be proven | Runner reports `SandboxUnavailable` before any paid call. | Run the "Platform build sandbox check" workflow on a PR; a runner image change is the usual cause. |
| Demo spec invalid but Command Center fine | Command Center stored, demo not; run `uploaded` with `error_class = DemoSpecInvalid` and the reasons in `error_detail`. | Optional: re-run later. |
| 3 failed runs for one project | Queue stops (`attempts_exhausted`). | Fix the cause, then `DELETE FROM platform_build_runs WHERE project_id = '<id>' AND status = 'failed';` and re-publish. |
| A client's hosted pages were built from an older plan | The admin client page says so. | **Rebuild the pages** on the Build plan card. The pages that are up stay up until the new ones are stored, and stay up if the build fails. |
| A row shows `failed` with `SupersededByRebuild` | Not a failure: a person replaced that finished run with a rebuild. It does not count toward the three. From then on an ordinary publish queues nothing for the project; only the button does. Exception: a rebuild that followed no finished run (none, or only failed ones) replaces nothing and leaves no such row, so an ordinary publish may still start a paid build, within three failures and the daily cap. | Nothing. Leave these rows out of the `DELETE` above (add `AND error_class IS DISTINCT FROM 'SupersededByRebuild'`), or the next publish may start a paid build. |
| Daily cap reached | `startClientDemo` refuses with `daily_cap` before any spend; a start that slips through is refused at queue time and logged as `platform_build_daily_cap`. | Raise `PLATFORM_BUILD_DAILY_MAX`, or publish again tomorrow. |
| A covered build could not be queued at all | The board has no STORY-000 and there is no hosted Command Center yet. | Re-publish; that queues a run. If attempts are exhausted, see the row above. |
| The flag is turned off after a project was retired | It stays retired: a republish adds nothing back while the project has a platform build run. | Nothing. Deleting that project's runs and republishing with the flag off brings STORY-000 back. |
| A link is opened after 12 hours | "Not ready yet" page. | Re-open the story in the portal; it mints a fresh link. |

## Safety constraints

- **The agent never runs on the production VPS** (ESC-4). It runs on an ephemeral GitHub-hosted
  runner. Its shell commands run in Codex's sandbox with no network and an empty environment, the
  key lives only in a separate proxy process, sudo is removed first, and the runner proves the
  sandbox before every build.
- **There is no per-build dollar cap.** Codex has none. The limits are the daily cap, the timeouts, one
  run per project, three failed runs, and the spend limit on the OpenAI project.
- **The repository is public.** The workflow takes only a run id as input, proves itself with
  GitHub OIDC (no stored secret), and prints counts, states and costs only, never project content.
- **The backend accepts only** a token from `platform-build-runner.yml` on `refs/heads/main`,
  dispatched by `workflow_dispatch`, on a GitHub-hosted runner.
- **Hosted pages are sandboxed** (`Content-Security-Policy: sandbox` without
  `allow-same-origin`), so model-written script cannot read a signed-in student's portal token.
- **Idempotent:** one live run per project (database unique index), one upload per run (row lock),
  one active version per kind (database unique index).
- **Rollback:** set `SBP_PLATFORM_BUILD=off`. Existing builds keep showing, because what a project
  has is read from its rows, not from the flag. To hide them as well, mark their artifacts
  `superseded`.
