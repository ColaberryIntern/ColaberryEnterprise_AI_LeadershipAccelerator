import * as fs from 'fs';
import * as path from 'path';

/**
 * AF4.2 acceptance criterion 4: **"No build is triggered automatically by an approval."**
 *
 * ## Why this is a separate file from the door-3 assertion, which is the mistake it fixes
 *
 * The first version of this plan pointed its only structural test at the pure gate and claimed it
 * proved this criterion. It did not, and an independent audit caught it. Two different propositions
 * were being confused:
 *
 *   - **Door 3** is "nothing auto-approves": no timer or threshold path leads TO `approved`. That
 *     lives in `agentChangeRequest.test.ts`, which reads the pure gate.
 *   - **Criterion 4** is the converse, "approval triggers nothing": nothing is started FROM
 *     `approved`.
 *
 * Asserting the converse against the pure gate was vacuous, because that module is declared to
 * have no I/O at all. A trigger would live where the writes live — the service and the controller —
 * so that is what this file reads, by name.
 *
 * ## Why it is scoped to the approve path and the importer set, not to vocabulary
 *
 * An earlier draft banned eleven trigger-shaped WORDS from two whole files. That is safe against a
 * false pass and dangerous in the other direction: `queue` is this feature's own noun — the thing
 * Ali triages is a queue — and `publish` collides with a `published_at`-style column. The
 * predictable outcome was a false failure on correct code, then a repair that weakened the regex,
 * which turns this gate back into the decoration it exists to prevent.
 *
 * So the matcher requires CALL SHAPE: a trigger verb followed by `(`. That makes the allowlist
 * structural rather than a hand-maintained list of exceptions — a column named `published_at` can
 * never match, because it is not a call.
 *
 * The third assertion is the one that makes this evidence about the system rather than about two
 * files: a later `agentChangeRequestBuildBridge.ts` that subscribed to approvals would leave both
 * of the first two assertions passing.
 */

const SERVICE = path.join(__dirname, '..', 'agentChangeRequestService.ts');
const CONTROLLER = path.join(__dirname, '..', '..', '..', 'controllers', 'agentChangeRequestController.ts');
const ROUTER = path.join(__dirname, '..', '..', '..', 'routes', 'admin', 'agentChangeRequestRoutes.ts');
const BACKEND_SRC = path.join(__dirname, '..', '..', '..');

