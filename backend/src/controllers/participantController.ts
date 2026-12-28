import { Request, Response, NextFunction } from 'express';
import {
  requestMagicLink, verifyMagicLink, getParticipantProfile,
  getParticipantDashboard, getParticipantSessions, getParticipantSessionDetail,
  getParticipantSubmissions, createParticipantSubmission, uploadParticipantSubmission,
  getParticipantProgress, getNextLiveSession,
} from '../services/participantService';
import { recordSignInLinkUse, recordSignInLinkInvalid } from '../services/signInLinkEvents';
import { joinLiveSession, leaveMeetingSession } from '../services/liveSessionAttendanceService';
import { createFreeAccount } from '../services/freeSignupService';
import { emailSignInLinkInstead } from '../services/signup/existingAccountSignIn';
import { portalFreeSignupSchema } from '../schemas/enrollmentSchema';
import { getPointsSummary } from '../services/pointsService';
import { getBandForEnrollment } from '../services/progression/progressionService';
import { resolveBuildEntitlement } from '../middlewares/requireBuildEntitlement';
import { env } from '../config/env';
import { getStreak, claimStreak } from '../services/streakService';
import { getPointsDrilldown } from '../services/pointsDrilldownService';
import { getSubscription, startCheckout, cancelSubscription, confirmCheckout } from '../services/subscriptionService';
import { getEnrollmentView, selectCohort, SelectCohortReason } from '../services/portalEnrollmentService';
import { z } from 'zod';
import { correlationIdFrom } from '../services/synapseConnect/connectLog';
import type { SubscriptionPlan } from '../models/Subscription';
import { getOnboardingSchedule, rsvpToOpenHouse } from '../services/openHouseService';
import { isFreePreviewTier, resolveContentPageAccess } from '../services/access/contentEntitlement';
import { hasFirstWin, hasCompletedAnyCard } from '../services/explorerFirstWin';
import { getUpcomingPublicEvents, annotateRegistration } from '../services/publicEventsService';
import { getPortalHubEvents, mergeCards } from '../services/commsHub/portalHubEvents';
import { Enrollment } from '../models';
import { ingestBackground, getOnboardingProfile } from '../services/resumeIngestService';
import { submitReferrals } from '../services/friendReferralService';
import { getCheckinInfo } from '../services/sessionKitService';

// PUBLIC (no auth): minimal, non-sensitive info for the pre-login check-in
// landing page a student reaches by scanning the Class Kit QR. Shows which
// class they are about to check in to; the meeting link is NOT returned here
// (revealed only after login + check-in). 404 if the session does not exist.
export async function handleGetCheckinInfo(req: Request, res: Response, next: NextFunction) {
  try {
    const info = await getCheckinInfo(req.params.id as string);
    if (!info) return res.status(404).json({ error: 'Session not found' });
    res.json(info);
  } catch (err) { next(err); }
}

/**
 * L7.2 — what the persistent session link should show right now.
 *
 * PUBLIC, like its sibling check-in endpoint: a viewer scans a printed QR before signing in,
 * and meeting a 401 there reads as "this link is broken".
 *
 * Deliberately minimal: the moment and, when there is one, somewhere to go. NOT the occurrence
 * id, the title, or anything about who may watch — a private broadcast's existence should not
 * be enumerable from an unauthenticated endpoint.
 */
export async function handleGetSessionMoment(req: Request, res: Response, next: NextFunction) {
  try {
    const { resolveSessionMoment } = await import('../services/broadcast/broadcastSessionLinks');
    const result = await resolveSessionMoment(req.params.id as string);
    res.json({ moment: result.moment, watch_url: result.watchUrl });
  } catch (err) { next(err); }
}

export async function handleIngestBackground(req: Request, res: Response, next: NextFunction) {
  try {
    const { resume_text, linkedin_url } = req.body || {};
    const result = await ingestBackground(req.participant!.sub, {
      resumeText: typeof resume_text === 'string' ? resume_text : undefined,
      linkedinUrl: typeof linkedin_url === 'string' ? linkedin_url : undefined,
    });
    if (!result.ok) return res.status(400).json({ error: 'Provide resume_text and/or linkedin_url' });
    res.json(result);
  } catch (err) { next(err); }
}

