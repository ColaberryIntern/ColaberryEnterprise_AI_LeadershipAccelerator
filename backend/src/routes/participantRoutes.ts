import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { randomUUID } from 'crypto';
import { z } from 'zod';
import { requireParticipant } from '../middlewares/participantAuth';
import { makeParticipantLimiter } from './participantLimiter';
import { deckTokenOrFullAdmin, kitTokenOrAdmin } from '../middlewares/kitTokenGuards';
import {
  handleRecordPulse, handleGetLiveState,
  handleSetBroadcast, handleGetCompanionState, handleRecordPollResponse,
  handleGetPresenterNotes,
  handleGetPresenterPage,
} from '../controllers/sessionLiveController';
import {
  handleGuestJoinPage, handleGuestJoin, handleResolveJoinCode, handleGuestState, handleGuestVote, handleGuestPulse, handleGuestAsk, handleGuestRun,
} from '../controllers/sessionGuestController';
import {
  handleGuestChatList, handleGuestChatPost, handleChatEscalationsList, handleChatEscalationAnswer, handleChatInstructorPost,
} from '../controllers/liveChatController';
import { handleRaffleDraw, handleRaffleWinners, handleFlashDiscount, handleEnrollmentFeed } from '../controllers/sessionRaffleController';
import {
  handleGetInternshipStatus, handleStartInternshipApplication, handleSaveInternshipIntake,
  handleSelectInternshipChannel, handleDismissInternshipCard,
  handleInternshipCardImpression, handleInternshipCardOpened,
} from '../controllers/internshipController';
import {
  handleGetInterview, handleSaveAnswers, handleGetSummary, handleConfirmSummary,
  handleSubmitApplication, handleCallNow, handleScheduleCall, handleCancelCall,
  handleGetApplicantCompleteness,
} from '../controllers/internshipInterviewController';
import {
  handleGetInternshipDocuments, handleDownloadInternshipDocument, handleUploadSignedDocument,
} from '../controllers/internshipDocumentController';
import {
  handleGetInternshipOnboarding, handleRecordAcknowledgement, handleRecordMeetingJoin,
  handleGetInternshipDashboard, handleGetInternshipProjects, handleGetInternshipFeedback,
  handleGetInternshipCertification,
} from '../controllers/internshipActivationController';
import { requireBuildEntitlement } from '../middlewares/requireBuildEntitlement';
import { requireContentEntitlement } from '../middlewares/requireContentEntitlement';
import { requireOrgManager } from '../middlewares/orgAuth';
import {
  handleOrgRegister, handleOrgInvites, handleOrgOverview,
  handleOrgRoster, handleOrgMemberDetail, handleOrgFeed, handleOrgSponsoredCohorts, handleOrgClientDemo, handleOrgClientOverview,
} from '../controllers/orgController';
import { getInstrumentedOpenAI } from '../services/openaiInstrumented';
import path from 'path';
import fs from 'fs';
import { strategyPrepUpload, buildArtifactUpload, certificateUpload, fieldGuideUpload, communityMediaUpload, COMMUNITY_MEDIA_DIR, agentAttachmentUpload, signedDocumentUpload } from '../config/upload';
import { attachmentsSchema } from '../services/agents/tools/attachmentSchema';
import { saveProjectDna, getProjectDna } from '../services/projectDnaService';
import { startRequirementsGeneration } from '../services/requirementsGenerationService';
import {
  handleFreeSignup, handleGetPoints, handleGetPointsDrilldown, handleGetStreak, handleClaimStreak,
  handleGetSubscription, handleStartSubscriptionCheckout, handleCancelSubscription, handleConfirmCheckout,
  handleGetEnrollment, handleSelectEnrollmentCohort,
  handleGetOnboardingSchedule, handleRsvpOpenHouse, handleGetPublicEvents,
  handleIngestBackground, handleGetOnboardingProfile, handleSubmitReferrals,
  handleRequestMagicLink, handleVerifyMagicLink, handleGetProfile,
  handleGetDashboard, handleGetSessions, handleGetSessionDetail, handleGetNextSession, handleJoinSession, handleLeaveMeeting,
  handleGetSubmissions, handleCreateSubmission, handleUploadSubmission,
  handleGetProgress, handleGetCheckinInfo,
  handleGetSessionMoment,
} from '../controllers/participantController';
import {
  handleGetCurriculum, handleGetModuleDetail, handleStartLesson,
  handleCompleteLesson, handleSubmitLabData, handleCheckSessionReadiness,
  handleGetCurriculumProfile, handleUpdateCurriculumProfile,
  handleGetSkillGenome, handleGetSkillGaps,
  handleSaveQuizProgress, handleSaveTaskProgress, handleGradeArtifacts,
  handleGetOrchestrationContext, handleSaveSurveyResponse,
} from '../controllers/curriculumController';
import {
  handleSendMentorMessage, handleGetMentorHistory,
} from '../controllers/mentorController';
import {
  handleGetSessionChat, handlePostSessionChat,
} from '../controllers/sessionChatController';
import { handleExecutePromptLab } from '../controllers/promptLabController';
import { listPodcastsPortal } from '../controllers/podcastController';
import { handleGetClassroomFeed, handleCompleteCard } from '../controllers/timelineController';
import { getClassroomProjection } from '../services/classroom/classroomProjection';
import { handleListCardComments, handleCreateCardComment } from '../controllers/timelineCommentController';
import { handleCreateHandoff, handleExchangeHandoff, handleGetPortalFlags } from '../controllers/portalHandoffController';
import {
  handleGetSettings, handleUpdateProfile, handleSetAvatar, handleClearAvatar,
  handleSetResume, handleGetResume, handleClearResume,
} from '../controllers/portalSettingsController';
import { handleGetPhoneGate, handleSavePortalPhone } from '../controllers/portalPhoneGateController';
import {
  handleOpenCard, handleMentor, handleNudge, handleReflection, handleEnsureContent, handleUploadCertificate, handleGetCertificate, handlePromptLab,
  handleSubmitBadgeLink, handleGetBadgeLink,
  handleComplete, handleReadiness, handleListNotes, handleCreateNote, handleDeleteNote,
  handleWatchBeat, handleWatchVerdict, handleBlogReadBeat, handleBlogCollect, handleBlogReader, handleDwellBeat, handleGetSurvey, handleSaveSurvey,
  handleMediaBeat, handleMediaVerdict, handleMediaCollect,
  handleGetWeekReview, handleSaveReflectionSignals,
  handleGetPeerWins, handleSubmitWin, handleCheerWin,
  handleGetAssessment, handleSubmitAssessment,
  handleUploadFieldGuide, handleGetFieldGuide, handleBuildArtifactUpload,
  handleClaudeStudioSubmit, handleClaudeStudioStatus,
  handleArchitectState, handleArchitectAdvance, handleArchitectInterview,
  handleArchitectEvaluate, handleArchitectComplete, handleArchitectLedger,
} from '../controllers/runtimeController';
import { handleGetToday, handleTodayInteract, handleTodayEvents } from '../controllers/todayController';
import { handleClaimCardSession } from '../controllers/cardSessionClaimController';
import { env } from '../config/env';
import projectRoutes from './projectRoutes';
import studentOpsRoutes from './studentOpsRoutes';
import projectsPortalRoutes from './projectsPortalRoutes';
import govProjectPortalRoutes from './govProjectPortalRoutes';
import presentationPortalRoutes from './presentationPortalRoutes';
import presentationPlaybackRoutes from './presentationPlaybackRoutes';
import certPrepRoutes from './certPrepRoutes';
import certificationRoutes from './certificationRoutes';
import sbpRoutes from './sbpRoutes';
import workspaceRoutes from './workspaceRoutes';

const router = Router();

// Public auth endpoints
router.post('/api/portal/free-signup', handleFreeSignup); // self-serve free/guest account
router.post('/api/portal/org/register', handleOrgRegister); // free management account (dual account)
router.post('/api/portal/request-link', handleRequestMagicLink);
router.get('/api/portal/verify', handleVerifyMagicLink);
// SC8.3a: the portal page's "Sign in" button (single-use links; same handler, same counting).
router.post('/api/portal/verify', handleVerifyMagicLink);
// Portal feature flags (public — the shell reads these to pick the Today
// experience) and the phone-handoff exchange (public — no session yet).
router.get('/api/portal/flags', handleGetPortalFlags);
router.get('/api/portal/handoff/exchange', handleExchangeHandoff);
// Public check-in landing info (no auth): a not-yet-logged-in student who scans
// the Class Kit QR can see which class they're checking in to. No meeting link.
router.get('/api/portal/sessions/:id/checkin-info', handleGetCheckinInfo);
// L7.2 — the current moment behind the persistent session link. Public for the same reason
// as check-in: the QR is scanned before anyone signs in. Returns the moment only.
router.get('/api/portal/sessions/:id/live-moment', handleGetSessionMoment);

// Authenticated participant endpoints
router.get('/api/portal/profile', requireParticipant, handleGetProfile);
router.get('/api/portal/dashboard', requireParticipant, handleGetDashboard);
router.get('/api/portal/podcasts', requireParticipant, listPodcastsPortal);
// Timeline Engine — Classroom feed (flag-gated inside the controller; 404 -> legacy curriculum).
// NOT wrapped in requireContentEntitlement: TodayShell also reads this endpoint
// (Today renders Week 0 from the same feed), so a hard 402 here would break Today
// for free-tier users too. The real week-1-12 content boundary already lives
// inside getFeed() itself (services/timeline/timelineService.ts), which filters
// to Week 0 only for free-tier enrollments via isFreePreviewTier — gated by the
// existing CONTENT_PAID_GATE_ENABLED flag. requireContentEntitlement stays
// mounted below on the Classroom-EXCLUSIVE week-detail/reveal routes, which
// Today never calls, and <PageGate> blocks the Classroom page itself on the
// frontend for a gated user in the common case.
router.get('/api/portal/classroom', requireParticipant, handleGetClassroomFeed);
/**
 * What each owning surface says to do next, resolved at request time.
 *
 * Separate from the feed on purpose: the week's cards are cacheable curriculum,
 * this is live per-student state, and folding one into the other would make the
 * whole feed uncacheable to keep a single line current. A failure here degrades
 * one section rather than emptying the week, which is why it never 500s.
 */
