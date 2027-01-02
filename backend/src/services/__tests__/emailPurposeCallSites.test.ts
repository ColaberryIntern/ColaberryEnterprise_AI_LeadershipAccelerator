/**
 * Release 5 (stop guard): every exempt email call site is a reviewed decision.
 *
 * tsc already refuses a guardedSendMail / sendRawEmail call with no purpose. What types cannot stop is
 * someone writing `'staff'` or `'login'` on a student email, which would let it through an emergency
 * stop. So this pins the full list of call sites that pass anything other than `'automated'`. A new
 * exempt call site, or an existing one changing purpose, fails here and has to be added on purpose.
 *
 * Keyed by file and enclosing function (not line numbers), so ordinary edits do not churn it.
 */
import * as fs from 'fs';
import * as path from 'path';
import * as ts from 'typescript';

const SRC = path.resolve(__dirname, '../..');

function walk(dir: string, out: string[]): string[] {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { if (e.name !== '__tests__' && e.name !== 'node_modules') walk(p, out); }
    else if (p.endsWith('.ts') && !p.endsWith('.test.ts') && !p.endsWith('.d.ts')) out.push(p);
  }
  return out;
}

function enclosing(node: ts.Node): string {
  for (let n: ts.Node | undefined = node.parent; n; n = n.parent) {
    if ((ts.isFunctionDeclaration(n) || ts.isMethodDeclaration(n)) && n.name) return n.name.getText();
    if ((ts.isArrowFunction(n) || ts.isFunctionExpression(n)) && ts.isVariableDeclaration(n.parent)) return n.parent.name.getText();
  }
  return '<top>';
}

/** The purpose expression of a call, as source text. */
function purposeOf(call: ts.CallExpression, name: string): string | null {
  if (name === 'guardedSendMail') return call.arguments[1]?.getText() ?? null;
  const arg = call.arguments[0];
  if (arg && ts.isObjectLiteralExpression(arg)) {
    for (const p of arg.properties) {
      if (ts.isPropertyAssignment(p) && p.name.getText() === 'purpose') return p.initializer.getText();
      if (ts.isShorthandPropertyAssignment(p) && p.name.getText() === 'purpose') return 'purpose';
    }
    if (arg.properties.some((p) => ts.isSpreadAssignment(p))) return '<spread>';
  }
  return null;
}

const TRACKED = new Set(['guardedSendMail', 'sendRawEmail', 'sendPortalWelcome', 'sendTrainingWelcome']);

function scan(): { site: string; purpose: string | null }[] {
  const found: { site: string; purpose: string | null }[] = [];
  for (const file of walk(SRC, [])) {
    const text = fs.readFileSync(file, 'utf8');
    if (![...TRACKED].some((n) => text.includes(`${n}(`))) continue;
    const sf = ts.createSourceFile(file, text, ts.ScriptTarget.ES2022, true, ts.ScriptKind.TS);
    const rel = path.relative(SRC, file).replace(/\\/g, '/');
    const visit = (node: ts.Node): void => {
      if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && TRACKED.has(node.expression.text)) {
        const name = node.expression.text;
        found.push({ site: `${rel}::${enclosing(node)}::${name}`, purpose: purposeOf(node, name) });
      }
      ts.forEachChild(node, visit);
    };
    visit(sf);
  }
  return found;
}