export async function handleGetOnboardingProfile(req: Request, res: Response, next: NextFunction) {
  try {
    const profile = await getOnboardingProfile(req.participant!.sub);
    res.json(profile);
  } catch (err) { next(err); }
}

const SubmitReferralsSchema = z.object({
  friends: z.array(z.object({
    name: z.string().trim().min(1, 'name is required').max(200),
    email: z.string().trim().email('a valid email is required').max(320),
  })).min(1, 'add at least one friend').max(20, 'add at most 20 friends at a time'),
});

export async function handleSubmitReferrals(req: Request, res: Response, next: NextFunction) {
  try {
    const parsed = SubmitReferralsSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid friends list' });
    }
    const result = await submitReferrals(req.participant!.sub, parsed.data.friends);
    res.json(result);
  } catch (err) { next(err); }
}

export async function handleGetPoints(req: Request, res: Response, next: NextFunction) {
  try {
    const enrollmentId = req.participant!.sub;
    const summary = await getPointsSummary(enrollmentId);
    // Additive: attach the canonical 5-band identity + the runtime UI flag so the
    // HUD can switch to the band ladder without a rebuild. Existing fields (total,
    // events) are untouched; unknown fields are ignored by legacy clients, and the
    // frontend only reads `band` when `fiveBandUiEnabled` is true.
    // `buildEntitled` tells the HUD and the Points page whether this person is
    // already IN the program. A capped-by-points learner who is entitled is told
    // to ship a build; only a confirmed free Explorer is invited to join. Fails
    // open to true inside resolveBuildEntitlement, so a lookup hiccup can never
    // show a paying student the join prompt.
    const [band, entitlement] = await Promise.all([
      getBandForEnrollment(enrollmentId, summary.total),
      resolveBuildEntitlement(enrollmentId),
    ]);
    res.json({ ...summary, band, buildEntitled: entitlement.entitled, fiveBandUiEnabled: env.fiveBandUiEnabled });
  } catch (err) { next(err); }
}

export async function handleGetPointsDrilldown(req: Request, res: Response, next: NextFunction) {
  try {
    const drilldown = await getPointsDrilldown(req.participant!.sub);
    res.json(drilldown);
  } catch (err) { next(err); }
}

export async function handleGetSubscription(req: Request, res: Response, next: NextFunction) {
  try {
    const view = await getSubscription(req.participant!.sub);
    res.json(view);
  } catch (err) { next(err); }
}

export async function handleStartSubscriptionCheckout(req: Request, res: Response, next: NextFunction) {
  try {
    const plan = String(req.body?.plan || '') as SubscriptionPlan;
    if (plan !== 'annual' && plan !== 'monthly') {
      return res.status(400).json({ error: 'plan must be "annual" or "monthly"' });
    }
    // Optional offer code. Only 'transition' (Dec 2026 platform transition) is known; anything else is ignored.
    const offer = req.body?.offer === 'transition' ? 'transition' : null;
    const result = await startCheckout(req.participant!.sub, plan, Date.now(), { offer });
    if (result.ok) return res.json({ payment_link: result.payment_link, plan: result.plan, amount: result.amount, full_amount: result.full_amount, applied_credit: result.applied_credit, surcharge: result.surcharge });
    // payments_unavailable: PaySimple is blocked/down. 503 tells the client it is temporary and not their fault.
    const status = result.reason === 'billing_unconfigured' || result.reason === 'payments_unavailable' ? 503
      : result.reason === 'already_subscribed' ? 409
      : result.reason === 'enrollment_not_found' ? 404
      : result.reason === 'unknown_plan' ? 400 : 502;
    return res.status(status).json({ error: result.reason, message: result.message });
  } catch (err) { next(err); }
}