router.get('/api/portal/classroom/projection', requireParticipant, async (req, res) => {
  try {
    const projection = await getClassroomProjection(req.participant!.sub);
    res.setHeader('Cache-Control', 'no-store');
    res.json(projection);
  } catch (err: any) {
    // Every surface already fails soft inside the service; reaching here means
    // something outside them broke. The week must still render, so this answers
    // with an all-degraded projection rather than an error the page must handle.
    console.error('[classroom] projection failed', err?.message);
    res.setHeader('Cache-Control', 'no-store');
    res.json({ project: null, cert_prep: null, degraded: ['project', 'cert_prep'], resolved_at: new Date().toISOString() });
  }
});
/**
 * Classroom rails — the other surfaces of the platform, delivered into the week.
 *
 * Separate from both the feed and the projection, for the same reason those are
 * separate from each other: the week's cards are cacheable curriculum, the
 * projection is one live line per surface, and this is a live LIST per surface.
 * Folding rails into the feed would make the whole week uncacheable to keep a
 * room's occupancy current.
 *
 * NEVER 500s. Every rail already fails soft inside the service and names itself
 * in `degraded`; reaching the catch means something outside them broke, and the
 * week still has to render. An error answers with no rails rather than an error
 * the page must handle, because a classroom without its rails is the product as
 * it shipped last week, and a classroom that will not load is not.
 */
// The events rail on its own, for Today (Ali, 2026-09-11: "show it the way it
// is in the Classroom, in the same place, with the next 7"). Today used to
// render a 3-row text list; this serves the SAME rail the Classroom renders so
// the two surfaces cannot drift. `limit` is clamped server-side.
router.get('/api/portal/classroom/rails/events', requireParticipant, async (req, res) => {
  const limitRaw = parseInt(String(req.query.limit ?? ''), 10);
  const limit = Number.isFinite(limitRaw) && limitRaw > 0 ? limitRaw : 7;
  try {
    const { resolveEventsRail } = await import('../services/classroom/rails/eventsRail');
    // The events rail ignores its context (public events are the same for every
    // student), so a minimal, honestly-typed one is enough — no cohort lookup.
    const ctx = { enrollmentId: req.participant!.sub, cohortId: null, week: 1, isStaff: false };
    const rail = await resolveEventsRail(ctx, new Date(), { limit });
    res.json({ rail });
  } catch (err: any) {
    // Fail-soft: Today renders nothing for this slot rather than an error box.
    console.warn('[classroom/rails/events] failed:', err?.message?.split('\n')[0]);
    res.json({ rail: null });
  }
});

router.get('/api/portal/classroom/rails', requireParticipant, async (req, res) => {
  const weekRaw = parseInt(String(req.query.week ?? ''), 10);
  try {
    const { getClassroomRails } = await import('../services/classroom/rails');
    const { deriveProgramWeek } = await import('../services/certPrep/certAvailabilityService');
    const { default: EnrollmentModel } = await import('../models/Enrollment');
    const enrollment: any = await EnrollmentModel.findByPk(req.participant!.sub, {
      include: [{ association: 'cohort', required: false }],
    });
    // The week the student is actually in, derived server-side from the cohort
    // start date. A `week` query param may only narrow the view to a week the
    // student can already reach; it can never move the fence, which is why the
    // certification rail asks getCertAvailability rather than trusting this.
    const derived = deriveProgramWeek(enrollment?.cohort?.start_date ?? null, new Date());
    const week = Number.isFinite(weekRaw) && weekRaw > 0 ? weekRaw : (derived ?? 1);

    const rails = await getClassroomRails({
      enrollmentId: req.participant!.sub,
      cohortId: req.participant!.cohort_id ?? null,
      week,
      isStaff: req.participant!.isStaff === true,
    });
    res.setHeader('Cache-Control', 'no-store');
    res.json(rails);
  } catch (err: any) {
    console.error('[classroom] rails failed', err?.message);
    res.setHeader('Cache-Control', 'no-store');
    res.json({ week: Number.isFinite(weekRaw) ? weekRaw : 1, rails: [], degraded: [] });
  }
});
router.post('/api/portal/classroom/cards/:cardId/complete', requireParticipant, handleCompleteCard);
// Learning Runtime Intelligence (Phase 3) — consumes the published Timeline; never edits curriculum.
router.get('/api/portal/runtime/readiness', requireParticipant, handleReadiness);
// Today Timeline v2 — never-ending engagement feed (flag-gated in the controller).
router.get('/api/portal/runtime/today', requireParticipant, handleGetToday);
router.post('/api/portal/runtime/today/:cardRef/interact', requireParticipant, handleTodayInteract);
// C107: cards seen on Today and opens from the banner (measurement only; never fails the page).
router.post('/api/portal/runtime/today/events', requireParticipant, handleTodayEvents);
router.get('/api/portal/runtime/notebook', requireParticipant, handleListNotes);
router.post('/api/portal/runtime/notebook', requireParticipant, handleCreateNote);
router.delete('/api/portal/runtime/notebook/:id', requireParticipant, handleDeleteNote);
router.get('/api/portal/runtime/cards/:cardId', requireParticipant, handleOpenCard);
router.post('/api/portal/runtime/cards/:cardId/mentor', requireParticipant, handleMentor);
router.get('/api/portal/runtime/cards/:cardId/nudge', requireParticipant, handleNudge);
router.get('/api/portal/runtime/cards/:cardId/reflection', requireParticipant, handleReflection);
router.post('/api/portal/runtime/cards/:cardId/content', requireParticipant, handleEnsureContent);
// Anthropic Skills Course — upload + AI-verify the completion certificate.
router.post('/api/portal/runtime/cards/:cardId/certificate', requireParticipant, certificateUpload.single('file'), handleUploadCertificate);
router.get('/api/portal/runtime/cards/:cardId/certificate', requireParticipant, handleGetCertificate);
// Claude Academy badge LINK — the public /verify/<code> page, recorded as
// reviewer-openable evidence beside the upload. Does not complete the card.
router.post('/api/portal/runtime/cards/:cardId/badge-link', requireParticipant, handleSubmitBadgeLink);
router.get('/api/portal/runtime/cards/:cardId/badge-link', requireParticipant, handleGetBadgeLink);
// Deep Dive Field Guide — upload the .html built in Claude Code (+100 pts, once); GET = status.
router.post('/api/portal/runtime/cards/:cardId/field-guide', requireParticipant, fieldGuideUpload.single('file'), handleUploadFieldGuide);
router.get('/api/portal/runtime/cards/:cardId/field-guide', requireParticipant, handleGetFieldGuide);

// Build Artifact(s) Lab — upload what the student built in Claude Code. Uses its
// OWN multer config rather than the strategy-prep one it used to share: the
// rebuilt labs ask for a short screen recording proving the thing ran, and the
// strategy-prep list is documents only, so a demo could not be submitted at all.
// `buildArtifactUpload` adds video, audio and zip and caps at 100MB, matching
// GitHub's file limit because the labs also tell students to commit the recording
// to their own repo. A bad type still returns a clear 400. The handler stores it
// as a PortfolioArtifact (portfolio + instructor review); the card is then marked
// complete via the normal /complete endpoint (points on the first build).
router.post('/api/portal/runtime/cards/:cardId/build-artifact', requireParticipant, buildArtifactUpload.single('file'), handleBuildArtifactUpload);
// Claude Studio — the student worked in their OWN Claude.ai account and submits
// the Artifact link, stage acknowledgement, self-checks and reflection. The
// submit handler validates, stores a PortfolioArtifact, AND completes the card
// in one call (unlike build-artifact, which completes separately) so a student
// who closes the tab mid-flow is never left with stored evidence and no credit.
// Points come from the idempotent progression path, so revisions add none.
router.get('/api/portal/runtime/cards/:cardId/claude-studio', requireParticipant, handleClaudeStudioStatus);
router.post('/api/portal/runtime/cards/:cardId/claude-studio', requireParticipant, handleClaudeStudioSubmit);
router.post('/api/portal/runtime/cards/:cardId/prompt-lab', requireParticipant, handlePromptLab);
router.post('/api/portal/runtime/cards/:cardId/complete', requireParticipant, handleComplete);
// Weekly feedback Survey — read the questions + saved answers, and store answers.
router.get('/api/portal/runtime/cards/:cardId/survey', requireParticipant, handleGetSurvey);
router.post('/api/portal/runtime/cards/:cardId/survey', requireParticipant, handleSaveSurvey);
// Week in Review (reflection) — per-student review data + save the strategic signals.
router.get('/api/portal/runtime/cards/:cardId/week-review', requireParticipant, handleGetWeekReview);
router.post('/api/portal/runtime/cards/:cardId/week-review/signals', requireParticipant, handleSaveReflectionSignals);
// Peer Wins (community_discussion) — the cohort's wins grid + post/edit your win + cheer a classmate's.
router.get('/api/portal/runtime/cards/:cardId/peer-wins', requireParticipant, handleGetPeerWins);
router.post('/api/portal/runtime/cards/:cardId/peer-wins', requireParticipant, handleSubmitWin);
router.post('/api/portal/runtime/cards/:cardId/peer-wins/:winId/cheer', requireParticipant, handleCheerWin);
router.get('/api/portal/runtime/cards/:cardId/assessment', requireParticipant, handleGetAssessment);
router.post('/api/portal/runtime/cards/:cardId/assessment', requireParticipant, handleSubmitAssessment);
// The Architect Time Machine (architect_mindset) — state/resume, validated stage
// advance (autosave), interview answers, graceful evaluation, and the 14-gate
// backend-authoritative completion, plus the derived Mindset Ledger.
router.get('/api/portal/runtime/cards/:cardId/architect/state', requireParticipant, handleArchitectState);
router.post('/api/portal/runtime/cards/:cardId/architect/advance', requireParticipant, handleArchitectAdvance);
router.post('/api/portal/runtime/cards/:cardId/architect/interview', requireParticipant, handleArchitectInterview);
router.post('/api/portal/runtime/cards/:cardId/architect/evaluate', requireParticipant, handleArchitectEvaluate);
router.post('/api/portal/runtime/cards/:cardId/architect/complete', requireParticipant, handleArchitectComplete);
router.get('/api/portal/runtime/cards/:cardId/architect/ledger', requireParticipant, handleArchitectLedger);
// Watch-progress heartbeat (~1 per 15s of playback per player; limiter blunts floods).
//
// KEYED BY PARTICIPANT, AND MOUNTED AFTER requireParticipant SO THERE IS A PARTICIPANT TO KEY ON.
// It used to be a bare `rateLimit({ max: 30 })` with no keyGenerator, which keys on `req.ip` --
// and req.ip here is the CLOUDFLARE EDGE, not the learner. So every learner behind one PoP shared
// a single budget of 30 beats a minute, and the beats that lost the race were discarded by a
// client that clears its buffer before it sends. That is watch time destroyed, not deferred, and
// it is why learners reported being unable to reach 75% on video cards (19 Nov 2026).
//
// 30/min per participant is generous for a player that beats roughly 4 times a minute, and it
// leaves room for a learner with two cards open.
router.post('/api/portal/runtime/cards/:cardId/watch', requireParticipant, makeParticipantLimiter('watch-beat', 30), handleWatchBeat);
router.get('/api/portal/runtime/cards/:cardId/watch', requireParticipant, handleWatchVerdict);

