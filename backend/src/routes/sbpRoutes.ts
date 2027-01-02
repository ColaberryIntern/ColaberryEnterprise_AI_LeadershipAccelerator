/**
 * sbpRoutes — the Student Build Pipeline HTTP surface.
 *
 * Four endpoints, all participant-scoped. The enrollment comes from the verified
 * JWT and never from the request body; the project is verified to belong to that
 * enrollment before anything happens, and a foreign project returns 404 rather
 * than 403 so it cannot be probed for existence.
 *
 * Flag-gated on `env.sbpPipelineEnabled` (SBP_PIPELINE_ENABLED), which defaults
 * OFF. Deploying this changes nothing until the flag is set, and unsetting it is
 * an instant rollback: the frontend falls back to the local path on a 404.
 *
 *   POST  /api/portal/sbp/intake/questions        interview questions for an idea
 *   POST  /api/portal/sbp/intake/extract          text out of an uploaded scope document
 *   POST  /api/portal/sbp/builds                  start a build from the wizard
 *   GET   /api/portal/sbp/builds/:projectId       poll status + the draft plan
 *   POST  /api/portal/sbp/builds/:projectId/publish   promote + write the repo
 *   GET   /api/portal/sbp/builds/:projectId/stories/:storyId/prompt
 */
import { Router, Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import { requireParticipant } from '../middlewares/participantAuth';
import { env } from '../config/env';
// planGate is pure (no I/O, no model client), so it is safe to import eagerly.
// The orchestrator is NOT — it pulls in the model client and the database — so
// it stays behind the dynamic imports the handlers already use, and only its
// TYPES are named here.
import { GateViolation, blockingViolations, advisoryViolations } from '../services/sbp/planGate';
import type { BuildStatus } from '../services/sbp/sbpOrchestrator';
import multer from 'multer';
import { INTAKE_IDEA_MAX, INTAKE_DOCUMENT_MAX_BYTES } from '../services/sbp/intakeLimits';

const router = Router();

/**
 * The poll response, declared rather than implied (CLAUDE.md contract layer).
 * The client mirrors this in frontend/src/services/sbpApi.ts; changing either
 * side without the other is a breaking contract change.
 */
interface BuildStateResponse {
  project_id: string;
  status: BuildStatus;
  correlation_id: string | null;
  gate: {
    ok: boolean;
    violations: GateViolation[];
    /** Why the plan cannot be published. Non-empty ⇒ the student must act. */
    blocking: GateViolation[];
    /** Quality warnings that ride along with a plan that shipped anyway. */
    advisory: GateViolation[];
  } | null;
  /** True once the plan is materialized into the portal's tasks. */
  delivered: boolean;
  /** Present when status is 'failed': why, so the student is not left on a template with no explanation. */
  error?: { error_class: string; message: string };
  plan: {
    version: number;
    sha256: string;
    status: string;
    requirements: number;
    releases: Array<{ key: string; name: string; week_start: number; week_end: number; stories: number }>;
    stories: Array<{ id: string; title: string; release: string; fulfills: string[] }>;
  } | null;
}
const eid = (req: Request) => req.participant!.sub;

function gate(res: Response): boolean {
  if (!env.sbpPipelineEnabled) {
    // 404 rather than 403: the frontend treats this as "pipeline unavailable"
    // and falls back to the local path, so a student never hits a dead end.
    res.status(404).json({ error: 'Build pipeline not enabled' });
    return false;
  }
  res.set('Cache-Control', 'no-store');
  return true;
}

function fail(res: Response, err: any, next: NextFunction) {
  if (err instanceof z.ZodError) {
    // Log it. This branch returns without calling next(), so the global error
    // middleware never sees a rejected build and NOTHING recorded which field
    // failed — the response body was the only copy, and the browser threw it
    // away. Two students were handed a ten-task template on 2026-08-14 and the
    // server kept no evidence of why.
    console.error(JSON.stringify({
      timestamp: new Date().toISOString(),
      level: 'warn',
      service: 'backend',
      event: 'sbp_request_rejected',
      outcome: 'failure',
      error_class: 'ValidationError',
      context: {
        path: res.req?.path,
        // Field paths and size limits only. Never the student's own text.
        issues: err.issues.map((i) => ({
          path: i.path.join('.'),
          code: i.code,
          ...(typeof (i as any).maximum === 'number' ? { maximum: (i as any).maximum } : {}),
          ...(typeof (i as any).minimum === 'number' ? { minimum: (i as any).minimum } : {}),
        })),
      },
    }));
    return res.status(400).json({ error: 'Invalid input', issues: err.issues });
  }
  if (typeof err?.status === 'number') return res.status(err.status).json({ error: err.message });
  if (err?.error_class === 'QueueFull') return res.status(503).json({ error: err.message });
  if (err?.error_class === 'PromptPathNotWritten') return res.status(409).json({ error: err.message });
  return next(err);
}

/**
 * Confirm the caller owns this project. Returns the project so callers do not
 * re-fetch it. 404 for both "not yours" and "does not exist" — deliberately
 * indistinguishable.
 */
async function requireOwnedProject(req: Request, projectId: string): Promise<any> {
  const Project = (await import('../models/Project')).default;
  const project = await Project.findByPk(projectId);
  if (!project || String((project as any).enrollment_id) !== String(eid(req))) {
    const err: any = new Error('Project not found');
    err.status = 404;
    throw err;
  }
  return project;
}

/**
 * The student's workspace repo for this project, or null when there is not one
 * the platform can write to yet.
 *
 * Shared with the orchestrator's auto-publish so the two publish paths cannot
 * disagree about whether a project has a repo — see services/sbp/workspaceRepo,
 * which is also where "writable" is decided. Both mid-connect states resolve to
 * null there, so publish takes the already-built `awaiting_repo` path instead of
 * failing at the GitHub boundary on a missing ref.
 */
async function repoFor(projectId: string): Promise<{ owner: string; repo: string; url: string } | null> {
  const { repoForProject } = await import('../services/sbp/workspaceRepo');
  return repoForProject(projectId);
}

// ── interview ───────────────────────────────────────────────────────────────
// Generates the "sharpen it" questions from the student's own idea. Deliberately
// NOT tied to a project row: it runs while they are still typing, before a build
// exists, so it takes the idea directly and creates nothing. Never fails to the
// student — the service degrades to a generic set and reports `generated:false`.
const questionsSchema = z.object({
  idea: z.string().min(20, 'Tell us a bit more about what you want to build').max(INTAKE_IDEA_MAX),
  size: z.enum(['workflow', 'project', 'autonomous']).optional(),
  name: z.string().max(200).optional(),
});

router.post('/api/portal/sbp/intake/questions', requireParticipant, async (req: Request, res: Response, next: NextFunction) => {
  try {
    if (!gate(res)) return;
    const body = questionsSchema.parse(req.body ?? {});
    const { generateIntakeQuestions } = await import('../services/sbp/intakeQuestionsService');
    const result = await generateIntakeQuestions({
      idea: body.idea,
      size: body.size ?? 'project',
      name: body.name,
    });
    res.json(result);
  } catch (e) { fail(res, e, next); }
});

// ── start ───────────────────────────────────────────────────────────────────
/**
 * The most a student may write in one interview reply.
 *
 * Named once because four fields have to agree on it: the reply itself, and the
 * three legacy scope fields the browser fills BY COPYING a reply. They did not
 * agree, and the mismatch was invisible from either side on its own. The wizard
 * now enforces the same number in the textarea, so the boundary is something a
 * student meets while typing rather than after pressing Confirm.
 */
export const ANSWER_MAX = 4_000;

/**
 * Exported so the contract is testable. A cap that only exists inside a closure
 * cannot be asserted against the payload the wizard actually builds, and that is
 * precisely how the `users` ceiling below drifted below its own source field.
 */
export const startSchema = z.object({
  project_id: z.string().uuid(),
  // Generous: the wizard explicitly asks students to pour everything out, and
  // the pilot's failure was throwing that away. INTAKE_IDEA_MAX is the cap.
  idea: z.string().min(20, 'Tell us a bit more about what you want to build').max(INTAKE_IDEA_MAX),
  name: z.string().max(200).optional(),
  size: z.enum(['workflow', 'project', 'autonomous']).optional(),
  // These three are NOT independently typed by the student. The browser copies
  // one whole interview answer into each (frontend deriveLegacyScope), so their
  // ceiling must be the answer ceiling. At 2,000 against a 4,000 answer they
  // were the binding constraint on the entire wizard: a student who wrote more
  // than 2,000 characters in a single reply was rejected on a field they had
  // never seen, and told the requirements service was unreachable.
  users: z.string().max(ANSWER_MAX).optional(),
  data_sources: z.string().max(ANSWER_MAX).optional(),
  done_definition: z.string().max(ANSWER_MAX).optional(),
  target_weeks: z.number().int().min(1).max(52).optional(),
  document: z.string().max(400_000).optional(),
  // The adaptive interview's answers: [{id, question, answer}]. The three
  // legacy fields above are kept so an older client (or a cached bundle mid
  // deploy) still starts a build rather than 400-ing.
  answers: z.array(z.object({
    id: z.string().max(80),
    question: z.string().max(500),
    answer: z.string().max(ANSWER_MAX),
    // The angle the question came from, so the answer files against a truth
    // dimension by lookup rather than by guessing from the wording. Optional:
    // a bundle cached before angles existed still starts a build, and its
    // answers are reported unmapped rather than misfiled.
    angle: z.string().max(80).optional(),
  })).max(20).optional(),
  // What the description already answered, as the intake service reported it.
  covered: z.array(z.object({
    angle: z.string().max(80),
    evidence: z.string().max(600),
  })).max(20).optional(),
});

router.post('/api/portal/sbp/builds', requireParticipant, async (req: Request, res: Response, next: NextFunction) => {
  try {
    if (!gate(res)) return;
    const body = startSchema.parse(req.body ?? {});
    await requireOwnedProject(req, body.project_id);

    const { startBuild } = await import('../services/sbp/sbpOrchestrator');
    const result = await startBuild({
      projectId: body.project_id,
      enrollmentId: eid(req),
      idea: body.idea,
      name: body.name,
      size: body.size,
      users: body.users,
      dataSources: body.data_sources,
      doneDefinition: body.done_definition,
      targetWeeks: body.target_weeks,
      document: body.document,
      answers: body.answers,
      covered: body.covered,
    });
    res.status(202).json(result);   // 202: accepted, generation continues
  } catch (e) { fail(res, e, next); }
});

// ── poll ────────────────────────────────────────────────────────────────────
router.get('/api/portal/sbp/builds/:projectId', requireParticipant, async (req: Request, res: Response, next: NextFunction) => {
  try {
    if (!gate(res)) return;
    const projectId = z.string().uuid().parse(req.params.projectId);
    await requireOwnedProject(req, projectId);

    const { getBuildState, DELIVERED_STATUSES } = await import('../services/sbp/sbpOrchestrator');
    const state = await getBuildState(projectId);
    if (!state) return res.status(404).json({ error: 'No build for this project' });

    // The plan can be large; the poller wants status and a summary, not 200KB
    // on every tick. The full plan comes from the documents once published.
    const plan = state.plan;
    const violations = state.gate?.violations ?? [];
    const body: BuildStateResponse = {
      project_id: state.projectId,
      status: state.status,
      correlation_id: state.correlationId,
      // Split at the boundary rather than in the browser. The client used to
      // take the first three of `violations` and present them as the reason a
      // build was refused — but that array is mostly ADVISORY warnings, so a
      // student blocked on an uncovered must-have was told about a stylistically
      // redundant story instead. Only `blocking` is a reason; `advisory` rides
      // along with a plan that shipped.
      gate: state.gate ? {
        ok: state.gate.ok,
        violations,
        blocking: blockingViolations(violations),
        advisory: advisoryViolations(violations),
      } : null,
      // Whether the plan actually reached the portal. `drafted` looks like
      // success on the wire and is not: it means generated-but-not-promoted.
      delivered: DELIVERED_STATUSES.has(state.status),
      ...(state.error ? { error: state.error } : {}),
      plan: plan ? {
        version: plan.version,
        sha256: plan.plan_sha256,
        status: plan.status,
        requirements: plan.plan.requirements.length,
        releases: plan.plan.releases.map((r) => ({
          key: r.key, name: r.name, week_start: r.week_start, week_end: r.week_end,
          stories: plan.plan.stories.filter((s) => s.release === r.key).length,
        })),
        stories: plan.plan.stories.map((s) => ({
          id: s.id, title: s.title, release: s.release, fulfills: s.fulfills,
        })),
      } : null,
    };
    res.json(body);
  } catch (e) { fail(res, e, next); }
});

// ── publish ─────────────────────────────────────────────────────────────────
const publishSchema = z.object({
  // The hash the reviewer was shown. Optional, but supplying it is what makes
  // "the plan I approved is the plan that shipped" enforceable.
  // REQUIRED since 2026-10-11. It was `.optional()`, so a client could publish with no revision
  // check at all by omitting one field — defeating the parameter's whole purpose. See
  // `planStore.publishPlan` for the incident it exists for and why the blast radius was safe.
  expected_sha256: z.string().length(64),
});

router.post('/api/portal/sbp/builds/:projectId/publish', requireParticipant, async (req: Request, res: Response, next: NextFunction) => {
  try {
    if (!gate(res)) return;
    const projectId = z.string().uuid().parse(req.params.projectId);
    const body = publishSchema.parse(req.body ?? {});
    await requireOwnedProject(req, projectId);

    const { publishBuild } = await import('../services/sbp/sbpOrchestrator');
    const result = await publishBuild(projectId, {
      enrollmentId: eid(req),
      expectedSha: body.expected_sha256,
      repo: await repoFor(projectId),
    });
    res.json(result);
  } catch (e) { fail(res, e, next); }
});

// ── retry a failed generation from the stored intake ───────────────────────────
router.post('/api/portal/sbp/builds/:projectId/retry', requireParticipant, async (req: Request, res: Response, next: NextFunction) => {
  try {
    if (!gate(res)) return;
    const projectId = z.string().uuid().parse(req.params.projectId);
    await requireOwnedProject(req, projectId);
    const { retryBuild } = await import('../services/sbp/sbpOrchestrator');
    res.status(202).json(await retryBuild(projectId, eid(req)));
  } catch (e) { fail(res, e, next); }
});

// ── add a story to a published build ────────────────────────────────────────────
//
// Add only. Editing or deleting an existing story changes the verification
// contract and is deliberately not offered here; see addStoryService.
//
// 201 with the publish result plus the new ids. 404/409/422 carry an
// `error_class` naming the rule that refused, so the form can say which line
// to fix rather than "invalid". Validation failures are 400 via `fail`.
router.post('/api/portal/sbp/builds/:projectId/stories', requireParticipant, async (req: Request, res: Response, next: NextFunction) => {
  try {
    if (!gate(res)) return;
    const projectId = z.string().uuid().parse(req.params.projectId);
    await requireOwnedProject(req, projectId);
    const { addStorySchema, addStoryToPublishedBuild, AddStoryError } = await import('../services/sbp/addStoryService');
    const body = addStorySchema.parse(req.body ?? {});
    try {
      const result = await addStoryToPublishedBuild(projectId, body, {
        enrollmentId: eid(req),
        repo: await repoFor(projectId),
      });
      res.status(201).json(result);
    } catch (e) {
      if (e instanceof AddStoryError) {
        return res.status(e.status).json({ error: e.message, error_class: e.error_class, details: e.details });
      }
      throw e;
    }
  } catch (e) { fail(res, e, next); }
});

// ── the prompt ──────────────────────────────────────────────────────────────
router.get('/api/portal/sbp/builds/:projectId/stories/:storyId/prompt', requireParticipant, async (req: Request, res: Response, next: NextFunction) => {
  try {
    if (!gate(res)) return;
    const projectId = z.string().uuid().parse(req.params.projectId);
    // ── WHY THIS IS NOT `^STORY-\d+$` ANY MORE (AF3.9) ──────────────────────
    //
    // That pattern rejected EVERY story id on all ten agent-domain boards before the handler ran:
    // `platform.STORY-000`, every `<domain>.CAP.<key>`, every `<domain>.RESEARCH-n-SLUG`. So the
    // per-story prompt endpoint worked for no story on any of them, and a builder asking for the
    // prompt to their own Command Center got a 400 telling them their id was malformed.
    //
    // Widened to the characters a story id is actually built from rather than to one scheme, so the
    // next namespacing convention does not need a fourth regex. Still a validator and not a
    // free-for-all: it must start alphanumeric, it is length-bounded, consecutive dots are refused,
    // and `/`, `\` and whitespace are all outside the class. The value is used for a string
    // comparison against plan story ids and in a JSON error body — never as a path — so this is the
    // right amount of strictness for the surface.
    const storyId = z.string()
      .regex(/^[A-Za-z0-9][A-Za-z0-9._:-]{0,99}$/, 'storyId must look like STORY-001 or platform.STORY-000')
      .refine((s) => !s.includes('..'), 'storyId must not contain consecutive dots')
      .parse(req.params.storyId);
    await requireOwnedProject(req, projectId);

    const { getPlan } = await import('../services/sbp/planStore');
    const stored = await getPlan(projectId);
    if (!stored) return res.status(404).json({ error: 'No plan for this project' });

    const story = stored.plan.stories.find((s) => s.id.toUpperCase() === storyId.toUpperCase());

    // The manifest is the list of paths actually committed. Passing it is what
    // lets prompt assembly REFUSE to cite a file that was never written — the
    // defect this whole pipeline exists to close. No repo ⇒ no manifest ⇒ the
    // prompt inlines its context and names no paths.
    const repo = await repoFor(projectId);
    const manifest = repo ? await readManifestPaths(repo) : [];

    // ── STORY-000 IS NOT IN `plan.stories`, AND THAT IS ON PURPOSE ───────────
    //
    // The Command Center fulfils no requirement of the student's system, so it
    // is kept out of the plan — otherwise it distorts the traceability gate and
    // the release sizing. The cost is that EVERY path which iterates or looks
    // up `plan.stories` silently omits it, and this route was one of them:
    // the validator regex `^STORY-\d+$` happily accepts `STORY-000`, the lookup
    // below then finds nothing, and the caller got
    // `404 {"error":"Story STORY-000 is not in this plan"}` for the one story
    // every student builds first.
    //
    // Not student-visible today only because the workspace UI copies
    // `task.build` off the project tree rather than calling this — which makes
    // it a trap for the next caller, not a fixed bug. The same omission has
    // already cost this workstream a verification miss, a missing
    // `docs/stories/STORY-000.md`, and a missing `progress.json` entry.
    //
    // Resolved the way the other paths resolve it (`buildVerificationService`,
    // `renderDocs`): if the plan does not carry it, supply it. The prompt comes
    // from `commandCenterPrompt` rather than `buildStoryPrompt`, because that
    // is the same function `materializeTasks` stored on `student_tasks.build` —
    // a second assembly path for STORY-000 would be a second thing to drift.
    const { COMMAND_CENTER_STORY_ID, commandCenterPrompt } =
      await import('../services/sbp/commandCenterStory');
    const { setupStoriesRetiredFor } = await import('../services/sbp/setupStories');
    const setupRetired = await setupStoriesRetiredFor(projectId);
    if (!story && !setupRetired && storyId.toUpperCase() === COMMAND_CENTER_STORY_ID) {
      const { scheduleForEnrollment } = await import('../services/sbp/scheduleForEnrollment');
      // Null is a normal answer here (cohort with no start date) and the prompt
      // renders without dates rather than throwing, so a schedule lookup that
      // comes back empty must not cost the student their prompt.
      // An Enterprise client is not in a class: their dates are the board's, or none (clientBuildGate.ts).
      const { datesComeFromBoard } = await import('../services/sbp/clientBuildGate');
      const { scheduleFromBoard } = await import('../services/sbp/scheduleFromBoard');
      const schedule = await datesComeFromBoard(projectId)
        ? await scheduleFromBoard(projectId)
        : await scheduleForEnrollment(eid(req), stored.plan, null, stored.published_at);
      return res.json({
        story_id: COMMAND_CENTER_STORY_ID,
        prompt: commandCenterPrompt(stored.plan, schedule, { projectId }),
        has_repo: Boolean(repo),
        paths_verified: manifest.length > 0,
      });
    }

    // ── THE SAME OMISSION, FOR THE TEN DOMAIN BOARDS (AF3.9) ────────────────
    //
    // Widening the validator above only moved the failure: `platform.STORY-000` reached the
    // handler and 404'd as "not in this plan", which is true and no more use to the builder than
    // the 400 was. A domain project's Command Center is not in its plan for exactly the reason the
    // SBP's is not in its own — the Command Center is the window onto the system, not part of it —
    // so it is supplied the same way, from the same generator `materializeTasks` stored on the
    // task row. `domainKeyForProject` reads `agent_domain_projects`, and the project was already
    // ownership-checked above, so a builder can only ever reach their own domain's prompt.
    if (!story) {
      // A DOT IS THE CHEAP PRE-FILTER, and it is deliberately not the rule itself.
      //
      // Every domain story id is namespaced `<domain>.something`; no SBP id contains a dot. So an
      // ordinary `STORY-404` miss short-circuits here and never loads the agent-domain subsystem
      // (which pulls the ten capability files and the 443-capability contract check) or touches the
      // database. `isDomainCommandCenterStoryId` below is still the one place the actual rule
      // lives — this only decides whether it is worth asking.
      if (storyId.includes('.')) {
        const { domainCommandCenterStoryId, isDomainCommandCenterStoryId, commandCenterPromptForDomain } =
          await import('../services/agentDomain/agentDomainCommandCenterStory');
        // Uppercased because the bare-STORY-000 branch above compares case-insensitively, and a
        // builder who types their own id in lower case should not get a different answer here.
        if (isDomainCommandCenterStoryId(storyId.toUpperCase())) {
          const { domainKeyForProject } =
            await import('../services/agentDomain/agentDomainCommandCenterForSync');
          const domainKey = await domainKeyForProject(projectId);
          if (domainKey && domainCommandCenterStoryId(domainKey).toUpperCase() === storyId.toUpperCase()) {
            const { AGENT_DOMAINS } = await import('../services/agentDomain/agentDomainRegistry');
            const { loadDomainMatrix } = await import('../services/agentDomain/capabilityRecord');
            const domain = AGENT_DOMAINS.find((d) => d.domain_key === domainKey);
            if (domain) {
              return res.json({
                story_id: domainCommandCenterStoryId(domainKey),
                prompt: commandCenterPromptForDomain(domain, loadDomainMatrix(domainKey)),
                has_repo: Boolean(repo),
                paths_verified: manifest.length > 0,
              });
            }
          }
        }
      }
      return res.status(404).json({ error: `Story ${storyId} is not in this plan` });
    }

    const { buildStoryPrompt } = await import('../services/sbp/buildStoryPrompt');
    const prompt = buildStoryPrompt(stored.plan, story, {
      repoUrl: repo?.url ?? null,
      manifestPaths: manifest,
      notes: typeof req.query.notes === 'string' ? req.query.notes : undefined,
      projectId,
      setupRetired,
    });
    res.json({ story_id: story.id, prompt, has_repo: Boolean(repo), paths_verified: manifest.length > 0 });
  } catch (e) { fail(res, e, next); }
});

/** Read `.colaberry/manifest.json` from the repo. Absent ⇒ no verified paths. */
async function readManifestPaths(repo: { owner: string; repo: string }): Promise<string[]> {
  const token = process.env.GITHUB_TOKEN;
  if (!token) return [];
  const base = process.env.GITHUB_API_URL || 'https://api.github.com';
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15_000);
  try {
    const res = await fetch(`${base}/repos/${repo.owner}/${repo.repo}/contents/.colaberry/manifest.json`, {
      headers: { Accept: 'application/vnd.github.raw', Authorization: `Bearer ${token}`, 'X-GitHub-Api-Version': '2022-11-28' },
      signal: controller.signal,
    });
    if (!res.ok) return [];
    const parsed = JSON.parse(await res.text()) as { files?: Array<{ path: string }> };
    return (parsed.files ?? []).map((f) => f.path);
  } catch {
    // A manifest we cannot read is treated as absent: the prompt then inlines
    // its context rather than citing paths we have not confirmed. Degrading to
    // "no paths" is always safe; degrading to "assume they exist" is the bug.
    return [];
  } finally {
    clearTimeout(timer);
  }
}