export async function handleConfirmCheckout(req: Request, res: Response, next: NextFunction) {
  try {
    const result = await confirmCheckout(req.participant!.sub);
    res.json(result);
  } catch (err) { next(err); }
}

export async function handleCancelSubscription(req: Request, res: Response, next: NextFunction) {
  try {
    const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim() : '';
    if (!reason) return res.status(400).json({ error: 'A cancellation reason is required' });
    const result = await cancelSubscription(req.participant!.sub, reason);
    if (!result.ok) return res.status(409).json({ error: result.reason });
    res.json(result);
  } catch (err) { next(err); }
}

// ─── Enrollment (class-date selection) — enrolling reserves a spot; paying locks it ───

const SelectCohortSchema = z.object({ cohort_id: z.string().uuid('cohort_id must be a UUID') });

const SELECT_COHORT_STATUS: Record<SelectCohortReason, number> = {
  enrollment_not_found: 404,
  cohort_not_found: 404,
  cohort_closed: 400,
  cohort_not_selectable: 400,
  cohort_started: 400,
  locked_after_payment: 409,
};

export async function handleGetEnrollment(req: Request, res: Response, next: NextFunction) {
  try {
    const view = await getEnrollmentView(req.participant!.sub);
    if (!view) return res.status(404).json({ error: 'Enrollment not found' });
    res.json(view);
  } catch (err) { next(err); }
}

export async function handleSelectEnrollmentCohort(req: Request, res: Response, next: NextFunction) {
  try {
    const parsed = SelectCohortSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'cohort_id is required' });
    }
    const result = await selectCohort(req.participant!.sub, parsed.data.cohort_id);
    if (!result.ok) return res.status(SELECT_COHORT_STATUS[result.reason]).json({ error: result.reason });
    res.json(result);
  } catch (err) { next(err); }
}

export async function handleGetStreak(req: Request, res: Response, next: NextFunction) {
  try {
    const streak = await getStreak(req.participant!.sub);
    res.json(streak);
  } catch (err) { next(err); }
}

export async function handleClaimStreak(req: Request, res: Response, next: NextFunction) {
  try {
    const result = await claimStreak(req.participant!.sub);
    res.json(result);
  } catch (err) { next(err); }
}

export async function handleGetOnboardingSchedule(req: Request, res: Response, next: NextFunction) {
  try {
    const enrollmentId = req.participant!.sub;
    const [schedule, isExplorer, pageAccess, firstWin, anyCardCompleted] = await Promise.all([
      getOnboardingSchedule(enrollmentId),
      // Free-preview status drives the enroll/pay conversion funnel on the portal
      // (Today). Single source of truth = contentEntitlement.isFreePreviewTier
      // (payment-keyed when CONTENT_PAID_GATE_ENABLED, else legacy explorer-only).
      isFreePreviewTier(enrollmentId),
      // Page-level paywall signals (<PageGate>, the nav lock badge) — a SEPARATE,
      // independently-flagged predicate from is_explorer above; see
      // contentEntitlement.resolveContentPageAccess.
      resolveContentPageAccess(enrollmentId),
      // C91: has the learner finished a first lesson? Holds the enroll ask until they have. null = unknown (old behavior).
      hasFirstWin(enrollmentId),
      // C115: any completed card, points or not; with first_win it decides whether a non-Explorer signs in to the first lesson.
      hasCompletedAnyCard(enrollmentId),
    ]);
    res.json({ ...schedule, is_explorer: isExplorer, is_staff: pageAccess.isStaff, has_full_access: pageAccess.hasFullAccess, first_win: firstWin, any_card_completed: anyCardCompleted });
  } catch (err) { next(err); }
}