/** Comments and string literals removed: this is about what the code DOES, not what it says. */
function codeOf(file: string): string {
  return fs.readFileSync(file, 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/\/\/.*$/gm, ' ')
    .replace(/'(?:[^'\\]|\\.)*'/g, "''")
    .replace(/`(?:[^`\\]|\\.)*`/g, '``');
}

/**
 * A trigger verb in CALL position. The trailing `\(` is the whole trick: it is why a `queue` noun,
 * a `published_at` column or a comment about the approval queue cannot fail this test, with no
 * exception list to maintain.
 */
const TRIGGER_CALL =
  /\b(?:trigger|schedule|enqueue|dispatch|publish|emit|sweep|kickOff|startBuild|runBuild|queueBuild|notifyBuild)[A-Za-z]*\s*\(/i;

/** Module paths that would bring a trigger into reach. */
const TRIGGER_MODULE = /(queue|job|worker|scheduler|cron|bull|agenda|kue|pubsub|broker)/i;

describe('the matcher can actually fail — positive controls first', () => {
  it('detects a build being enqueued', () => {
    // A regex that matches nothing passes a structural test exactly as well as clean code does.
    // Everything below is worthless without this.
    expect(TRIGGER_CALL.test('await enqueueBuild({ id });')).toBe(true);
    expect(TRIGGER_CALL.test('scheduleBuild(row.id)')).toBe(true);
    expect(TRIGGER_CALL.test('await triggerAgentRun(row);')).toBe(true);
    expect(TRIGGER_CALL.test('bus.emit("approved", row)')).toBe(true);
    expect(TRIGGER_CALL.test('dispatch({ type: "BUILD" })')).toBe(true);
  });

  it('does NOT fire on this feature’s own vocabulary', () => {
    // The false-failure direction, which is the one that would have cost attempts and then a
    // weakened regex.
    expect(TRIGGER_CALL.test('const queue = await listAllChangeRequests(sequelize);')).toBe(false);
    expect(TRIGGER_CALL.test('row.published_at')).toBe(false);
    expect(TRIGGER_CALL.test('/** the queue Ali triages */')).toBe(false);
    expect(TRIGGER_CALL.test('interface ChangeRequestQueue { rows: Row[] }')).toBe(false);
  });

  it('detects a trigger module being imported', () => {
    expect(TRIGGER_MODULE.test('../workLedger/approvalRequestTimeoutJob')).toBe(true);
    expect(TRIGGER_MODULE.test('../schedulerService')).toBe(true);
    expect(TRIGGER_MODULE.test('./agentChangeRequest')).toBe(false);
  });
});

describe('the files exist under the names this test reads', () => {
  it('fails loudly if the service or controller is renamed out from under it', () => {
    // Without this, moving the trigger into a renamed file would make the assertions below pass by
    // reading nothing at all.
    for (const f of [SERVICE, CONTROLLER, ROUTER]) {
      expect(fs.existsSync(f)).toBe(true);
    }
  });
});

describe('CRITERION 4 — approving triggers nothing', () => {
  it('the decide path contains no trigger call', () => {
    const code = codeOf(SERVICE);
    const start = code.indexOf('function decideChangeRequest');
    expect(start).toBeGreaterThan(-1);
    // To the next top-level export, which is the end of the function.
    const rest = code.slice(start);
    const end = rest.indexOf('\nexport ');
    const body = end > -1 ? rest.slice(0, end) : rest;
    expect(body).not.toMatch(TRIGGER_CALL);
  });

  it('the service and controller contain no trigger call anywhere', () => {
    for (const f of [SERVICE, CONTROLLER]) {
      expect(codeOf(f)).not.toMatch(TRIGGER_CALL);
    }
  });

  it('neither imports a job, queue, scheduler or worker module', () => {
    // A trigger has to come from somewhere, and imports are the doorway.
    for (const f of [SERVICE, CONTROLLER, ROUTER]) {
      const imports = [...codeOf(f).matchAll(/from\s+''|require\(\s*''/g)];
      // String literals are blanked by codeOf, so read the raw source for paths only.
      const raw = fs.readFileSync(f, 'utf8')
        .replace(/\/\*[\s\S]*?\*\//g, ' ')
        .replace(/\/\/.*$/gm, ' ');
      const paths = [...raw.matchAll(/from\s+'([^']+)'/g)].map((m) => m[1]);
      expect(imports.length).toBeGreaterThanOrEqual(0);
      const offenders = paths.filter((p) => TRIGGER_MODULE.test(p));
      expect(offenders).toEqual([]);
    }
  });
});

describe('nothing outside the change-request module reaches into the service', () => {
  /**
   * This is the assertion that makes criterion 4 a property of the SYSTEM rather than of two
   * files. "These two modules trigger nothing" is not enough on its own: a new
   * `agentChangeRequestBuildBridge.ts` importing the service and acting on approvals would leave
   * every assertion above green.
   */
  const ALLOWED = [
    path.join('services', 'agentDomain', 'agentChangeRequestService.ts'),
    path.join('controllers', 'agentChangeRequestController.ts'),
    // THE THIRD IMPORTER, 2026-11-14, and it is the exact case the note above says to think
    // about rather than wave through.
    //
    // `scripts/fileMayaToolGrantRequests.ts` is the first real use of this spine: it files one
    // tool request per Maya tool that is ready for one, which is why zero rows existed in
    // `agent_domain_tool_grants` across all 31 agents. It is allowed here because it is on the
    // FILING side only.
    //
    // The rule this pin protects is "nothing is built as a result of an approval", and the
    // script cannot violate it: it imports `fileChangeRequest` and nothing else from this
    // module, reads no approval and acts on none.
    //
    // That claim is not left to this comment. `scripts/__tests__/fileMayaToolGrantRequests
    // .test.ts` reads the script's own source with comments stripped and asserts it imports
    // nothing named `decideChangeRequest`, `acceptToolGrant`, `recordToolGrant`,
    // `AgentDomainToolGrant` or `approve`, and that exactly one of its imports can write. So the
    // hypothetical `agentChangeRequestBuildBridge.ts` the note warns about would still fail -
    // there, and here, for two independent reasons.
    path.join('scripts', 'fileMayaToolGrantRequests.ts'),
    // THE FOURTH IMPORTER, 2026-11-15, and like the third it is allowed for a reason that can be
    // checked rather than trusted.
    //
    // `routes/admin/mayaGoLiveRoutes.ts` imports `listAllChangeRequests` and nothing else, to
    // show Maya's own open tool requests on her go-live console. It is on the READING side: it
    // lists `submitted` rows and renders them, and the console has no decision control at all -
    // deciding a tool request is `/admin/tool-requests`, behind its own approver gate.
    //
    // The rule this pin protects is "nothing is built as a result of an approval". A read-only
    // listing cannot violate it, and the assertion below checks the import rather than taking
    // this comment's word for it.
    path.join('routes', 'admin', 'mayaGoLiveRoutes.ts'),
    // THE FIFTH IMPORTER, 2026-11-17, allowed on the same grounds as the fourth and checked the
    // same way.
    //
    // `controllers/agentDomainTaskController.ts` imports `listAllChangeRequests` and nothing
    // else, to group the queue into the TASKS its tool requests serve (AF12.1). It is a
    // PROJECTION of rows the controller beside it already returns: no decision control, no write,
    // and `groupIntoTasks` is a pure function over the rows it is handed.
    //
    // The rule this pin protects is "nothing is built as a result of an approval". Reshaping a
    // list cannot violate it, and the assertion below checks the import rather than taking this
    // comment's word for it.
    path.join('controllers', 'agentDomainTaskController.ts'),
    // THE SIXTH AND SEVENTH IMPORTERS, 2026-11-30 (Tab Board, CC-20261130-u0st), allowed on the same grounds as the
    // fourth and fifth and checked the same way below.
    //
    // `routes/board/boardBuilderRoutes.ts` imports `listMyChangeRequests` (a builder's own requests, to show where each
    // stands) and `ActorNotResolvedError` (to answer 403 the way the controller does). `services/board/boardQueue.ts`
    // imports `listAllChangeRequests` (the approver's queue). Both are on the READING side: every decision the board
    // makes goes through `handleDecideChangeRequest` / `handleDecideToolRequest`, the same controllers the admin screen
    // uses, and every filing through `handleFileChangeRequest`. Neither file can decide, file or grant.
    path.join('routes', 'board', 'boardBuilderRoutes.ts'),
    path.join('services', 'board', 'boardQueue.ts'),
  ];

  function tsFilesUnder(dir: string, acc: string[] = []): string[] {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === 'node_modules' || entry.name === 'dist') continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) tsFilesUnder(full, acc);
      else if (entry.name.endsWith('.ts') || entry.name.endsWith('.tsx')) acc.push(full);
    }
    return acc;
  }

  /**
   * The file's text with TYPE-ONLY imports removed.
   *
   * Tightened 2026-11-17, and it makes the rule sharper rather than looser. `import type { X }`
   * compiles to nothing: it cannot call `decideChangeRequest`, cannot reach a database and cannot
   * start a build, so it is not a way into the service and spending an allowlist slot on one
   * would dilute a list whose whole value is that every entry had to be argued for.
   *
   * `taskGrouping.ts` is the case that forced the question. It imports `ChangeRequestRow` as a
   * type and nothing else; the rows themselves are handed to it by a caller. A value import of
   * anything from the service still counts, which is the property that matters.
   */
  function withoutTypeOnlyImports(code: string): string {
    return code.replace(/import\s+type\s*\{[^}]*\}\s*from\s*'[^']*';?/g, '');
  }

  it('only the controller imports it, plus its own tests', () => {
    const importers = tsFilesUnder(BACKEND_SRC)
      .filter((f) => !f.includes('__tests__'))
      .filter((f) => /from\s+'[^']*agentChangeRequestService'/
        .test(withoutTypeOnlyImports(fs.readFileSync(f, 'utf8'))))
      .map((f) => path.relative(BACKEND_SRC, f));

    // POSITIVE CONTROL: the controller really does import it, so an empty list would mean the
    // scan is broken rather than that the rule holds.
    expect(importers.length).toBeGreaterThan(0);
    for (const imp of importers) {
      expect(ALLOWED.some((a) => imp.endsWith(a))).toBe(true);
    }
  });

  it('the Tab Board imports only LISTING functions from the service and nothing that decides', () => {
    const builder = codeOf(path.join(BACKEND_SRC, 'routes', 'board', 'boardBuilderRoutes.ts'));
    const queue = codeOf(path.join(BACKEND_SRC, 'services', 'board', 'boardQueue.ts'));
    expect(builder).toMatch(/import\s*\{\s*ActorNotResolvedError,\s*listMyChangeRequests\s*\}\s*from/);
    expect(queue).toMatch(/import\s*\{\s*listAllChangeRequests\s*\}\s*from/);
    for (const code of [builder, queue]) {
      for (const forbidden of ['decideChangeRequest', 'fileChangeRequest', 'acceptToolGrant', 'recordToolGrant']) {
        expect(code).not.toContain(forbidden);
      }
    }
  });

  it('the task projection imports the LISTING function and nothing that decides', () => {
    // The check the fifth allowlist entry promises. The same shape as the Maya one below, because
    // the same claim is being made and a claim checked for one caller and trusted for another is
    // the weaker of the two.
    const file = path.join(BACKEND_SRC, 'controllers', 'agentDomainTaskController.ts');
    const code = codeOf(file);
    expect(code).toMatch(/import\s*\{\s*listAllChangeRequests\s*\}\s*from/);
    for (const forbidden of ['decideChangeRequest', 'fileChangeRequest', 'acceptToolGrant', 'recordToolGrant']) {
      expect(code).not.toContain(forbidden);
    }
  });

  it('the Maya console imports the LISTING function and nothing that decides', () => {
    // The check the allowlist comment above promises. Without it, "allowed because it only
    // lists" is an assertion about a comment.
    const file = path.join(BACKEND_SRC, 'routes', 'admin', 'mayaGoLiveRoutes.ts');
    const code = codeOf(file);
    expect(code).toMatch(/import\s*\{\s*listAllChangeRequests\s*\}\s*from/);
    for (const forbidden of ['decideChangeRequest', 'fileChangeRequest', 'acceptToolGrant']) {
      expect(code).not.toContain(forbidden);
    }
  });
});