/* ── the confirmation gate ──────────────────────────────────────────────────
 *
 * Before a plan is generated, the student sees what was understood and can fix
 * it. Both routes are scoped exactly like every other build route: a
 * participant token, and `requireOwnedProject` on the project id. Reading
 * another student's understanding is reading their business.
 */

// What we think we heard, grouped so a person can tell a fact from an inference.
router.get('/api/portal/sbp/intake/:projectId/review', requireParticipant, async (req: Request, res: Response, next: NextFunction) => {
  try {
    if (!gate(res)) return;
    const projectId = z.string().uuid().parse(req.params.projectId);
    await requireOwnedProject(req, projectId);

    const { loadIntakeTruthAtRevision } = await import('../services/sbp/intakeTruthStore');
    const { buildIntakeReview } = await import('../services/sbp/intakeReview');
    const { remainingAngles } = await import('../services/sbp/projectDiscoveryCall');
    const { UNANSWERED_COST } = await import('../services/sbp/story000Truth');
    const stored = await loadIntakeTruthAtRevision(projectId);

    // null means the intake never ran; [] means it ran and found nothing
    // quotable. A caller that conflates them cannot tell a student who skipped
    // every question from one who never started, so the wire keeps them apart.
    if (stored === null) return res.status(404).json({ error: 'No intake for this project' });

    // The same two halves the preview showed before Confirm and Story 000
    // renders after it: what was heard, and what is still unanswered, in the
    // same words. The revision lets a caller tell whether a later correction
    // has moved the truth on from what a plan was built against.
    res.json({
      project_id: projectId,
      revision: stored.revision,
      ...buildIntakeReview(stored.items),
      unanswered: remainingAngles(stored.items)
        .map((angle) => UNANSWERED_COST[angle])
        .filter((s): s is string => Boolean(s)),
    });
  } catch (e) { fail(res, e, next); }
});