export async function handleGetPublicEvents(req: Request, res: Response, next: NextFunction) {
  try {
    const raw = parseInt(String(req.query.days ?? ''), 10);
    const days = Number.isFinite(raw) ? Math.min(90, Math.max(1, raw)) : 30;
    const enrollment = await Enrollment.findByPk(req.participant!.sub);
    // CH2.3: CCPP (Eventbrite) and the Communications Hub are independent sources. Either may fail
    // without taking the page down; both failing is the only case that errors, as before.
    const [ccpp, hub] = await Promise.allSettled([
      // `shared` comes from the cross-viewer cache; is_registered is per person,
      // so it is layered on here rather than baked into the cached objects.
      getUpcomingPublicEvents(days).then((shared) => annotateRegistration(shared, (enrollment as any)?.email ?? null)),
      getPortalHubEvents((enrollment as any)?.cohort_id ?? null, days),
    ]);
    if (ccpp.status === 'rejected' && hub.status === 'rejected') throw ccpp.reason;
    for (const [source, r] of [['ccpp', ccpp], ['comms_hub', hub]] as const) {
      if (r.status === 'rejected') {
        console.warn(JSON.stringify({ level: 'warn', service: 'backend', event: 'portal_events_source_failed', outcome: 'failure',
          error_class: (r.reason as Error)?.name ?? 'UnknownError', context: { source } }));
      }
    }
    const events = mergeCards(ccpp.status === 'fulfilled' ? ccpp.value : [], hub.status === 'fulfilled' ? hub.value : []);
    res.json({ events, window_days: days });
  } catch (err) { next(err); }
}

export async function handleRsvpOpenHouse(req: Request, res: Response, next: NextFunction) {
  try {
    const result = await rsvpToOpenHouse(req.participant!.sub, String(req.params.id));
    if (!result.ok) return res.status(404).json({ error: 'Open house not found' });
    res.json(result);
  } catch (err) { next(err); }
}

export async function handleFreeSignup(req: Request, res: Response, next: NextFunction) {
  try {
    // Phase 2 T204: a Zod schema replaces two hand-rolled `if` checks. This route
    // is UNAUTHENTICATED and now accepts caller-supplied URLs, UTM values and a
    // visitor id, which is exactly when CLAUDE.md's Contract Enforcement Layer
    // applies rather than being a formality.
    //
    // The two original error strings are preserved, and so is every body the old
    // code rejected. The endpoint is NARROWER in four named ways — over-long name,
    // over-long email, unexpected key, non-string/non-number name — all four
    // enumerated in the schema and asserted in `freeSignupAcquisition.test.ts`.
    // It is NOT "no change", which is what the first draft of this task claimed.
    const parsed = portalFreeSignupSchema.safeParse(req.body || {});
    if (!parsed.success) {
      // Zod v4: `.issues`, not `.errors`.
      return res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid signup' });
    }
    // `marketing_opt_in` is pulled OUT of the rest rather than riding along in
    // `acquisition`. Everything in `acquisition` is written to `Lead` columns, and
    // consent is not a Lead column - it is its own record with its own evidence. If
    // it were left in the spread, Sequelize would silently drop it and the consent
    // would be lost with nothing reporting it, which is the failure mode this whole
    // change exists to end.
    // `phone_consent` is pulled OUT of the rest deliberately: everything left in `acquisition` is
    // written to a Lead column by `captureGuestAsLead`, and consent is not one. Leaving it in that
    // object would have Sequelize silently drop it. `phone` IS a column, but it travels with the
    // consent it depends on rather than as acquisition evidence.
    // `social_proof_opt_in` comes out of the spread for the SAME reason the two consents above
    // do, but not for the same cause. It IS a Lead column, so Sequelize would not drop it - it
    // would write it, from an object whose every other key is acquisition evidence. Permission to
    // be named on a public page is not evidence of where somebody came from, and the next person
    // adding a field to `acquisition` should not have to notice that one of them is a consent.
    const {
      full_name, email, marketing_opt_in, phone, phone_consent, social_proof_opt_in,
      ...acquisition
    } = parsed.data;

    // 'learner': this is the public free-AI signup, so the account joins the
    // Explorer programme and is visible to Explorer Growth from the moment it
    // exists. Before this argument existed, accounts created here carried
    // `tier: 'guest'` and no `enrollment_type`, which made them free AI learners
    // the growth engine could not see.
    //
    // `sourceSlug: 'training'` is the DOOR's claim about itself, and it belongs
    // here rather than inside the shared service. `createFreeAccount` has five
    // callers and only this one is the AI-learning funnel; defaulting the slug in
    // the service would stamp org invites and invited teammates as training leads,
    // which is the same conscription the required `programme` argument exists to
    // prevent. A caller-supplied `source_id` still wins over this.
    const result = await createFreeAccount({
      full_name,
      email,
      programme: 'learner',
      acquisition,
      marketingOptIn: marketing_opt_in,
      phone,
      phoneConsent: phone_consent === true,
      // `=== true` so an absent field is a plain `false` rather than `undefined`. The column is
      // `NOT NULL`, and the two must not be allowed to mean different things on the way in.
      socialProofOptIn: social_proof_opt_in === true,
      sourceSlug: 'training',
      requestMeta: {
        ipAddress: req.ip ?? null,
        userAgent: typeof req.get === 'function' ? req.get('user-agent') ?? null : null,
      },
    });
    // C103: an existing account gets a sign-in link, never a session.
    if (!result.jwt) return res.status(200).json(await emailSignInLinkInstead(email));
    res.status(result.created ? 201 : 200).json(result);
  } catch (err) { next(err); }
}