// ── AI Internship (participant surface) ─────────────────────────────────────
// Every handler scopes to req.participant.sub; none accepts an application id
// from the client, so reading another applicant's data is unrepresentable
// rather than merely forbidden. The whole surface is dark until
// INTERNSHIP_ENABLED=true.
//
// Write endpoints are rate limited because they are the abuse surface the
// contract names: "Rate-limit application and call scheduling endpoints" and
// "Prevent call abuse and repeated rapid callbacks."
const internshipWriteRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many requests — please slow down' },
});
// Analytics beats are chattier than actions and must never block the page, so
// they get their own, looser bucket rather than eating the write allowance.
const internshipBeatRateLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many requests — please slow down' },
});

router.get('/api/portal/internship/status', requireParticipant, handleGetInternshipStatus);
router.post('/api/portal/internship/application', internshipWriteRateLimiter, requireParticipant, handleStartInternshipApplication);
router.put('/api/portal/internship/intake', internshipWriteRateLimiter, requireParticipant, handleSaveInternshipIntake);
router.post('/api/portal/internship/interview/channel', internshipWriteRateLimiter, requireParticipant, handleSelectInternshipChannel);
router.post('/api/portal/internship/card/dismiss', internshipWriteRateLimiter, requireParticipant, handleDismissInternshipCard);
router.post('/api/portal/internship/card/impression', internshipBeatRateLimiter, requireParticipant, handleInternshipCardImpression);
router.post('/api/portal/internship/card/opened', internshipBeatRateLimiter, requireParticipant, handleInternshipCardOpened);

// ── AI Internship interview (both channels) ─────────────────────────────────
// The call endpoints get their OWN, much tighter bucket: these place real phone
// calls to a real person, so "prevent call abuse and repeated rapid callbacks"
// needs a limit measured in calls per hour, not the 30-per-15-minutes the write
// bucket allows. The service adds a 5-minute per-application cooldown on top,
// because counting requests is not the same as refusing to dial someone twice.
const internshipCallRateLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 6,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many call attempts — please wait before trying again.' },
});

router.get('/api/portal/internship/interview', requireParticipant, handleGetInterview);
router.put('/api/portal/internship/interview/answers', internshipWriteRateLimiter, requireParticipant, handleSaveAnswers);
router.get('/api/portal/internship/interview/summary', requireParticipant, handleGetSummary);
router.post('/api/portal/internship/interview/summary/confirm', internshipWriteRateLimiter, requireParticipant, handleConfirmSummary);
router.get('/api/portal/internship/interview/completeness', requireParticipant, handleGetApplicantCompleteness);
router.post('/api/portal/internship/interview/call', internshipCallRateLimiter, requireParticipant, handleCallNow);
router.post('/api/portal/internship/interview/call/schedule', internshipCallRateLimiter, requireParticipant, handleScheduleCall);
router.post('/api/portal/internship/interview/call/cancel', internshipWriteRateLimiter, requireParticipant, handleCancelCall);
router.post('/api/portal/internship/submit', internshipWriteRateLimiter, requireParticipant, handleSubmitApplication);

// AI Internship offer-letter package. The upload route uses `signedDocumentUpload`
// — its OWN multer instance accepting only PDF or a clear image, deliberately
// narrower than the shared document uploader (see config/upload.ts).
router.get('/api/portal/internship/documents', requireParticipant, handleGetInternshipDocuments);

// AI Internship activation. NOTE there is no participant route that activates
// anyone — activation is reviewer/system only, so a student cannot put themselves
// in the cohort by calling an endpoint.
router.get('/api/portal/internship/onboarding', requireParticipant, handleGetInternshipOnboarding);
router.get('/api/portal/internship/dashboard', requireParticipant, handleGetInternshipDashboard);
router.get('/api/portal/internship/projects', requireParticipant, handleGetInternshipProjects);
router.get('/api/portal/internship/feedback', requireParticipant, handleGetInternshipFeedback);
router.get('/api/portal/internship/certification', requireParticipant, handleGetInternshipCertification);
router.post('/api/portal/internship/acknowledgements', internshipWriteRateLimiter, requireParticipant, handleRecordAcknowledgement);
router.post('/api/portal/internship/meetings/join', internshipWriteRateLimiter, requireParticipant, handleRecordMeetingJoin);

router.get('/api/portal/internship/documents/:documentId/download', requireParticipant, handleDownloadInternshipDocument);
router.post(
  '/api/portal/internship/documents/:documentType/signed',
  internshipWriteRateLimiter,
  requireParticipant,
  signedDocumentUpload.single('document'),
  handleUploadSignedDocument,
);



// The three gates below are the same beat shape as the video one above, and until 19 Nov 2026
// they shared ONE ip-keyed limiter with it -- so a learner reading a blog spent the budget their
// video beats needed, and every learner behind a Cloudflare PoP spent each other's. Each gate now
// has its own per-participant bucket.
//
// Blog 2-minute read gate: continuous-dwell heartbeat + collect (ambient blogs, no card row).
router.post('/api/portal/runtime/today/blog/:blogId/read', requireParticipant, makeParticipantLimiter('blog-read-beat', 30), handleBlogReadBeat);
router.post('/api/portal/runtime/today/blog/:blogId/collect', requireParticipant, handleBlogCollect);
// In-Workspace blog reader: the post's article fetched + sanitized server-side (the
// training site sends X-Frame-Options: DENY, so it can't be iframed directly).
router.get('/api/portal/runtime/today/blog/:blogId/reader', requireParticipant, handleBlogReader);
// Podcast / testimonial listen-to-earn: ambient items with no card row (see
// ambientMediaGateService). Beat → verdict → collect; 35 / 10 points at 75%.
router.post('/api/portal/runtime/today/media/:kind/:id/watch', requireParticipant, makeParticipantLimiter('media-beat', 30), handleMediaBeat);
router.get('/api/portal/runtime/today/media/:kind/:id/watch', requireParticipant, handleMediaVerdict);
router.post('/api/portal/runtime/today/media/:kind/:id/collect', requireParticipant, handleMediaCollect);
// Generic dwell gate: heartbeat for passive-content types (intel/reflection/…).
router.post('/api/portal/runtime/cards/:cardId/dwell', requireParticipant, makeParticipantLimiter('dwell-beat', 30), handleDwellBeat);
router.get('/api/portal/sessions', requireParticipant, handleGetSessions);
router.get('/api/portal/next-session', requireParticipant, handleGetNextSession);
router.get('/api/portal/sessions/:id', requireParticipant, handleGetSessionDetail);
router.post('/api/portal/sessions/:id/join', requireParticipant, handleJoinSession);
// Best-effort "left the Meet tab" beacon — see handleLeaveMeeting.
router.post('/api/portal/sessions/:id/leave-meet', requireParticipant, handleLeaveMeeting);
router.get('/api/portal/sessions/:id/chat', requireParticipant, handleGetSessionChat);
router.post('/api/portal/sessions/:id/chat', requireParticipant, handlePostSessionChat);
// Live class pulse: a student sets status from their phone (participant-auth); the
// instructor Class Kit deck reads aggregate state via a session-scoped kit token
// (baked into the admin-opened deck) OR an admin JWT.
router.post('/api/portal/sessions/:id/pulse', requireParticipant, handleRecordPulse);
router.post('/api/portal/sessions/:id/poll-response', requireParticipant, handleRecordPollResponse);
// Phone companion: mirrors whatever the instructor deck is currently showing.
router.get('/api/portal/sessions/:id/companion-state', requireParticipant, handleGetCompanionState);
// Deck-authed via a session-scoped kit token (or admin JWT):
router.get('/api/portal/sessions/:id/live-state', kitTokenOrAdmin, handleGetLiveState);
router.post('/api/portal/sessions/:id/broadcast', kitTokenOrAdmin, handleSetBroadcast);
// Instructor's own phone: current slide's script + what's next. Same auth as
// live-state/broadcast (kit token scoped to this session, or admin) — never
// requireParticipant, since this is the one place presenter_tip is read back.
router.get('/api/portal/sessions/:id/presenter-notes', kitTokenOrAdmin, handleGetPresenterNotes);
// Instructor's own phone page (HTML) — dark, large text, polls presenter-notes above.
router.get('/api/portal/sessions/:id/presenter-page', kitTokenOrAdmin, handleGetPresenterPage);
// GUESTS — intentionally PUBLIC (Ali, 2026-10-29: name + email, no login link).
// The Open House join page needs `guest_access` on; the class QR check-in
// (2026-11-19) admits any class not explicitly closed to guests. The pass is
// session-scoped and grants the live loop only — never portal access
// (sessionGuestService.ts).
router.get('/api/portal/sessions/:id/join', handleGuestJoinPage);
// The short link a room can type: one code per cohort, always its next class.
router.get('/api/portal/join/:code', handleResolveJoinCode);
router.post('/api/portal/sessions/:id/guest-join', handleGuestJoin);
router.get('/api/portal/sessions/:id/guest-state', handleGuestState);
router.post('/api/portal/sessions/:id/guest-vote', handleGuestVote);
// The class QR check-in's guests (any class, `via: 'checkin'` on guest-join) also set a
// status and ask questions, like a signed-in student's phone. Same pass, same scope.
router.post('/api/portal/sessions/:id/guest-pulse', handleGuestPulse);
// Generous on purpose: a whole room shares one venue IP. It only blunts a flood of
// free text onto a projected screen; the pass already limits who can post at all.
const guestAskRateLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many questions at once. Try again in a minute.' },
});
router.post('/api/portal/sessions/:id/guest-ask', guestAskRateLimiter, handleGuestAsk);
// "Run it here" on the class follow-along page (liveGuestRun.ts). Each call costs an LLM request,
// so it is capped per IP here and per attendee in the service. A room shares one venue IP, so the
// IP cap is sized for a full class running the same prompt at once.
const guestRunRateLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 120,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many runs at once. Try again in a minute.' },
});
router.post('/api/portal/sessions/:id/guest-run', guestRunRateLimiter, handleGuestRun);
// Class live chat (services/liveChat, 2026-11-23): attendees read + post on their guest pass; the
// presenter window answers the assistant's escalations with the deck kit token. The per-IP cap is
// sized for a whole room on one venue IP; the service also caps per attendee.
const guestChatRateLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 300,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many messages at once. Try again in a minute.' },
});
router.get('/api/portal/sessions/:id/guest-chat', handleGuestChatList);
router.post('/api/portal/sessions/:id/guest-chat', guestChatRateLimiter, handleGuestChatPost);
router.get('/api/portal/sessions/:id/chat-escalations', kitTokenOrAdmin, handleChatEscalationsList);
router.post('/api/portal/sessions/:id/chat-escalations/:eid', kitTokenOrAdmin, handleChatEscalationAnswer);
router.post('/api/portal/sessions/:id/chat-post', kitTokenOrAdmin, handleChatInstructorPost);
// Giveaway draws: drawn + recorded server-side (sessionRaffleService.ts). Deck
// kit token or admin; full names/emails only to an admin (?full=1).
router.post('/api/portal/sessions/:id/raffle-draw', kitTokenOrAdmin, handleRaffleDraw);
router.get('/api/portal/sessions/:id/raffle-winners', kitTokenOrAdmin, handleRaffleWinners);
// Open House flash offer (the EVERYBODY draw) + the deck's "just enrolled" feed.
// The feed has the deck auth above; opening the offer needs the deck's own token or a full admin. See openHouseFlashDiscountService.ts.
router.post('/api/portal/sessions/:id/flash-discount', deckTokenOrFullAdmin, handleFlashDiscount);
router.get('/api/portal/sessions/:id/enrollment-feed', kitTokenOrAdmin, handleEnrollmentFeed);
router.get('/api/portal/submissions', requireParticipant, handleGetSubmissions);
router.post('/api/portal/submissions', requireParticipant, handleCreateSubmission);
router.post('/api/portal/submissions/:id/upload', requireParticipant, strategyPrepUpload.single('file'), handleUploadSubmission);
router.get('/api/portal/progress', requireParticipant, handleGetProgress);
router.get('/api/portal/points', requireParticipant, handleGetPoints);
router.get('/api/portal/points/drilldown', requireParticipant, handleGetPointsDrilldown);
router.get('/api/portal/streak', requireParticipant, handleGetStreak);
router.post('/api/portal/streak/claim', requireParticipant, handleClaimStreak);
// Enrollment (class-date selection) — enrolling reserves a spot; payment locks it.
router.get('/api/portal/enrollment', requireParticipant, handleGetEnrollment);
router.post('/api/portal/enrollment', requireParticipant, handleSelectEnrollmentCohort);
router.get('/api/portal/subscription', requireParticipant, handleGetSubscription);
router.post('/api/portal/subscription/checkout', requireParticipant, handleStartSubscriptionCheckout);
router.post('/api/portal/subscription/confirm', requireParticipant, handleConfirmCheckout);
router.post('/api/portal/subscription/cancel', requireParticipant, handleCancelSubscription);
router.get('/api/portal/onboarding/schedule', requireParticipant, handleGetOnboardingSchedule);
router.get('/api/portal/events', requireParticipant, handleGetPublicEvents); // public events (CCPP) for the calendar
router.post('/api/portal/open-house/:id/rsvp', requireParticipant, handleRsvpOpenHouse);
router.post('/api/portal/onboarding/ingest-background', requireParticipant, handleIngestBackground);
router.get('/api/portal/onboarding/profile', requireParticipant, handleGetOnboardingProfile);
router.post('/api/portal/onboarding/referrals', requireParticipant, handleSubmitReferrals);
// "Open on your phone" — authed desktop mints a single-use QR handoff code.
router.post('/api/portal/handoff', requireParticipant, handleCreateHandoff);