const correctionSchema = z.object({
  index: z.number().int().min(0).max(500),
  // `null` confirms the existing wording unchanged, which is a real action and
  // is recorded as one. Absent means the same thing.
  value: z.string().max(2000).nullable().optional(),
});

router.post('/api/portal/sbp/intake/:projectId/corrections', requireParticipant, async (req: Request, res: Response, next: NextFunction) => {
  try {
    if (!gate(res)) return;
    const projectId = z.string().uuid().parse(req.params.projectId);
    await requireOwnedProject(req, projectId);
    const body = correctionSchema.parse(req.body ?? {});

    const { loadIntakeTruth, saveCorrectedTruth } = await import('../services/sbp/intakeTruthStore');
    const { applyCorrection, buildIntakeReview } = await import('../services/sbp/intakeReview');

    const items = await loadIntakeTruth(projectId);
    if (items === null) return res.status(404).json({ error: 'No intake for this project' });

    const applied = applyCorrection(items, body);
    if (!applied.ok) {
      // 422, not 400: the request was well-formed and the content was refused.
      // `empty_value` is a deletion wearing an edit's clothes and needs its own
      // action, not a silent guess about which was meant.
      return res.status(422).json({ error: applied.reason });
    }

    await saveCorrectedTruth(projectId, applied.items);
    res.json({ project_id: projectId, ...buildIntakeReview(applied.items) });
  } catch (e) { fail(res, e, next); }
});

