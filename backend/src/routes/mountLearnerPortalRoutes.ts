import type { Express } from 'express';
import participantRoutes from './participantRoutes';
import capePortalRoutes from './capePortalRoutes';
import careerPortfolioRoutes from './careerPortfolioRoutes';
import explorerSignalRoutes from './explorerSignalRoutes';
import journeyNudgeRoutes from './journeyNudgeRoutes';
import consentPromptRoutes from './consentPromptRoutes';
import campusRoutes from './campusRoutes';
import gameRoomRoutes from './gameRoomRoutes';
import campusAdmissionsCallRoutes from './campusAdmissionsCallRoutes';
import campusHallwayRoutes from './campusHallwayRoutes';
import campusWeatherRoutes from './campusWeatherRoutes';
import campusTourProgressRoutes from './campusTourProgressRoutes';
import communityBoardRoutes from './communityBoardRoutes';
import campusWeekdaySessionsRoutes from './campusWeekdaySessionsRoutes';
import careerPrepRoutes from './careerPrepRoutes';
import careerPrepAssignmentRoutes from './careerPrepAssignmentRoutes';
import clientPortalRoutes from './clientPortalRoutes';
import clientPortalDiscoveryRoutes from './clientPortalDiscoveryRoutes';
import clientPortalProposalRoutes from './clientPortalProposalRoutes';
import clientPortalDecisionRoutes from './clientPortalDecisionRoutes';
import clientPortalIssueRoutes from './clientPortalIssueRoutes';
import clientPortalBillingRoutes from './clientPortalBillingRoutes';
import clientPortalTrainingRoutes from './clientPortalTrainingRoutes';
import clientPortalBuildsRoutes from './clientPortalBuildsRoutes';
import clientIntakeDraftRoutes from './clientIntakeDraftRoutes';

/**
 * The learner-portal mounts, out of `server.ts` (Phase 5 T514).
 *
 * `server.ts` is over the ceiling (3,371 lines), so the next change to it
 * splits before it adds: the five contiguous learner-portal `app.use` lines
 * below - the participant routes, the CAPE portal, the career portfolio, the
 * Explorer signal ingest and the consent prompt, with their comments - are
 * that file's block moved as they were (indented by two spaces inside this
 * function; their imports one directory shorter), and `server.ts` calls this
 * function at the position the block held: after the enrolment routes, before
 * the CAPE admin routes, and above `adminRoutes`, whose auth guard would
 * otherwise turn every learner endpoint into a 401.
 *
 * The order inside is the order the block had; a router added here goes in
 * its slot, and the mount-order test says which slot that is.
 */
export function mountLearnerPortalRoutes(app: Express): void {
  app.use(participantRoutes);
  app.use(capePortalRoutes);
  app.use(careerPortfolioRoutes);
  // Explorer Growth OS learner signal ingest (EPIC 2). Dark until
  // EXPLORER_SIGNAL_INGEST_ENABLED + the master flag are both on.
  app.use(explorerSignalRoutes);
  // Growth Journey OS in-app nudges (Phase 5 T514): the learner's own live nudges, participant-authed. With no
  // rows it answers [] and the dashboard renders nothing.
  app.use(journeyNudgeRoutes);
  // In-app consent prompt (participant-authed). A PROMPT, not a gate: the portal
  // stays fully usable whether a learner accepts, declines or ignores it.
  app.use(consentPromptRoutes);
  // Colaberry Campus (participant-authed, per route). Dark until CAMPUS_ENABLED
  // is allowlist or all; with it off the flags route answers {campus:false}.
  app.use(campusRoutes);
  // Colaberry Campus Game Room (C10; participant-authed per route, behind the same campus pilot gate).
  app.use(gameRoomRoutes);
  // Colaberry Campus: book a call with admissions (C20; participant-authed per route, behind the same campus pilot gate).
  app.use(campusAdmissionsCallRoutes);
  // Colaberry Campus: the Meeting Rooms hallway (C29; read-only, participant-authed per route, behind the same campus pilot gate).
  app.use(campusHallwayRoutes);
  // Colaberry Campus: the local weather (C37; participant-authed per route, behind the pilot; dark until CAMPUS_WEATHER_ENABLED).
  app.use(campusWeatherRoutes);
  // Colaberry Campus: tour progress for Explorer Growth (2026-10-26; participant-authed, behind the pilot; view-as cannot POST).
  app.use(campusTourProgressRoutes);
  // Colaberry Campus v14: the Community Board in sections + server-side seen (C65 / C66; participant-authed, behind the pilot).
  app.use(communityBoardRoutes);
  // Colaberry Campus: the weekly sessions (C63; the Monday call for interns only, decided server-side; participant-authed, pilot).
  app.use(campusWeekdaySessionsRoutes);
  // Career Prep v27 (CP1): participant-authed per route; dark unless the campus is on AND the enrollment is on career_prep_enrollments.
  app.use(careerPrepRoutes);
  app.use(careerPrepAssignmentRoutes); // Career Prep job simulations (JS R1, same guards)
  // Enterprise Client Portal (EP1.1): /api/portal/client/*, participant-authed; every route but portal-status 404s until the per-client switch is on.
  app.use(clientPortalRoutes);
  app.use(clientPortalDiscoveryRoutes); // EP2.1 Discovery questions (same guards)
  app.use(clientPortalProposalRoutes); // EP2.2 Proposal room (same guards)
  app.use(clientPortalDecisionRoutes); // EP2.4 Decision log (same guards)
  app.use(clientPortalIssueRoutes); // EP2.5 Feedback and issues (same guards)
  app.use(clientPortalBillingRoutes); // EP3.1 Contract and billing (same guards)
  app.use(clientPortalTrainingRoutes); // EP3.2 AI training seats (same guards)
  app.use(clientPortalBuildsRoutes); // EV1.3 a Guide client's team builds (same guards + the builds screen)
  // SC9.2 the draft intake on the client site (participant + org manager; 404 while ENABLE_SYNAPSE_CONNECT is off).
  app.use(clientIntakeDraftRoutes);
}