// Student account Settings — profile, photo, resume file, account read.
// Photo + resume are base64 JSON bodies (they ride the global 5mb express.json
// limit); the resume download streams the decoded file back to its owner.
router.get('/api/portal/settings', requireParticipant, handleGetSettings);
router.put('/api/portal/settings/profile', requireParticipant, handleUpdateProfile);
// PH1: the blocking "Add your phone" step every authenticated portal page passes through.
router.get('/api/portal/phone-gate', requireParticipant, handleGetPhoneGate);
router.put('/api/portal/phone', requireParticipant, handleSavePortalPhone);
router.post('/api/portal/settings/avatar', requireParticipant, handleSetAvatar);
router.delete('/api/portal/settings/avatar', requireParticipant, handleClearAvatar);
router.post('/api/portal/settings/resume', requireParticipant, handleSetResume);
router.get('/api/portal/settings/resume', requireParticipant, handleGetResume);
router.delete('/api/portal/settings/resume', requireParticipant, handleClearResume);

// Organization / Manager layer — all require an authed participant who manages an org.
router.post('/api/portal/org/invites', requireParticipant, requireOrgManager, handleOrgInvites);
router.get('/api/portal/org/overview', requireParticipant, requireOrgManager, handleOrgOverview);
router.get('/api/portal/org/members', requireParticipant, requireOrgManager, handleOrgRoster);
router.get('/api/portal/org/members/:enrollmentId', requireParticipant, requireOrgManager, handleOrgMemberDetail);
router.get('/api/portal/org/feed', requireParticipant, requireOrgManager, handleOrgFeed);
// C8.9: the institution's own view of the cohorts it sponsored. Same guard as the rest of
// this block, so the org is resolved from the authenticated enrollment and never from a path
// parameter. No `:orgId` route exists here on purpose.
router.get('/api/portal/org/cohorts', requireParticipant, requireOrgManager, handleOrgSponsoredCohorts);
// W40: the Enterprise Client's own Command Center and demo, for the org the session manages.
router.get('/api/portal/org/client-demo', requireParticipant, requireOrgManager, handleOrgClientDemo);
// W45: the Enterprise Client's dashboard, for the org the session manages.
router.get('/api/portal/org/client-overview', requireParticipant, requireOrgManager, handleOrgClientOverview);
// SC8.3: join a Synapse Connect card signup's visit to the signed-in account (matching email only; off with the flag).
router.post('/api/portal/org/claim-card-session', requireParticipant, handleClaimCardSession);

// Curriculum endpoints
router.get('/api/portal/curriculum', requireParticipant, handleGetCurriculum);
router.get('/api/portal/curriculum/modules/:moduleId', requireParticipant, handleGetModuleDetail);
router.post('/api/portal/curriculum/lessons/:lessonId/start', requireParticipant, handleStartLesson);
router.put('/api/portal/curriculum/lessons/:lessonId/complete', requireParticipant, handleCompleteLesson);
router.post('/api/portal/curriculum/lessons/:lessonId/lab', requireParticipant, handleSubmitLabData);
router.post('/api/portal/curriculum/lessons/:lessonId/prompt-lab', requireParticipant, handleExecutePromptLab);
router.post('/api/portal/curriculum/lessons/:lessonId/quiz-progress', requireParticipant, handleSaveQuizProgress);
router.post('/api/portal/curriculum/lessons/:lessonId/survey', requireParticipant, handleSaveSurveyResponse);
router.post('/api/portal/curriculum/lessons/:lessonId/task-progress', requireParticipant, handleSaveTaskProgress);
router.post('/api/portal/curriculum/lessons/:lessonId/grade-artifacts', requireParticipant, handleGradeArtifacts);
router.get('/api/portal/curriculum/session-readiness/:sessionId', requireParticipant, handleCheckSessionReadiness);
router.get('/api/portal/curriculum/profile', requireParticipant, handleGetCurriculumProfile);
router.put('/api/portal/curriculum/profile', requireParticipant, handleUpdateCurriculumProfile);
router.get('/api/portal/curriculum/skill-genome', requireParticipant, handleGetSkillGenome);
router.get('/api/portal/curriculum/skill-gaps', requireParticipant, handleGetSkillGaps);
router.get('/api/portal/curriculum/lessons/:lessonId/orchestration-context', requireParticipant, handleGetOrchestrationContext);

// Architect project evaluation — latest AI evaluation for this enrollment
router.get('/api/portal/project/evaluation', requireParticipant, async (req, res, next) => {
  try {
    const { getLatestEvaluation } = await import('../services/agents/architectEvaluationAgent');
    const evaluation = await getLatestEvaluation(req.participant!.sub);
    res.json(evaluation ? evaluation.toJSON() : null);
  } catch (err) { next(err); }
});

// Context state — returns learner's context mode for UX adaptation
router.get('/api/portal/context-state', requireParticipant, async (req, res) => {
  try {
    const enrollmentId = req.participant!.sub;
    const { detectContextMode } = require('../services/userContextService');
    const state = await detectContextMode(enrollmentId);
    res.json(state);
  } catch (err: any) {
    res.status(500).json({ error: 'Failed to detect context state' });
  }
});

