/**
 * Files that write Ali's signature out by hand instead of importing it.
 *
 * This is a RATCHET, in the same shape as cronRegistryBaseline: the list may only ever
 * get shorter. A file that grows its own signature fails the build and has to be admitted
 * here deliberately; a file that stops having one has to be removed from the list, so the
 * list cannot quietly describe a world that has moved on.
 *
 * WHY THEY ARE STILL HERE. On 2026-12-10, 49 files named Ali beside a Managing Director
 * title. Most of these are one-off scripts whose email has already been sent, so rewriting
 * them changes nothing that anyone will ever read, and a 46-file sweep is a large diff with
 * no reader. The ones that matter are the ones that still send:
 *
 *   backend/src/scripts/lib/internDeliveryEmailSend.js
 *   backend/src/scripts/lib/renderStudentBuildReadyEmail.js
 *   backend/src/scripts/lib/anthropicFollowUpRender.js
 *     Live renderers, but plain .js under scripts/, and `tsc` compiles only .ts, so they
 *     never reach dist and cannot import a typed module at runtime. Unifying them needs a
 *     mechanism this change does not have, not a find and replace. See the PR.
 *
 * REMOVED FROM THE LIST, which is the ratchet working:
 *
 *   backend/src/services/renewal/renewalReminderEmail.ts
 *     Rewired on 2026-12-10. It compiles, so it simply imports the words now. It also
 *     exports SIG_TEXT and SIG_HTML to autopayNoticeEmail.ts, so two live senders moved
 *     together: the renewal reminder and the auto-pay disclosure.
 *
 *   backend/src/services/aliPersonalOutreachService.ts ALI_SIGNATURE
 *     The FIFTH definition, which signs the executive_outreach campaigns (Red Carpet, Ali
 *     Personal Outreach). Fixed 2026-12-11: it now reads name, title, company, email and
 *     site from the canonical module, and keeps only its own one-line tagline and its postal
 *     address, which commercial mail needs under CAN-SPAM and the canonical variants do not
 *     carry. Since 2026-12-29 it takes the whole canonical text, aliSignatureText('full'),
 *     and adds only the address.
 *     It never appeared in this list and could not have: its title read "Managing
 *     Director | Forward Deployed Engineer", with no AI in it, and the detector below only
 *     knew the two titles that contain "AI". The matcher was widened in the same change, so
 *     a stale title is now reported rather than unseen.
 *
 * STILL OUTSTANDING, and worth naming because they are live rather than historic:
 *
 *   backend/src/scripts/lib/mandrillPreflight.js
 *     Its SIGNATURE_BLOCK_MARKERS and SIGNATURE_ANCHORS have the same blind spot this change
 *     fixed in the TypeScript matchers: both list only the two AI-bearing titles. Nothing
 *     produces the AI-less title any more, so there is no live defect, but the gap is real
 *     and the file is plain .js outside the typed tree. Left out to keep this change one
 *     thing rather than two.
 *
 *   backend/src/config/emailSignature.ts
 *     A fourth definition, with a different logo. No live consumer today, which is how it
 *     drifted unnoticed.
 *
 * The two test fixtures in the list hold a signature on purpose, as sample input.
 */
export const EXPECTED_HARDCODED_SIGNATURE_FILES: readonly string[] = [
  'backend/src/config/emailSignature.ts',
  'backend/src/scripts/assignGovBidsToInterns.js',
  'backend/src/scripts/closeReportsBuildTracker.js',
  'backend/src/scripts/dropSpecsAndNotifyAli.js',
  'backend/src/scripts/fwdAddie2025TaxIrsUpdate.js',
  'backend/src/scripts/generateAiArchitectRubricsSpreadsheet.js',
  'backend/src/scripts/lib/__tests__/mandrillPreflight.test.js',
  'backend/src/scripts/lib/anthropicFollowUpRender.js',
  'backend/src/scripts/lib/internDeliveryEmailSend.js',
  'backend/src/scripts/lib/renderStudentBuildReadyEmail.js',
  'backend/src/scripts/lib/sendSimpleMail.js',
  'backend/src/scripts/rebuildGovBidSprintFinal.js',
  'backend/src/scripts/sendActiveContractsAssessmentV2.js',
  'backend/src/scripts/sendAleemBrandDesignBrief.js',
  'backend/src/scripts/sendAliEscalationComparisonEmail.js',
  'backend/src/scripts/sendAngieLayoffNotification.js',
  'backend/src/scripts/sendCbSystemReport.js',
  'backend/src/scripts/sendCoopMagazineAdConcepts.js',
  'backend/src/scripts/sendDavidM4V10.js',
  'backend/src/scripts/sendDavidM4V10NarrowerOptions.js',
  'backend/src/scripts/sendDavidM4V11.js',
  'backend/src/scripts/sendDavidM4V12.js',
  'backend/src/scripts/sendFarhatRepoAnswer.js',
  'backend/src/scripts/sendGovBidCandidates14Day.js',
  'backend/src/scripts/sendGovBidsFileUploadLinks.js',
  'backend/src/scripts/sendInboxCosToneDownV3.js',
  'backend/src/scripts/sendInboxOsToneDownProposal.js',
  'backend/src/scripts/sendKagoiyaEduVerificationDraft.js',
  'backend/src/scripts/sendLakeesha2025TaxIrsUpdate.js',
  'backend/src/scripts/sendLakeeshaTotalFeeInquiry.js',
  'backend/src/scripts/sendMiddlesexDecemberPlan.js',
  'backend/src/scripts/sendMihretInternshipCosts.js',
  'backend/src/scripts/sendMiladInterviewPrep.js',
  'backend/src/scripts/sendMiladInterviewPrepFeedback.js',
  'backend/src/scripts/sendPortfolioResumeCampaign.js',
  'backend/src/scripts/sendRamMassachusettsOpDigest.js',
  'backend/src/scripts/sendRamSalesQueueShippedReply20260604.js',
  'backend/src/scripts/sendRepoConnectNotice.js',
  'backend/src/scripts/sendRfpFitEvaluation.js',
  'backend/src/scripts/sendSaiCrmTokenHandoff.js',
  'backend/src/scripts/sendSalesRepWelcomeEmails20260604.js',
  'backend/src/scripts/sendSalesRepWelcomeEmails20260809.js',
  'backend/src/scripts/sendWilliamMiddlesexPricingReply.js',
  'scripts/artifacts/tickets/c614Copy.js',
  'scripts/commission/send_commission_email.js',
  'scripts/sendStudentUnblockEmails.js',
];