/*
 * The case-study hypothesis: what a story COULD say, before anything has
 * happened. A projection recomputed from the truth revision on every read,
 * never stored, so it cannot drift from the truth and there is nothing to
 * publish. Same scoping as every other build route.
 */
router.get('/api/portal/sbp/intake/:projectId/case-study-hypothesis', requireParticipant, async (req: Request, res: Response, next: NextFunction) => {
  try {
    if (!gate(res)) return;
    const projectId = z.string().uuid().parse(req.params.projectId);
    await requireOwnedProject(req, projectId);

    const { loadIntakeTruthAtRevision } = await import('../services/sbp/intakeTruthStore');
    const { buildCaseStudyHypothesis, hypothesisCoverage } = await import('../services/sbp/caseStudyHypothesis');
    const { getPublishedPlan } = await import('../services/sbp/planStore');

    const truth = await loadIntakeTruthAtRevision(projectId);
    if (!truth) return res.status(404).json({ error: 'No intake for this project' });

    // The published plan supplies planned capability; a draft would be a
    // capability nobody has accepted yet, and the hypothesis says only what
    // the project has committed to.
    const published = await getPublishedPlan(projectId);
    const hypothesis = buildCaseStudyHypothesis({
      items: truth.items,
      truthRevision: truth.revision,
      plan: published?.plan ?? null,
    });

    res.json({ project_id: projectId, hypothesis, coverage: hypothesisCoverage(hypothesis) });
  } catch (e) { fail(res, e, next); }
});