// Save prompt template fill values as variables
router.post('/api/portal/curriculum/variables', requireParticipant, async (req, res) => {
  try {
    const enrollmentId = req.participant!.sub;
    const { variables } = req.body;
    if (!variables || typeof variables !== 'object') {
      return res.status(400).json({ error: 'variables object required' });
    }
    const variableService = require('../services/variableService');
    let saved = 0;
    for (const [key, value] of Object.entries(variables)) {
      if (value && typeof value === 'string' && value.trim()) {
        await variableService.setVariable(enrollmentId, key, (value as string).trim(), 'section');
        saved++;
      }
    }
    res.json({ saved });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// NotebookLM upload endpoint
router.post('/api/portal/curriculum/lessons/:lessonId/notebooklm-upload', requireParticipant, strategyPrepUpload.single('file'), async (req, res) => {
  try {
    const enrollmentId = req.participant!.sub;
    const { lessonId } = req.params;
    const file = req.file;
    if (!file) { res.status(400).json({ error: 'No file uploaded' }); return; }

    // Extract text from file (simple text extraction)
    const fs = await import('fs');
    const rawText = fs.readFileSync(file.path, 'utf-8').substring(0, 20000);

    // Summarize via OpenAI
    const openai = getInstrumentedOpenAI({ workflow_id: 'participant_routes' });
    const response = await openai.chat.completions.create({
      model: process.env.AI_MODEL || 'gpt-4o-mini',
      messages: [
        { role: 'system', content: 'You are a research assistant. Summarize the following document into a concise research brief (3-5 paragraphs) that captures the key findings, methodologies, and actionable insights.' },
        { role: 'user', content: `Document content:\n\n${rawText}` },
      ],
      max_tokens: 2000,
    });
    const summary = response.choices[0]?.message?.content || 'Summary unavailable.';

    // Store as variable
    const variableService = await import('../services/variableService');
    const { SectionConfig } = await import('../models');
    const sectionConfig = await SectionConfig.findOne({ where: { lesson_id: lessonId } });
    await variableService.setVariable(enrollmentId, 'research_brief', summary, 'section', {
      sectionId: sectionConfig?.id,
    });

    res.json({ summary, file_name: file.originalname });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Project DNA endpoints
const projectDnaSchema = z.object({
  businessProblem: z.string().trim().min(5, 'businessProblem must be at least 5 characters'),
  targetUser:      z.string().trim().min(2, 'targetUser is required'),
  industry:        z.string().trim().min(1, 'industry is required'),
  orientation:     z.enum(['internal', 'external']),
  focus:           z.enum(['revenue', 'operational']),
  projectTypes:    z.array(z.string()).min(1, 'At least one project type is required'),
  dataSources:     z.array(z.string()).default([]),
  aiComponents:    z.array(z.string()).min(1, 'At least one AI component is required'),
  industryTrack:   z.string().trim().min(1, 'industryTrack is required'),
});

router.post('/api/portal/project-dna', requireParticipant, async (req, res) => {
  const parse = projectDnaSchema.safeParse(req.body);
  if (!parse.success) {
    res.status(400).json({ error: parse.error.issues[0]?.message ?? 'Invalid input' });
    return;
  }
  try {
    const enrollmentId = req.participant!.sub;
    const record = await saveProjectDna(enrollmentId, parse.data);
    res.status(201).json(record);
    // Fire-and-forget: kick off requirements generation; does not block the response
    startRequirementsGeneration(enrollmentId).catch(err =>
      console.error(JSON.stringify({ level: 'error', service: 'backend', event: 'requirements_gen_trigger_failed', outcome: 'failure', error_class: err.constructor?.name ?? 'Error', context: { message: err.message, enrollment_id: enrollmentId } }))
    );
  } catch (err: any) {
    const correlationId = (req.headers['x-correlation-id'] as string) || randomUUID();
    console.error(JSON.stringify({ timestamp: new Date().toISOString(), level: 'error', service: 'backend', event: 'project_dna_save_failed', correlation_id: correlationId, outcome: 'failure', error_class: err.constructor?.name ?? 'Error', context: { message: err.message } }));
    res.status(500).json({ error: 'Failed to save Project DNA' });
  }
});

router.get('/api/portal/project-dna', requireParticipant, async (req, res) => {
  try {
    const record = await getProjectDna(req.participant!.sub);
    if (!record) { res.status(404).json({ error: 'No Project DNA found' }); return; }
    res.json(record);
  } catch (err: any) {
    const correlationId = (req.headers['x-correlation-id'] as string) || randomUUID();
    console.error(JSON.stringify({ timestamp: new Date().toISOString(), level: 'error', service: 'backend', event: 'project_dna_get_failed', correlation_id: correlationId, outcome: 'failure', error_class: err.constructor?.name ?? 'Error', context: { message: err.message } }));
    res.status(500).json({ error: 'Failed to retrieve Project DNA' });
  }
});

// Paid/entitlement gate (flag-gated, default OFF) on the build + evidence subsystem.
// Scoped to the singular /api/portal/project subtree — that is the whole build/
// evidence surface projectRoutes serves (setup, architect-build, compile, verify,
// progression-evaluate, build-session, telemetry, capabilities, visual-review, ...).
// requireParticipant is included here so req.participant is resolved BEFORE the gate
// runs (projectRoutes' own per-route requireParticipant then re-runs harmlessly).
// Deliberately NOT applied as `router.use(gate, projectRoutes)`: a path-less mount
// would leak the participant gate onto the plural /api/portal/projects nav, the
// /api/portal/onboarding route, and the /api/admin/governance/* admin endpoints this
// same router also carries. Those stay open, as do learning + community mounts.
// Inert unless BUILD_PAID_GATE_ENABLED=true (ships dark).
router.use('/api/portal/project', requireParticipant, requireBuildEntitlement);

// Project endpoints
router.use(projectRoutes);

// Per-student workspace repo endpoints (platform-provisioned GitHub repo + sync)
router.use(workspaceRoutes);

// Student CB-System operating model (priority queue, Run My Day, decisions)
router.use(studentOpsRoutes);

// Persisted student projects read API (Project Backend P1, flag-gated).
// Path-scoped (plural /api/portal/projects) so it can never leak onto the
// singular /api/portal/project build-gate mount above — same care as that
// mount's own comment. Inert unless CONTENT_PAGE_GATE_ENABLED=true (ships dark).
// RECORDING PLAYBACK MOUNTS BEFORE THE GATE BELOW, DELIBERATELY.
//
// The next line gates the whole `/api/portal/projects` prefix with
// `requireParticipant`. A `<video src>` issues a plain browser GET and carries no
// Authorization header, so a playback route mounted after it can never be reached —
// production answered `{"error":"Authentication required"}` from this gate while the
// route itself looked perfectly correct (2026-10-15). Third instance in this file's
// history of "correct route, unreachable because of an earlier mount".
//
// It is safe here because it does not rely on the gate: the URL carries a short-lived
// signed ticket bound to one recording and one enrollment, and the handler still runs
// the full ownership query. `presentationPlaybackMountOrder.test.ts` asserts this
// ordering — move it below and playback silently 401s with every test still green.
router.use(presentationPlaybackRoutes);
router.use('/api/portal/projects', requireParticipant, requireContentEntitlement('projects'));
router.use(projectsPortalRoutes);
// Government project portal (student entry point to an ASSIGNED gov project). Mounted here with the other
// portal-project routes; it is self-guarded per route (requireParticipant + requireGovProjectAccess, a
// project-membership check — NOT the /api/portal/projects content entitlement, which is path-scoped to that
// prefix and does not cover /api/portal/gov-projects).
router.use(govProjectPortalRoutes);
// Presentation Studio, split out of projectsPortalRoutes when that file crossed
// the line ceiling. Mounted IMMEDIATELY after it and nowhere else: the
// `/api/portal/projects` entitlement gate above is path-scoped, so it already
// covers these routes, and moving this line later would quietly change which
// gates the Studio sits behind.
router.use(presentationPortalRoutes);
// Student Build Pipeline: idea -> plan -> repo. Flag-gated on projectApiEnabled.
router.use(sbpRoutes);

// Cert Prep (Claude Certified Architect readiness). THREE independent gates, and
// they are deliberately not redundant:
//   1. requireContentEntitlement('cert-prep') — the paywall, inert unless
//      CONTENT_PAGE_GATE_ENABLED=true, same as Classroom and Projects.
//   2. env.certPrepEnabled inside the router — whether the feature exists at all
//      (404 when off), so deploying these routes changes nothing until it is set.
//   3. The Week 7 fence inside certAvailabilityService — WHO may use it, always
//      on and never bypassed by either flag above.
// A paying student in Week 3 passes 1 and 2 and is still refused by 3.
router.use('/api/portal/cert-prep', requireParticipant, requireContentEntitlement('cert-prep'));
router.use(certPrepRoutes);
// Certification claims (upload + review status) — its own prefix, requireParticipant
// only, independent of CERT_PREP_ENABLED and the Week-7 fence: a certificate
// already earned must be uploadable by any enrolled student.
router.use(certificationRoutes);

// Mentor endpoints
router.post('/api/portal/mentor/chat', requireParticipant, handleSendMentorMessage);
router.get('/api/portal/mentor/history', requireParticipant, handleGetMentorHistory);

// Mentor feedback on submissions
router.get('/api/portal/submissions/:submissionId/mentor-feedback', requireParticipant, async (req, res) => {
  try {
    const { getFeedbackForSubmission } = await import('../services/mentorFeedbackService');
    const feedback = await getFeedbackForSubmission(
      req.params.submissionId as string,
      req.participant!.sub
    );
    if (!feedback) return res.status(404).json({ error: 'No mentor feedback available yet' });
    res.json(feedback);
  } catch (err: any) {
    console.error('[ParticipantRoutes] mentor-feedback error:', err.message);
    res.status(500).json({ error: 'Failed to retrieve mentor feedback' });
  }
});

// GitHub OAuth endpoints
router.get('/api/portal/github/oauth/start', requireParticipant, async (req, res) => {
  const { buildOAuthUrl } = await import('../services/githubIntegrationService');
  res.redirect(buildOAuthUrl(req.participant!.sub));
});

// Returns the OAuth URL as JSON so SPA clients can redirect via JS (Bearer token auth)
router.get('/api/portal/github/oauth/url', requireParticipant, async (req, res) => {
  const { buildOAuthUrl } = await import('../services/githubIntegrationService');
  res.json({ url: buildOAuthUrl(req.participant!.sub) });
});

// Callback from GitHub — no session cookie present, identity comes from state param
router.get('/api/portal/github/oauth/callback', async (req, res) => {
  const { code, state: enrollmentId } = req.query;
  if (!code || !enrollmentId || typeof code !== 'string' || typeof enrollmentId !== 'string') {
    res.status(400).json({ error: 'Missing code or state' });
    return;
  }
  try {
    const { handleOAuthCallback } = await import('../services/githubIntegrationService');
    await handleOAuthCallback(code, enrollmentId);
    res.redirect('/portal/project/builder?github_connected=1');
  } catch (err: any) {
    console.error(JSON.stringify({ level: 'error', service: 'backend', event: 'github_oauth_callback_failed', outcome: 'failure', error_class: err.constructor?.name ?? 'Error', context: { message: err.message } }));
    res.status(500).json({ error: 'GitHub connection failed' });
  }
});

// GitHub integration endpoints
const ConnectRepoSchema = z.object({
  repo_url: z.string().trim().min(1, 'repo_url is required'),
  access_token: z.string().trim().optional(),
});

router.post('/api/portal/github/connect', requireParticipant, async (req, res) => {
  const parsed = ConnectRepoSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid request', details: parsed.error.flatten() });
    return;
  }
  try {
    const enrollmentId = req.participant!.sub;
    const githubService = await import('../services/githubService');
    const connection = await githubService.connectRepo(
      enrollmentId,
      parsed.data.repo_url,
      parsed.data.access_token
    );

    // Best-effort: same pattern as handleOAuthCallback — a webhook/sync
    // failure never fails the connect response, since the repo link itself
    // already succeeded and these can be retried by the daily sync cron.
    const { registerWebhook, syncStudentActivity } = await import('../services/githubIntegrationService');
    await registerWebhook(enrollmentId).catch((err: Error) => {
      console.error(JSON.stringify({ level: 'warn', service: 'backend', event: 'github_webhook_register_failed', outcome: 'failure', error_class: err.constructor.name, context: { message: err.message, enrollment_id: enrollmentId } }));
    });
    await syncStudentActivity(enrollmentId).catch((err: Error) => {
      console.error(JSON.stringify({ level: 'warn', service: 'backend', event: 'github_initial_sync_failed', outcome: 'failure', error_class: err.constructor.name, context: { message: err.message, enrollment_id: enrollmentId } }));
    });

    res.json(connection);
  } catch (err: any) {
    console.error(JSON.stringify({ level: 'error', service: 'backend', event: 'github_connect_repo_failed', outcome: 'failure', error_class: err.constructor?.name ?? 'Error', context: { message: err.message } }));
    res.status(500).json({ error: 'GitHub repository connection failed' });
  }
});

router.get('/api/portal/github/status', requireParticipant, async (req, res) => {
  try {
    const githubService = await import('../services/githubService');
    const status = await githubService.getRepoStatus(req.participant!.sub);
    res.json(status || { connected: false, hasToken: false });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/api/portal/github/check-files', requireParticipant, async (req, res) => {
  try {
    const githubService = await import('../services/githubService');
    const result = await githubService.checkRequiredFiles(
      req.participant!.sub,
      req.body.required_files
    );
    res.json(result);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/api/portal/github/status-report', requireParticipant, async (req, res) => {
  try {
    const githubService = await import('../services/githubService');
    const report = await githubService.generateStatusReport(req.participant!.sub);
    res.json({ report });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// ─── Classroom Week View ──────────────────────────────────────────────────────

import { GetWeekSchema, RevealActivitySchema, StartInterviewSchema, SubmitInterviewSchema } from '../schemas/interviewSchemas';
import {
  CreatePostSchema, ListPostsQuerySchema, TogglePinSchema, PostIdParamSchema,
  CreateCommentSchema, CommentIdParamSchema, MemberIdParamSchema, UpdateProfileSchema,
  ReportPostSchema, LeaderboardQuerySchema, NotificationIdParamSchema,
} from '../schemas/communitySchemas';

router.get('/api/portal/classroom/week/:weekNum', requireParticipant, requireContentEntitlement('classroom'), async (req, res) => {
  const parsed = GetWeekSchema.safeParse(req.params);
  if (!parsed.success) {
    res.status(400).json({ error: 'Week must be 1–12', details: parsed.error.flatten() });
    return;
  }
  try {
    const { getWeekData } = await import('../services/weekVisibilityService');
    const data = await getWeekData(req.participant!.sub, parseInt(parsed.data.weekNum, 10));
    res.json(data);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/api/portal/classroom/week/:weekNum/reveal', requireParticipant, requireContentEntitlement('classroom'), async (req, res) => {
  const weekParsed = GetWeekSchema.safeParse(req.params);
  const bodyParsed = RevealActivitySchema.safeParse(req.body);
  if (!weekParsed.success || !bodyParsed.success) {
    res.status(400).json({ error: 'Invalid request' });
    return;
  }
  try {
    const { revealNextActivity } = await import('../services/weekVisibilityService');
    const result = await revealNextActivity(
      req.participant!.sub,
      parseInt(weekParsed.data.weekNum, 10),
      bodyParsed.data.completed_item
    );
    res.json(result);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/api/portal/interview/start', requireParticipant, async (req, res) => {
  const parsed = StartInterviewSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid request', details: parsed.error.flatten() });
    return;
  }
  try {
    const { startInterview } = await import('../services/interviewService');
    const result = await startInterview(req.participant!.sub, parsed.data.week_number);
    res.json(result);
  } catch (err: any) {
    const status = err.error_class === 'ValidationError' ? 400 : 500;
    res.status(status).json({ error: err.message });
  }
});

router.post('/api/portal/interview/:sessionId/submit', requireParticipant, async (req, res) => {
  const parsed = SubmitInterviewSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid answers', details: parsed.error.flatten() });
    return;
  }
  try {
    const { submitInterview } = await import('../services/interviewService');
    const result = await submitInterview(
      req.params.sessionId as string,
      req.participant!.sub,
      parsed.data.answers
    );
    res.json(result);
  } catch (err: any) {
    const status = err.error_class === 'ValidationError' ? 400 : 500;
    res.status(status).json({ error: err.message });
  }
});

// ─── Community Feed ───────────────────────────────────────────────────────────

function communityErrorStatus(err: any): number {
  switch (err.error_class) {
    case 'ValidationError':
      return 400;
    case 'NotFoundError':
      return 404;
    case 'ForbiddenError':
      return 403;
    default:
      return 500;
  }
}

// Posting rate limits (REQ-C9) — generous enough for normal discussion, tight
// enough to blunt a spam/flood script. Keyed by IP like the v1 limiter
// elsewhere in this repo; per-member limiting would need a keyGenerator
// reading req.participant, which isn't available until after this middleware
// runs in the current chain — IP is the pragmatic v1 choice here too.
const communityPostRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many posts — please slow down' },
});

const communityCommentRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many comments — please slow down' },
});

router.post('/api/portal/community/posts', communityPostRateLimiter, requireParticipant, async (req, res) => {
  const parsed = CreatePostSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid post', details: parsed.error.flatten() });
    return;
  }
  try {
    const { createPost } = await import('../services/communityService');
    const post = await createPost(req.participant!.sub, parsed.data);
    res.status(201).json({ post });
  } catch (err: any) {
    res.status(communityErrorStatus(err)).json({ error: err.message });
  }
});

router.get('/api/portal/community/posts', requireParticipant, async (req, res) => {
  const parsed = ListPostsQuerySchema.safeParse(req.query);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid query', details: parsed.error.flatten() });
    return;
  }
  try {
    const { listPosts } = await import('../services/communityService');
    const { posts, next_cursor } = await listPosts(req.participant!.sub, {
      category: parsed.data.category,
      cursor: parsed.data.cursor,
      limit: parsed.data.limit,
    });

    // A `demo_video` post names a recording in `ritual_meta` and carries no media,
    // because community media is unauthenticated and capped at 8 MB. Resolving the
    // ref here is what turns it from a text post into something the cohort can
    // actually play — it was published, visible, and unplayable until now.
    //
    // PER VIEWER, and deliberately not cached onto the post: the author, a
    // cohort-mate and a stranger are three different answers to the same row, and
    // the ticket is minted for whoever is asking.
    // POST IDS, not the post objects: `toFeedItem` builds an explicit DTO that
    // does not carry `ritual_meta`, so passing the objects resolved nothing and
    // the card silently never rendered. The resolver reads the ref from the
    // database, which no change to this DTO can break.
    const { resolveDemoPlayback } = await import('../services/presentation/demoPostPlayback');
    const demos = await resolveDemoPlayback(
      req.participant!.sub,
      (posts as any[]).map((p) => String(p.id)),
    );

    // Campus v14 B1 (C65): every post says which weekly ritual it answered (postRituals.withRituals, best effort)
    const { withRituals } = await import('../services/community/postRituals');
    res.json({
      posts: await withRituals((posts as any[]).map((p) => (demos[String(p.id)]
        ? { ...p, demo: demos[String(p.id)] }
        : p))),
      next_cursor,
    });
  } catch (err: any) {
    res.status(communityErrorStatus(err)).json({ error: err.message });
  }
});

router.get('/api/portal/community/posts/:postId', requireParticipant, async (req, res) => {
  const paramsParsed = PostIdParamSchema.safeParse(req.params);
  if (!paramsParsed.success) {
    res.status(400).json({ error: 'Invalid post id' });
    return;
  }
  try {
    const { getPostById } = await import('../services/communityService');
    const post = await getPostById(req.participant!.sub, paramsParsed.data.postId);
    res.json({ post });
  } catch (err: any) {
    res.status(communityErrorStatus(err)).json({ error: err.message });
  }
});

router.get('/api/portal/community/leaderboard', requireParticipant, async (req, res) => {
  const parsed = LeaderboardQuerySchema.safeParse(req.query);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid query', details: parsed.error.flatten() });
    return;
  }
  try {
    const { getLeaderboard } = await import('../services/communityLeaderboardService');
    const entries = await getLeaderboard(req.participant!.sub, parsed.data.period);
    res.json({ period: parsed.data.period, entries });
  } catch (err: any) {
    res.status(communityErrorStatus(err)).json({ error: err.message });
  }
});

// Local image upload from the student's computer (Ali feedback 2026-07-20).
// Returns a relative media URL the composer adds to media_urls.
router.post('/api/portal/community/upload', requireParticipant, (req, res) => {
  communityMediaUpload.single('file')(req, res, (err: any) => {
    if (err) { res.status(400).json({ error: err.message }); return; }
    if (!req.file) { res.status(400).json({ error: 'No file uploaded' }); return; }
    // Return the URL WITHOUT the file extension so nginx's `~* \.png$`
    // static-asset location can't hijack it — it must proxy to the backend.
    const id = req.file.filename.replace(/\.[^./]+$/, '');
    res.status(201).json({ url: `/api/portal/community/media/${id}` });
  });
});

// Public serve — extension-less path so nginx proxies it here (an image-ext URL
// would be grabbed by the static-asset location). :id is the opaque UUID; the
// real file (id.ext) is resolved on disk and sendFile sets the content-type.
router.get('/api/portal/community/media/:id', (req, res) => {
  const { id } = req.params;
  if (!/^[a-f0-9-]{36}$/i.test(id)) { res.status(400).end(); return; }
  let file: string | undefined;
  try { file = fs.readdirSync(COMMUNITY_MEDIA_DIR).find((f) => f.startsWith(`${id}.`)); } catch { /* dir missing */ }
  if (!file) { res.status(404).end(); return; }
  res.sendFile(path.join(COMMUNITY_MEDIA_DIR, file));
});

// ── Agent attachments — what a student hands to Cory or Reese ────────────────
// Upload first, then reference the returned id on the chat turn. Splitting it
// this way keeps the chat request small, lets one file be reused across turns,
// and turns "is this yours" into a row lookup instead of a trust decision about
// a request body. Idempotent: the same bytes return the same id.
router.post('/api/portal/agent-attachments', requireParticipant, (req, res) => {
  agentAttachmentUpload.single('file')(req, res, async (err: any) => {
    // Multer's own errors are the student's problem to fix (too big, wrong
    // type), so they come back as 400 with multer's message, not a 500.
    if (err) { res.status(400).json({ error: err.message }); return; }
    if (!req.file) { res.status(400).json({ error: 'No file uploaded' }); return; }
    try {
      const { storeAttachment } = await import('../services/agents/tools/attachmentStore');
      const stored = await storeAttachment(req.participant!.sub, req.file as any);
      res.status(201).json({
        id: stored.id,
        name: stored.filename,
        mime: stored.mime,
        byte_size: stored.byte_size,
        url: `/api/portal/agent-attachments/${stored.id}`,
      });
    } catch (e: any) {
      console.warn(JSON.stringify({
        level: 'warn', service: 'agent_attachments', event: 'store_failed',
        error_class: e?.name || 'Error', message: String(e?.message || e),
      }));
      res.status(500).json({ error: 'Could not save that file. Try again.' });
    }
  });
});

// Serve an attachment image.
//
// Deliberately NOT behind requireParticipant: an <img> tag cannot send an
// Authorization header, so a header-authenticated route can never render a
// thumbnail in page HTML. Authorization travels in a short-lived, viewer-bound
// `?t=` token instead (see attachmentUrlToken.ts) — the server mints one only
// for a viewer it has ALREADY authorized, e.g. after the room-membership check
// in listDmMessages, so the room rule is enforced at mint time rather than
// re-derived here.
//
// "No such id", "bad token", and "file missing" all answer 404, so probing for
// another student's attachments tells you nothing.
router.get('/api/portal/agent-attachments/:id', async (req, res) => {
  const id = String(req.params.id || '');
  if (!/^[a-f0-9-]{36}$/i.test(id)) { res.status(400).end(); return; }
  try {
    const { verifyAttachmentToken } = await import('../services/agents/tools/attachmentUrlToken');
    const viewer = verifyAttachmentToken(String(req.query.t || ''), id);
    if (!viewer) { res.status(404).end(); return; }
    const { loadAttachmentFileById } = await import('../services/agents/tools/attachmentStore');
    const file = await loadAttachmentFileById(id);
    if (!file) { res.status(404).end(); return; }
    // A student's screenshot is not a public asset — never let a CDN or a
    // shared proxy hold a copy that outlives the token.
    res.setHeader('Cache-Control', 'private, max-age=300, no-transform');
    res.setHeader('Content-Type', file.mime);
    // inline: this is the student's own screenshot rendered in their own chat,
    // never a download prompt.
    res.setHeader('Content-Disposition', 'inline');
    res.sendFile(file.path);
  } catch {
    res.status(404).end();
  }
});

router.get('/api/portal/community/calendar', requireParticipant, async (req, res) => {
  try {
    const { getUpcomingEvents } = await import('../services/communityCalendarService');
    const events = await getUpcomingEvents(req.participant!.sub);
    res.json({ events });
  } catch (err: any) {
    res.status(communityErrorStatus(err)).json({ error: err.message });
  }
});

router.get('/api/portal/community/notifications', requireParticipant, async (req, res) => {
  try {
    const { listNotifications } = await import('../services/communityNotificationService');
    const notifications = await listNotifications(req.participant!.sub);
    res.json({ notifications });
  } catch (err: any) {
    res.status(communityErrorStatus(err)).json({ error: err.message });
  }
});

router.get('/api/portal/community/notifications/unread-count', requireParticipant, async (req, res) => {
  try {
    const { unreadNotificationCount } = await import('../services/communityNotificationService');
    res.json({ count: await unreadNotificationCount(req.participant!.sub) });
  } catch (err: any) {
    res.status(communityErrorStatus(err)).json({ error: err.message });
  }
});

router.post('/api/portal/community/notifications/read-all', requireParticipant, async (req, res) => {
  try {
    const { markAllNotificationsRead } = await import('../services/communityNotificationService');
    res.json(await markAllNotificationsRead(req.participant!.sub));
  } catch (err: any) {
    res.status(communityErrorStatus(err)).json({ error: err.message });
  }
});

router.post('/api/portal/community/notifications/:notificationId/read', requireParticipant, async (req, res) => {
  const paramsParsed = NotificationIdParamSchema.safeParse(req.params);
  if (!paramsParsed.success) {
    res.status(400).json({ error: 'Invalid notification id' });
    return;
  }
  try {
    const { markNotificationRead } = await import('../services/communityNotificationService');
    const notification = await markNotificationRead(req.participant!.sub, paramsParsed.data.notificationId);
    res.json({ notification });
  } catch (err: any) {
    res.status(communityErrorStatus(err)).json({ error: err.message });
  }
});

router.patch('/api/portal/community/posts/:postId/pin', requireParticipant, async (req, res) => {
  const paramsParsed = PostIdParamSchema.safeParse(req.params);
  const bodyParsed = TogglePinSchema.safeParse(req.body);
  if (!paramsParsed.success || !bodyParsed.success) {
    res.status(400).json({ error: 'Invalid request' });
    return;
  }
  try {
    const { togglePin } = await import('../services/communityService');
    const post = await togglePin(req.participant!.sub, paramsParsed.data.postId, bodyParsed.data);
    res.json({ post });
  } catch (err: any) {
    res.status(communityErrorStatus(err)).json({ error: err.message });
  }
});

router.post('/api/portal/community/posts/:postId/comments', communityCommentRateLimiter, requireParticipant, async (req, res) => {
  const paramsParsed = PostIdParamSchema.safeParse(req.params);
  const bodyParsed = CreateCommentSchema.safeParse(req.body);
  if (!paramsParsed.success || !bodyParsed.success) {
    // the schema's own words (e.g. "Replies need at least 5 words...") so the reply box can say why; never the input back
    const reason = !bodyParsed.success ? bodyParsed.error.issues[0]?.message : undefined;
    res.status(400).json({ error: reason || 'Invalid comment' });
    return;
  }
  try {
    const { createComment } = await import('../services/communityService');
    const comment = await createComment(req.participant!.sub, paramsParsed.data.postId, bodyParsed.data);
    res.status(201).json({ comment });
  } catch (err: any) {
    res.status(communityErrorStatus(err)).json({ error: err.message });
  }
});

router.get('/api/portal/community/posts/:postId/comments', requireParticipant, async (req, res) => {
  const paramsParsed = PostIdParamSchema.safeParse(req.params);
  if (!paramsParsed.success) {
    res.status(400).json({ error: 'Invalid post id' });
    return;
  }
  try {
    const { listComments } = await import('../services/communityService');
    const comments = await listComments(req.participant!.sub, paramsParsed.data.postId);
    res.json({ comments });
  } catch (err: any) {
    res.status(communityErrorStatus(err)).json({ error: err.message });
  }
});

router.post('/api/portal/community/posts/:postId/like', requireParticipant, async (req, res) => {
  const paramsParsed = PostIdParamSchema.safeParse(req.params);
  if (!paramsParsed.success) {
    res.status(400).json({ error: 'Invalid post id' });
    return;
  }
  try {
    const { toggleLike } = await import('../services/communityService');
    const result = await toggleLike(req.participant!.sub, 'post', paramsParsed.data.postId);
    res.json(result);
  } catch (err: any) {
    res.status(communityErrorStatus(err)).json({ error: err.message });
  }
});

router.post('/api/portal/community/comments/:commentId/like', requireParticipant, async (req, res) => {
  const paramsParsed = CommentIdParamSchema.safeParse(req.params);
  if (!paramsParsed.success) {
    res.status(400).json({ error: 'Invalid comment id' });
    return;
  }
  try {
    const { toggleLike } = await import('../services/communityService');
    const result = await toggleLike(req.participant!.sub, 'comment', paramsParsed.data.commentId);
    res.json(result);
  } catch (err: any) {
    res.status(communityErrorStatus(err)).json({ error: err.message });
  }
});

// Per-card student comments (Runtime workspace) — newest first. Registered here
// (after the community limiters are defined) so the shared rate limiter is in scope.
router.get('/api/portal/classroom/cards/:cardId/comments', requireParticipant, handleListCardComments);
router.post('/api/portal/classroom/cards/:cardId/comments', communityCommentRateLimiter, requireParticipant, handleCreateCardComment);

// Community Organizer / Admin / Owner only (Ali 2026-08-05) — delete-any
// controls in the Belong feed. Regular members cannot delete even their own
// post/comment yet (out of scope); the service layer 403s anyone whose
// mgmt_role isn't in COMMUNITY_MODERATOR_ROLES.
router.delete('/api/portal/community/posts/:postId', requireParticipant, async (req, res) => {
  const paramsParsed = PostIdParamSchema.safeParse(req.params);
  if (!paramsParsed.success) {
    res.status(400).json({ error: 'Invalid post id' });
    return;
  }
  try {
    const { removePostAsModerator } = await import('../services/communityService');
    const result = await removePostAsModerator(req.participant!.sub, paramsParsed.data.postId);
    res.json(result);
  } catch (err: any) {
    res.status(communityErrorStatus(err)).json({ error: err.message });
  }
});

router.delete('/api/portal/community/comments/:commentId', requireParticipant, async (req, res) => {
  const paramsParsed = CommentIdParamSchema.safeParse(req.params);
  if (!paramsParsed.success) {
    res.status(400).json({ error: 'Invalid comment id' });
    return;
  }
  try {
    const { removeCommentAsModerator } = await import('../services/communityService');
    const result = await removeCommentAsModerator(req.participant!.sub, paramsParsed.data.commentId);
    res.json(result);
  } catch (err: any) {
    res.status(communityErrorStatus(err)).json({ error: err.message });
  }
});

router.post('/api/portal/community/posts/:postId/report', requireParticipant, async (req, res) => {
  const paramsParsed = PostIdParamSchema.safeParse(req.params);
  const bodyParsed = ReportPostSchema.safeParse(req.body);
  if (!paramsParsed.success || !bodyParsed.success) {
    res.status(400).json({ error: 'Invalid request' });
    return;
  }
  try {
    const { reportPost } = await import('../services/communityService');
    const result = await reportPost(req.participant!.sub, paramsParsed.data.postId, bodyParsed.data.reason);
    res.status(201).json(result);
  } catch (err: any) {
    res.status(communityErrorStatus(err)).json({ error: err.message });
  }
});

// Specific literal routes ('me', bare directory) are registered before the
// generic ':memberId' route so Express matches them first.
router.get('/api/portal/community/members/me', requireParticipant, async (req, res) => {
  try {
    const { getMyProfile } = await import('../services/communityService');
    const profile = await getMyProfile(req.participant!.sub);
    res.json({ profile });
  } catch (err: any) {
    res.status(communityErrorStatus(err)).json({ error: err.message });
  }
});

router.patch('/api/portal/community/members/me', requireParticipant, async (req, res) => {
  const parsed = UpdateProfileSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid profile update', details: parsed.error.flatten() });
    return;
  }
  try {
    const { updateMyProfile } = await import('../services/communityService');
    const profile = await updateMyProfile(req.participant!.sub, parsed.data);
    res.json({ profile });
  } catch (err: any) {
    res.status(communityErrorStatus(err)).json({ error: err.message });
  }
});

router.get('/api/portal/community/members', requireParticipant, async (req, res) => {
  try {
    const { listMembers, isMemberRole } = await import('../services/communityService');
    // Safe integer parse — reject NaN/blank so a bad ?minLevel= never filters
    // everyone out (typeof NaN === 'number' would slip past the service guard).
    const num = (v: unknown): number | undefined => {
      if (typeof v !== 'string' || v.trim() === '') return undefined;
      const n = Number(v);
      return Number.isFinite(n) ? n : undefined;
    };
    const { search, role, minLevel, limit, offset } = req.query;
    const page = await listMembers(req.participant!.sub, {
      search: typeof search === 'string' ? search : undefined,
      role: typeof role === 'string' && isMemberRole(role) ? role : undefined,
      minLevel: num(minLevel),
      limit: num(limit),
      offset: num(offset),
    });
    // `members` preserved for existing callers; `total`/`has_more` are new.
    res.json(page);
  } catch (err: any) {
    res.status(communityErrorStatus(err)).json({ error: err.message });
  }
});

router.post('/api/portal/community/presence/ping', requireParticipant, async (req, res) => {
  try {
    const { touchPresence } = await import('../services/communityService');
    const result = await touchPresence(req.participant!.sub);
    res.json(result);
  } catch (err: any) {
    res.status(communityErrorStatus(err)).json({ error: err.message });
  }
});

// Cohort presence for the portal right-rail "Contacts" panel (PortalShell).
router.get('/api/portal/cohort/presence', requireParticipant, async (req, res) => {
  try {
    const { getCohortPresence } = await import('../services/cohortPresenceService');
    const contacts = await getCohortPresence(req.participant!.sub, req.participant!.cohort_id);
    res.json({ contacts });
  } catch (err: any) {
    res.status(communityErrorStatus(err)).json({ error: err.message });
  }
});

// Role-aware "People" panel for the right rail (flag-gated; default OFF). Flag OFF
// returns { enabled:false } and the rail falls back to GET /api/portal/cohort/presence,
// so merging/deploying changes nothing until PEOPLE_PANEL_ROLES_ENABLED=true. Flag ON
// returns { enabled:true, ...panel } — staff get cross-cohort presence + classes +
// businesses; students get their class + recently-active people outside it.
router.get('/api/portal/people/panel', requireParticipant, async (req, res) => {
  try {
    if (!env.peoplePanelRolesEnabled) { res.json({ enabled: false }); return; }
    const { getPeoplePanel } = await import('../services/peoplePanelService');
    const panel = await getPeoplePanel(req.participant!.sub, req.participant!.cohort_id);
    res.json({ enabled: true, ...panel });
  } catch (err: any) {
    res.status(communityErrorStatus(err)).json({ error: err.message });
  }
});

// Friends — send a request / respond to one. Idempotent, cohort-scoped. The
// caller's friendship status toward each cohort-mate rides on /cohort/presence
// (friendshipStatus), so the rail needs no separate list endpoint.
router.post('/api/portal/friends/request', requireParticipant, async (req, res) => {
  const parsed = z.object({ targetId: z.string().uuid() }).safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: 'Invalid targetId' }); return; }
  try {
    const { sendFriendRequest } = await import('../services/friendshipService');
    const result = await sendFriendRequest(req.participant!.sub, parsed.data.targetId);
    res.json(result);
  } catch (err: any) {
    if (err?.name === 'FriendRequestError') { res.status(400).json({ error: err.message }); return; }
    res.status(500).json({ error: 'Could not send friend request' });
  }
});