// `next` is the optional post-login destination (the QR check-in page). It is
// accepted loosely here and sanitized in requestMagicLink via safeNextPath —
// a malformed value must degrade to "no redirect", never 400 the sign-in.
const RequestMagicLinkSchema = z.object({
  email: z.string().trim().min(1, 'Email is required').max(320),
  next: z.string().max(512).optional(),
});

export async function handleRequestMagicLink(req: Request, res: Response, next: NextFunction) {
  try {
    const parsed = RequestMagicLinkSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Email is required' });
    const result = await requestMagicLink(parsed.data.email, parsed.data.next);
    res.json(result);
  } catch (err) { next(err); }
}

/**
 * GET /api/portal/verify?token= and (SC8.3a) POST /api/portal/verify { token } share this body, so the sign-in counting
 * below applies to both. The portal page now POSTs from a "Sign in" button: an email scanner that opens the page spends
 * nothing. GET stays for pages loaded before the deploy. Either one spends the link (it works once).
 */
const VerifyTokenSchema = z.object({ token: z.string().min(1).max(200) });

export async function handleVerifyMagicLink(req: Request, res: Response, next: NextFunction) {
  try {
    // POST reads the body, GET the query; anything but one non-empty string (missing, a number, an array) is a 400.
    const parsed = VerifyTokenSchema.safeParse(req.method === 'POST' ? req.body ?? {} : req.query);
    if (!parsed.success) return res.status(400).json({ error: 'Token is required' });
    const { token } = parsed.data;
    // NF-6: one structured line per verify, carrying the caller's X-Correlation-ID (or a minted one). Never the token.
    const correlationId = correlationIdFrom(req.header('x-correlation-id'));
    res.setHeader('X-Correlation-ID', correlationId);
    const started = Date.now();
    const logVerify = (outcome: 'success' | 'failure', context: Record<string, unknown>, errorClass?: string) => {
      const line = JSON.stringify({
        timestamp: new Date().toISOString(), level: outcome === 'success' ? 'info' : 'warn', service: 'backend', event: 'portal_sign_in_link_verify',
        correlation_id: correlationId, duration_ms: Date.now() - started, outcome, ...(errorClass ? { error_class: errorClass } : {}),
        context: { method: req.method, ...context },
      });
      if (outcome === 'success') console.log(line); else console.warn(line);
    };
    const result = await verifyMagicLink(token).catch((err: Error) => { logVerify('failure', {}, err?.name || 'UnknownError'); throw err; });
    // C106: count the link's use (or failure) on the server. Never throws, so the response below is unchanged.
    if (!result) {
      await recordSignInLinkInvalid();
      logVerify('failure', {}, 'SignInLinkUsedOrEnded');
      return res.status(401).json({ error: 'This link has been used or has ended. Send me a new one.' });
    }
    await recordSignInLinkUse(result.enrollment.id);
    logVerify('success', { enrollment_id: result.enrollment.id });
    res.json(result);
  } catch (err) { next(err); }
}