/*
 * The case-study foundation: hypothesis, build evidence, demonstration
 * evidence and outcome evidence, kept apart, with the project's computed
 * maturity. Read-only, a projection recomputed on every call; nothing here
 * can publish anything and the response says so (`publishable: false`).
 * Same scoping as every other build route.
 */
router.get('/api/portal/sbp/intake/:projectId/case-study-foundation', requireParticipant, async (req: Request, res: Response, next: NextFunction) => {
  try {
    if (!gate(res)) return;
    const projectId = z.string().uuid().parse(req.params.projectId);
    await requireOwnedProject(req, projectId);

    const { loadCaseStudyFoundation } = await import('../services/sbp/caseStudyFoundationLoader');
    const foundation = await loadCaseStudyFoundation(projectId);
    if (!foundation) return res.status(404).json({ error: 'No intake for this project' });

    res.json({ project_id: projectId, ...foundation });
  } catch (e) { fail(res, e, next); }
});

/*
 * The confirmation gate BEFORE the build exists. The wizard's review step runs
 * ahead of startBuild, so there is no truth row yet; this computes the review
 * from the same pure functions that will write it. No database, no project
 * needed, no persistence - which is why it is scoped to a participant token
 * only and not to an owned project.
 */
const previewSchema = z.object({
  idea: z.string().min(1).max(INTAKE_IDEA_MAX),
  answers: z.array(z.object({
    id: z.string().max(80),
    question: z.string().max(500),
    answer: z.string().max(ANSWER_MAX),
    angle: z.string().max(80).optional(),
  })).max(20).optional(),
  covered: z.array(z.object({
    angle: z.string().max(80),
    evidence: z.string().max(600),
  })).max(20).optional(),
});