router.post('/api/portal/friends/respond', requireParticipant, async (req, res) => {
  const parsed = z.object({ requesterId: z.string().uuid(), accept: z.boolean() }).safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: 'Invalid request body' }); return; }
  try {
    const { respondToRequest } = await import('../services/friendshipService');
    const result = await respondToRequest(req.participant!.sub, parsed.data.requesterId, parsed.data.accept);
    res.json(result);
  } catch (err: any) {
    if (err?.name === 'FriendRequestError') { res.status(400).json({ error: err.message }); return; }
    res.status(500).json({ error: 'Could not respond to friend request' });
  }
});

// Direct messages — 1:1 chat modelled as a 2-person private room (room_type
// 'dm'), reusing the persisted RoomMessage layer. Not flag-gated. Cohort-scoped.
router.post('/api/portal/dm/open', requireParticipant, async (req, res) => {
  const parsed = z.object({ otherId: z.string().uuid() }).safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: 'Invalid recipient' }); return; }
  try {
    const { openDm } = await import('../services/communityRooms/dmService');
    const result = await openDm(req.participant!.sub, parsed.data.otherId, req.participant!.cohort_id);
    res.json(result);
  } catch (err: any) {
    if (err?.name === 'DmError') { res.status(400).json({ error: err.message }); return; }
    res.status(communityErrorStatus(err)).json({ error: err.message });
  }
});