export async function handleGetProfile(req: Request, res: Response, next: NextFunction) {
  try {
    const profile = await getParticipantProfile(req.participant!.sub);
    if (!profile) return res.status(404).json({ error: 'Enrollment not found' });
    res.json({ profile });
  } catch (err) { next(err); }
}

export async function handleGetDashboard(req: Request, res: Response, next: NextFunction) {
  try {
    const dashboard = await getParticipantDashboard(req.participant!.sub);
    if (!dashboard) return res.status(404).json({ error: 'Enrollment not found' });
    res.json(dashboard);
  } catch (err) { next(err); }
}

export async function handleGetSessions(req: Request, res: Response, next: NextFunction) {
  try {
    const sessions = await getParticipantSessions(req.participant!.sub, req.participant!.cohort_id);
    res.json({ sessions });
  } catch (err) { next(err); }
}

// Lean payload for the Today "Next live class" card (live_sessions-backed).
export async function handleGetNextSession(req: Request, res: Response, next: NextFunction) {
  try {
    const result = await getNextLiveSession(req.participant!.cohort_id);
    res.json(result);
  } catch (err) { next(err); }
}

// Student joined a live session — record attendance + award credit once.
// `source` distinguishes the QR/classroom check-in from the portal's Join
// Meeting click, purely for the instructor deck's presence ticker copy
// ("entering the classroom" vs "entering the Virtual Building") — it has no
// effect on attendance credit, which treats both the same.
export async function handleJoinSession(req: Request, res: Response, next: NextFunction) {
  try {
    const source = req.body?.source === 'meet' ? 'meet' : 'classroom';
    const result = await joinLiveSession(
      req.participant!.sub, req.params.id as string, req.participant!.cohort_id, new Date(), source
    );
    if (!result) return res.status(404).json({ error: 'Session not found or not joinable' });
    res.json(result);
  } catch (err) { next(err); }
}

// Best-effort "left the Meet tab" signal (page-unload beacon from the portal).
// Never 404s on a stale/already-ended session — the beacon may arrive late.
export async function handleLeaveMeeting(req: Request, res: Response, next: NextFunction) {
  try {
    const ok = await leaveMeetingSession(req.participant!.sub, req.params.id as string, req.participant!.cohort_id);
    res.json({ success: ok });
  } catch (err) { next(err); }
}

export async function handleGetSessionDetail(req: Request, res: Response, next: NextFunction) {
  try {
    const detail = await getParticipantSessionDetail(
      req.participant!.sub, req.params.id as string, req.participant!.cohort_id
    );
    if (!detail) return res.status(404).json({ error: 'Session not found' });
    res.json(detail);
  } catch (err) { next(err); }
}

export async function handleGetSubmissions(req: Request, res: Response, next: NextFunction) {
  try {
    const submissions = await getParticipantSubmissions(req.participant!.sub);
    res.json({ submissions });
  } catch (err) { next(err); }
}

export async function handleCreateSubmission(req: Request, res: Response, next: NextFunction) {
  try {
    const submission = await createParticipantSubmission(req.participant!.sub, req.body);
    res.status(201).json({ submission });
  } catch (err) { next(err); }
}

export async function handleUploadSubmission(req: Request, res: Response, next: NextFunction) {
  try {
    const file = (req as any).file;
    if (!file) return res.status(400).json({ error: 'No file uploaded' });
    const submission = await uploadParticipantSubmission(
      req.participant!.sub, req.params.id as string, file
    );
    if (!submission) return res.status(404).json({ error: 'Submission not found' });
    res.json({ submission });
  } catch (err) { next(err); }
}

export async function handleGetProgress(req: Request, res: Response, next: NextFunction) {
  try {
    const progress = await getParticipantProgress(req.participant!.sub);
    if (!progress) return res.status(404).json({ error: 'Enrollment not found' });
    res.json(progress);
  } catch (err) { next(err); }
}