router.post('/api/portal/sbp/intake/preview', requireParticipant, async (req: Request, res: Response, next: NextFunction) => {
  try {
    if (!gate(res)) return;
    const body = previewSchema.parse(req.body ?? {});
    const { previewIntake } = await import('../services/sbp/intakePreview');
    const { callAvailability } = await import('../services/sbp/projectDiscoveryCallRequest');
    // The call offer rides on the preview so the wizard learns in one round
    // trip whether to show the option and which consent words to show. It is
    // configuration, not truth, and the preview itself stays pure.
    res.json({ ...previewIntake(body), callOffer: callAvailability() });
  } catch (e) { fail(res, e, next); }
});

// ── scope document upload (L12.2) ─────────────────────────────────────────────
// A student who has already scoped their project uploads the document at step 1
// instead of retyping it. This only READS it: the text goes back to the wizard,
// which folds it into the idea, so the questions, the preview and the build get
// it through the same `idea` field as typed text. Nothing is stored here.
//
// In memory, one file, 25 MB: a scope document is read once and dropped. The
// container nginx raises its 1 MB default for exactly this path (nginx.conf).
const intakeDocumentUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: INTAKE_DOCUMENT_MAX_BYTES, files: 1 },
});

router.post('/api/portal/sbp/intake/extract', requireParticipant, (req: Request, res: Response, next: NextFunction) => {
  if (!gate(res)) return;
  intakeDocumentUpload.single('file')(req, res, async (err: unknown) => {
    try {
      if (err instanceof multer.MulterError) {
        return err.code === 'LIMIT_FILE_SIZE'
          ? res.status(413).json({ error: 'That file is over 25 MB. Upload a smaller copy, or paste the text in.' })
          : res.status(400).json({ error: 'Upload one file at a time.' });
      }
      if (err) return next(err);
      const file = (req as Request & { file?: Express.Multer.File }).file;
      if (!file) return res.status(400).json({ error: 'No file was attached.' });
      const { readIntakeDocument } = await import('../services/sbp/intakeDocument');
      const out = await readIntakeDocument(file.buffer, file.originalname, file.mimetype);
      if (!out.ok) {
        console.warn(JSON.stringify({
          timestamp: new Date().toISOString(), level: 'warn', service: 'backend', event: 'sbp_intake_document_refused',
          outcome: 'failure', error_class: out.reason,
          // Size and type only. Never the file name or its text: both are the student's.
          context: { bytes: file.size, mime: String(file.mimetype || '').slice(0, 100) },
        }));
        return res.status(422).json({ error: out.message, reason: out.reason });
      }
      res.json(out);
    } catch (e) { fail(res, e, next); }
  });
});