router.get('/api/portal/dm/:roomId/messages', requireParticipant, async (req, res) => {
  const parsed = z.object({ roomId: z.string().uuid() }).safeParse(req.params);
  if (!parsed.success) { res.status(400).json({ error: 'Invalid conversation' }); return; }
  try {
    const { listDmMessages } = await import('../services/communityRooms/dmService');
    const ctx = { enrollmentId: req.participant!.sub, cohortId: req.participant!.cohort_id, isAdmin: false };
    const since = typeof req.query.since === 'string' ? req.query.since : undefined;
    const result = await listDmMessages(ctx, parsed.data.roomId, since);
    res.json(result);
  } catch (err: any) {
    if (err?.name === 'DmError') { res.status(400).json({ error: err.message }); return; }
    res.status(communityErrorStatus(err)).json({ error: err.message });
  }
});

router.post('/api/portal/dm/:roomId/send', requireParticipant, async (req, res) => {
  const params = z.object({ roomId: z.string().uuid() }).safeParse(req.params);
  // Content may be empty ONLY when something is attached — sending a
  // screenshot with no caption is a normal thing to do in a DM, and the
  // refinement keeps a genuinely empty message rejected as before.
  const body = z.object({
    content: z.string().max(4000).default(''),
    attachments: attachmentsSchema,
  }).refine(
    (b) => b.content.trim().length > 0 || (b.attachments?.length ?? 0) > 0,
    { message: 'Message is empty' },
  ).safeParse(req.body);
  if (!params.success || !body.success) { res.status(400).json({ error: 'Invalid message' }); return; }
  try {
    const { sendDmMessage } = await import('../services/communityRooms/dmService');
    const ctx = { enrollmentId: req.participant!.sub, cohortId: req.participant!.cohort_id, isAdmin: false };
    // RoomMessage.content is NOT NULL and postMessage rejects blank content for
    // every caller. Rather than loosening that for everyone, an attachment-only
    // message gets a short stand-in that also reads correctly in a transcript.
    const content = body.data.content.trim() || '(attached a file)';
    const message = await sendDmMessage(ctx, params.data.roomId, content, body.data.attachments || []);
    res.status(201).json({ message });
  } catch (err: any) {
    if (err?.name === 'DmError') { res.status(400).json({ error: err.message }); return; }
    res.status(communityErrorStatus(err)).json({ error: err.message });
  }
});