/** Every call site that does NOT pass the literal 'automated'. Reviewed in the release 5 caller table. */
const PINNED_NON_AUTOMATED: Record<string, string> = {
  'routes/admin/admissionsOpsBugReportRoutes.ts::postOpsBugReport::guardedSendMail': "'staff'",
  'routes/admin/agentBugReportRoutes.ts::<top>::guardedSendMail': "'staff'",
  'routes/admin/commsHubBugReportRoutes.ts::postHubBugReport::guardedSendMail': "'staff'",
  'routes/admin/marketingBugReportRoutes.ts::<top>::guardedSendMail': "'staff'",
  'scripts/runInboxWatcher30h.ts::escalate::sendRawEmail': "'staff'",
  'services/board/boardCodeEmail.ts::sendBoardSignInCode::sendRawEmail': "'login'",
  'services/briefings/approvalQueueDigestSender.ts::sendApprovalQueueDigests::guardedSendMail': "'staff'",
  'services/briefings/handoffDigestSender.ts::sendHandoffDigests::guardedSendMail': "'staff'",
  'services/campaignPromptProfiles/enterpriseColdReply.ts::defaultDeps::guardedSendMail': "'staff'",
  'services/careerPrep/feedback.ts::mailNotice::guardedSendMail': "'staff'",
  'services/certPrep/certReviewEmail.ts::sendCertReviewEmail::guardedSendMail': "'staff'",
  'services/certPrep/certReviewEmail.ts::sendTriageReportEmail::guardedSendMail': "'staff'",
  'services/commercialization/weeklyCommercialReportJob.ts::defaultDeliver::guardedSendMail': "'staff'",
  // Monday Fleet coverage email to Kes (FLEET_COVERAGE_WEEKLY_TO, default kes@colaberry.com), board request 3c247412.
  'services/platformOperations/coverageWatch/coverageWatchJob.ts::sendCoverageEmail::guardedSendMail': "'staff'",
  'services/emailService.ts::raiseTestModeAlarm::guardedSendMail': "'staff'",
  'services/emailService.ts::sendGovOpportunitySweepEmail::guardedSendMail': "'staff'",
  'services/emailService.ts::sendTrainingWelcome::guardedSendMail': 'data.purpose',
  'services/emailService.ts::sendEnrollmentConfirmation::guardedSendMail': "'billing'",
  'services/emailService.ts::sendInvoiceRequestConfirmation::guardedSendMail': "'billing'",
  'services/emailService.ts::sendHighIntentAlert::guardedSendMail': "'staff'",
  'services/emailService.ts::sendNewLeadAlert::guardedSendMail': "'staff'",
  'services/emailService.ts::sendIntelligenceBrief::guardedSendMail': "'staff'",
  'services/emailService.ts::sendDigestEmail::guardedSendMail': "'staff'",
  'services/emailService.ts::sendAbsenceAlert::guardedSendMail': "'staff'",
  'services/emailService.ts::sendPortalMagicLink::guardedSendMail': "'login'",
  'services/emailService.ts::sendEnterpriseClientLink::guardedSendMail': "'login'",
  'services/emailService.ts::sendOrgInviteEmail::guardedSendMail': "'login'",
  'services/emailService.ts::sendOrgWelcomeEmail::guardedSendMail': "data.signInToken ? 'login' : 'automated'",
  'services/emailService.ts::sendAlertEmail::guardedSendMail': "'staff'",
  'services/emailService.ts::sendTicketApprovalEmail::guardedSendMail': "'staff'",
  'services/emailService.ts::sendTicketReplyConfirmation::guardedSendMail': "'staff'",
  'services/emailService.ts::sendRawEmail::guardedSendMail': 'input.purpose',
  'services/emailService.ts::sendBriefingEmail::guardedSendMail': "'staff'",
  'services/emailService.ts::sendCurriculumImpactDigest::guardedSendMail': "'staff'",
  'services/emailService.ts::sendSponsorMagicLink::guardedSendMail': "'login'",
  'services/emailService.ts::sendDeliveryClientMagicLink::guardedSendMail': "'login'",
  // Login by default; the admin bulk Open House sync passes 'automated'
  // (openHouseSyncWelcomePurpose.test.ts).
  'services/enrollmentService.ts::createExplorerEnrollment::sendPortalWelcome': "input.welcomePurpose ?? 'login'",
  'services/enterpriseIntake/enterpriseIntakeEmails.ts::send::guardedSendMail': 'purpose',
  'services/freeSignupService.ts::createFreeAccount::sendPortalWelcome': "'login'",
  // Flyer jobs (FJ2): "ready for payment", to the fixed ALERT_TO (ali@) only, never a tasker or a lead.
  'services/flyerJobs/flyerReadyAlert.ts::defaultSend::sendRawEmail': "'staff'",
  'services/govStudio/studioBugReport.ts::handleGovStudioBugReport::guardedSendMail': "'staff'",
  'services/incidentSubscriberBootstrap.ts::registerCognitiveIncidentSubscriber::sendRawEmail': "'staff'",
  'services/placement/clientAuth.ts::deliver::guardedSendMail': "'login'",
  'services/privateCohort/checkinAccountEmail.ts::sendCheckinAccountEmail::guardedSendMail': "'login'",
  'services/spark/datePicksService.ts::sendWeek::guardedSendMail': "'staff'", // Spark Date Night Picks: one weekly email to the household (Ali only in Phase 1), not a campaign.
  'services/voice/postcall/jobRequestEmail.ts::productionJobRequestDeps::guardedSendMail': "'staff'",
  'services/weeklyLive/buzzWatch/buzzWatchJob.ts::sendAlert::guardedSendMail': "'staff'",
  // Nightly recap nudge to Ali (WEEKLY_LIVE_ALERT_TO, default ali@colaberry.com), like buzzWatchJob.
  'services/weeklyLive/recap/recapNudgeJob.ts::sendNudge::guardedSendMail': "'staff'",
  'services/welcome/sendPortalWelcome.ts::sendPortalWelcome::sendTrainingWelcome': 'purpose',
};

describe('email purpose call sites (release 5)', () => {
  const sites = scan();

  it('finds the call sites (the scan is not silently empty)', () => {
    expect(sites.filter((s) => s.site.endsWith('::guardedSendMail')).length).toBeGreaterThanOrEqual(60);
  });

  it('every tracked call names a purpose', () => {
    expect(sites.filter((s) => s.purpose === null || s.purpose === '<spread>').map((s) => s.site)).toEqual([]);
  });

  it('the exempt or caller-decided call sites are exactly the reviewed list', () => {
    const actual: Record<string, string> = {};
    for (const s of sites) if (s.purpose !== "'automated'") actual[s.site] = s.purpose as string;
    expect(actual).toEqual(PINNED_NON_AUTOMATED);
  });

  it('the bulk stranded-signup sweep is automated, never login', () => {
    const sweep = sites.find((s) => s.site.startsWith('scripts/sendStrandedFreeSignupWelcomes.ts') && s.site.endsWith('::sendPortalWelcome'));
    expect(sweep?.purpose).toBe("'automated'");
  });

  it('the paid-member welcome is automated (D12) and the enrollment confirmation is billing (D11)', () => {
    expect(sites.find((s) => s.site.startsWith('services/welcome/paidMemberWelcomeService.ts'))?.purpose).toBe("'automated'");
    expect(PINNED_NON_AUTOMATED['services/emailService.ts::sendEnrollmentConfirmation::guardedSendMail']).toBe("'billing'");
  });
});