/*
 * "Have an AI call me about what is still unanswered."
 *
 * Fail-closed end to end: the decision refuses without a configured agent,
 * and no agent is configured in any environment until an operator sets one.
 * Consent is recorded scoped to the project (never to the marketing ledger),
 * before anything is dialled. The response says what happened in the
 * decision's own words so the client never has to guess whether a call is
 * coming. Same ownership scoping as every other build route.
 */
const callSchema = z.object({
  phone: z.string().min(7).max(32),
  consent: z.literal(true),
  consent_version: z.string().max(20),
  name: z.string().max(120).optional(),
});

router.post('/api/portal/sbp/intake/:projectId/call', requireParticipant, async (req: Request, res: Response, next: NextFunction) => {
  try {
    if (!gate(res)) return;
    const projectId = z.string().uuid().parse(req.params.projectId);
    await requireOwnedProject(req, projectId);
    const body = callSchema.parse(req.body ?? {});

    // Guarded: `req.get` has thrown on a malformed header before, and the
    // student's request must be answered whatever the header looked like.
    let userAgent: string | null = null;
    let ip: string | null = null;
    try { userAgent = req.get('user-agent') ?? null; ip = req.ip ?? null; } catch { /* unavailable is fine */ }

    const { requestProjectDiscoveryCall } = await import('../services/sbp/projectDiscoveryCallRequest');
    const outcome = await requestProjectDiscoveryCall({
      projectId,
      enrollmentId: eid(req),
      phone: body.phone,
      consent: body.consent,
      consentVersion: body.consent_version,
      name: body.name ?? null,
      ip,
      userAgent,
    });

    if (!outcome.placed && outcome.reason === 'consent_text_stale') {
      // 422: well-formed, refused. The client rendered older consent words
      // than the server would record, so nothing was recorded.
      return res.status(422).json({ error: 'consent_text_stale', ...outcome });
    }
    res.json({ project_id: projectId, ...outcome });
  } catch (e) { fail(res, e, next); }
});

export default router;