// Messages inbox — my DM conversations (+ unread) and a read receipt.
router.get('/api/portal/dm/conversations', requireParticipant, async (req, res) => {
  try {
    const { listConversations } = await import('../services/communityRooms/dmService');
    const conversations = await listConversations(req.participant!.sub);
    res.json({ conversations });
  } catch (err: any) {
    res.status(communityErrorStatus(err)).json({ error: err.message });
  }
});

router.post('/api/portal/dm/:roomId/read', requireParticipant, async (req, res) => {
  const parsed = z.object({ roomId: z.string().uuid() }).safeParse(req.params);
  if (!parsed.success) { res.status(400).json({ error: 'Invalid conversation' }); return; }
  try {
    const { markDmRead } = await import('../services/communityRooms/dmService');
    await markDmRead(req.participant!.sub, parsed.data.roomId);
    res.json({ ok: true });
  } catch (err: any) {
    if (err?.name === 'DmError') { res.status(400).json({ error: err.message }); return; }
    res.status(communityErrorStatus(err)).json({ error: err.message });
  }
});

router.get('/api/portal/community/members/:memberId', requireParticipant, async (req, res) => {
  const paramsParsed = MemberIdParamSchema.safeParse(req.params);
  if (!paramsParsed.success) {
    res.status(400).json({ error: 'Invalid member id' });
    return;
  }
  try {
    const { getMemberProfileById } = await import('../services/communityService');
    const profile = await getMemberProfileById(req.participant!.sub, paramsParsed.data.memberId);
    res.json({ profile });
  } catch (err: any) {
    res.status(communityErrorStatus(err)).json({ error: err.message });
  }
});

// ── Management-portal bridge (employees only) ────────────────────────────────
// Lets a staff member with a mgmt role open the admin portal from inside their
// student session — no separate credentials.
router.get('/api/portal/mgmt/status', requireParticipant, async (req, res) => {
  try {
    const { getMgmtStatus } = await import('../services/access/mgmtBridgeService');
    res.json(await getMgmtStatus(req.participant!.sub));
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});
router.post('/api/portal/mgmt/enter', requireParticipant, async (req, res) => {
  try {
    const { mintMgmtAdminToken } = await import('../services/access/mgmtBridgeService');
    const minted = await mintMgmtAdminToken(req.participant!.sub);
    if (!minted) { res.status(403).json({ error: 'Not a management user' }); return; }
    res.json(minted);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

export default router;
