import React, { lazy } from 'react';
import { Route, Outlet, Navigate } from 'react-router-dom';
import { ParticipantAuthProvider } from '../contexts/ParticipantAuthContext';
import PortalProtectedRoute from '../components/PortalProtectedRoute';
import PortalLayout from '../components/Layout/PortalLayout';
const PortalLoginPage = lazy(() => import('../pages/portal/PortalLoginPage'));
const PortalFreeSignupPage = lazy(() => import('../pages/portal/PortalFreeSignupPage'));
const PortalVerifyPage = lazy(() => import('../pages/portal/PortalVerifyPage'));
const PortalViewAsPage = lazy(() => import('../pages/portal/PortalViewAsPage'));
const PortalSignInAsPage = lazy(() => import('../pages/portal/PortalSignInAsPage'));
const LiveSessionPage = lazy(() => import('../pages/portal/LiveSessionPage'));
const PortalMgmtEnterPage = lazy(() => import('../pages/portal/PortalMgmtEnterPage'));
import ReadOnlyBanner from '../components/portal/ReadOnlyBanner';
import { BroadcastPlayerProvider } from '../contexts/BroadcastPlayerContext';
import { BroadcastDiscoveryProvider } from '../contexts/BroadcastDiscoveryContext';
import LiveMiniPlayer from '../components/portal/LiveMiniPlayer';
import LiveNowBadge from '../components/portal/LiveNowBadge';
import { CampusProvider } from '../components/campus/CampusContext';
const PortalHandoffPage = lazy(() => import('../pages/portal/PortalHandoffPage'));
const SynapseConnectPage = lazy(() => import('../pages/portal/SynapseConnectPage'));
const CardClaimPage = lazy(() => import('../pages/portal/CardClaimPage'));
const ClassCheckinPage = lazy(() => import('../pages/portal/ClassCheckinPage'));
const JoinClassPage = lazy(() => import('../pages/portal/JoinClassPage'));
const ClassRecapPage = lazy(() => import('../pages/portal/ClassRecapPage'));
const ClassroomPage = lazy(() => import('../pages/portal/ClassroomPage'));
const ShowcaseGalleryPage = lazy(() => import('../pages/portal/showcase/ShowcaseGalleryPage'));
const ShowcasePiecePage = lazy(() => import('../pages/portal/showcase/ShowcasePiecePage'));
import PageGate from '../components/paywall/PageGate';
const RuntimeWorkspace = lazy(() => import('../pages/portal/runtime/RuntimeWorkspace'));
const ProjectWorkspacePage = lazy(() => import('../pages/portal/projects/ProjectWorkspacePage'));
const GovProjectPortalPage = lazy(() => import('../pages/portal/projects/GovProjectPortalPage'));
const PortalLessonPage = lazy(() => import('../pages/portal/PortalLessonPage'));
const PortalSessionsPage = lazy(() => import('../pages/portal/PortalSessionsPage'));
const PortalAssignmentsPage = lazy(() => import('../pages/portal/PortalAssignmentsPage'));
const PortalProgressPage = lazy(() => import('../pages/portal/PortalProgressPage'));
const TodayShell = lazy(() => import('../pages/portal/today/TodayShell'));
const SettingsPage = lazy(() => import('../pages/portal/settings/SettingsPage'));
const PathPage = lazy(() => import('../pages/portal/path/PathPage'));
const InternshipPage = lazy(() => import('../pages/portal/internship/InternshipPage'));
const CareerPrepRoomPage = lazy(() => import('../pages/portal/careerPrep/CareerPrepRoomPage'));
const CareerPrepFloorPage = lazy(() => import('../pages/portal/careerPrep/CareerPrepFloorPage'));
const InterviewRoomPage = lazy(() => import('../pages/portal/careerPrep/InterviewRoomPage'));
const SchedulePage = lazy(() => import('../pages/portal/schedule/SchedulePage'));
const EventsPage = lazy(() => import('../pages/portal/events/EventsPage'));
const PointsPage = lazy(() => import('../pages/portal/points/PointsPage'));
const GameRoomPage = lazy(() => import('../pages/portal/campus/GameRoomPage'));
const CampusHomePage = lazy(() => import('../pages/portal/campus/CampusHomePage'));
const ProjectsPage = lazy(() => import('../pages/portal/projects/ProjectsPage'));
const PortfolioPage = lazy(() => import('../pages/portal/portfolio/PortfolioPage'));
const PortfolioPreviewPage = lazy(() => import('../pages/portal/portfolio/PortfolioPreviewPage'));
const MyWorkPage = lazy(() => import('../pages/portal/portfolio/myWork/MyWorkPage'));
const PortfolioDashboardPage = lazy(() => import('../pages/portal/portfolio/myWork/DashboardPage'));
const WorkPiecePage = lazy(() => import('../pages/portal/portfolio/myWork/WorkPiecePage'));
const CertPrepPage = lazy(() => import('../pages/portal/certprep/CertPrepPage'));
const CommunityPage = lazy(() => import('../pages/portal/community/CommunityPage'));
const PeopleDirectoryPage = lazy(() => import('../pages/portal/community/PeopleDirectoryPage'));
const RoomsPage = lazy(() => import('../pages/portal/rooms/RoomsPage'));
const ReplaysPage = lazy(() => import('../pages/portal/replays/ReplaysPage'));
const GlobalLibraryPage = lazy(() => import('../pages/portal/library/GlobalLibraryPage'));
const PlansPage = lazy(() => import('../pages/portal/plans/PlansPage')); // C21: the Admissions building's page
const CompanyPage = lazy(() => import('../pages/portal/company/CompanyPage'));
const ClassroomWeekPage = lazy(() => import('../pages/portal/ClassroomWeekPage'));

// The old AI Project Builder ("Cory") portal surfaces — CoryHome, Blueprint,
// System, Critique / visual-workspace, RequirementsBuilder, walk-caps, the DNA
// wizard, architect dashboard, etc. — were removed from the frontend on
// 2026-07-18 so students only ever see the Design E student platform.
// `/portal/home` and `/portal/dashboard` now redirect to the student home
// (Today); every other retired builder URL simply 404s.

const portalRoutes = (
  <Route
    element={(
      <ParticipantAuthProvider>
        {/*
          ONE DISCOVERY POLL FOR THE WHOLE PORTAL, and it belongs here rather than in each
          placement. `useBroadcastDiscovery` keeps all of its state per-instance, so every
          call site is an independent poller with its own timer. The runbook's capacity table
          projects `viewers / 45 s` — one request per tab per cadence — and five placements
          each calling the hook would be five times that, making the documented number wrong
          the moment the placements shipped. Wrapping the outlet means the badge, the room
          pane and anything added later read the same poll.

          The provider also owns the AUTH GATE, so no placement can reach an authenticated
          endpoint from `/portal/login` by forgetting to check. This layout route wraps the
          login, signup and verify pages too.
        */}
        <BroadcastDiscoveryProvider>
          <BroadcastPlayerProvider>
            {/*
              COLABERRY CAMPUS STATE lives here, beside <Outlet/>, for the same reason as the
              mini-player: PortalShell remounts on every navigation. The provider renders only its
              children (no DOM), and it makes NO request unless a participant is signed in - this
              layout also wraps login, signup, verify, handoff and class-checkin
              (components/campus/__tests__/campusSignedOut.test.tsx).
            */}
            <CampusProvider>
            <ReadOnlyBanner />
            <Outlet />
            {/*
              THE MINI-PLAYER IS A SIBLING OF <Outlet/>, AND THAT IS THE WHOLE DESIGN.
              React Router keeps a layout route's element mounted while the outlet's contents
              change, so the <video> inside this component is the same DOM node across every
              portal navigation and playback does not stop.

              It must NOT move into PortalShell, which looks like the natural home for portal
              chrome: PortalShell is rendered independently by 29 different page components,
              so anything inside it unmounts and remounts on every route change. A player
              there would restart on every click.

              components/portal/__tests__/liveMiniPlayer.persistence.test.tsx builds both
              arrangements and asserts the node survives this one and is destroyed by the
              other, so a future re-parenting fails a test rather than a release.
            */}
            {/*
              Beside the player, and a sibling of <Outlet/> for the same two reasons: the
              badge must not disappear on navigation, and DISMISSAL must not re-fire on
              navigation. A dismissal held in page state comes back on every route change,
              which is the acceptance criterion this placement satisfies.
            */}
            <LiveNowBadge />
            <LiveMiniPlayer />
            </CampusProvider>
          </BroadcastPlayerProvider>
        </BroadcastDiscoveryProvider>
      </ParticipantAuthProvider>
    )}
  >
    <Route path="/portal/login" element={<PortalLoginPage />} />
    <Route path="/portal/signup" element={<PortalFreeSignupPage />} />
    <Route path="/portal/verify" element={<PortalVerifyPage />} />
    {/* Admin "View as member" — read-only impersonation landing (token in the URL hash). */}
    <Route path="/portal/view-as" element={<PortalViewAsPage />} />
    {/* SC8.3a: admin one-click sign-in (a 1-hour full session in the URL hash; sign-in links themselves work once). */}
    <Route path="/portal/sign-in-as" element={<PortalSignInAsPage />} />
    {/* Phone handoff — public: exchanges a one-time QR code for a session, then lands on Today. */}
    <Route path="/portal/handoff" element={<PortalHandoffPage />} />
    {/* SYNAPSE School sign-in (SE1.1): the magic link from VS Code lands here signed in, and hands a one-time code to VS Code. */}
    <Route path="/portal/synapse/connect/:id" element={<SynapseConnectPage />} />
    {/* Synapse Connect SC8.4: the card's sign-in email lands here and claims the card visit once. It guards itself
        (signed out: sign-in with this page as next), so it sits outside PortalProtectedRoute and its phone gate. */}
    <Route path="/portal/client/card/:sessionId" element={<CardClaimPage />} />
    {/* Live-class check-in — PUBLIC: a student may scan the room QR before signing
        in. Records attendance if signed in, else routes them to log in. */}
    <Route path="/portal/class-checkin/:sessionId" element={<ClassCheckinPage />} />
    {/* The same page by a link short enough to type: one code per cohort, always its next class. */}
    <Route path="/join/:code" element={<JoinClassPage />} />
    {/* Weekly Live recap (WL1.2) — PUBLIC like check-in: the link in the recap email carries a
        personal token, and attendees from the livestream have no account. */}
    <Route path="/portal/class-recap/:sessionId" element={<ClassRecapPage />} />
    {/* L7.2 — the persistent live link. PUBLIC for the same reason check-in is: these
        URLs are promoted and printed before the class exists, so they are clicked long
        before there is anything to watch. The server decides the moment; the page renders
        not-yet-started honestly rather than 404ing. Companion experience is L4.7. */}
    <Route path="/portal/live/:sessionId" element={<LiveSessionPage />} />
    <Route path="/portal/live/:sessionId/companion" element={<LiveSessionPage companion />} />
    <Route element={<PortalProtectedRoute />}>
      {/* Design E student surfaces — each renders its own PortalShell chrome,
          so they sit OUTSIDE PortalLayout. */}
      <Route path="/portal/today" element={<TodayShell />} />
      <Route path="/portal/showcase" element={<ShowcaseGalleryPage />} />
      {/* C138: a classmate's shared piece, read-only. Own cohort only; the server answers 404 for anything else. */}
      <Route path="/portal/showcase/work/:id" element={<ShowcasePiecePage />} />
      {/* Employee → management portal: mints a scoped admin token, redirects to /admin. */}
      <Route path="/portal/mgmt-enter" element={<PortalMgmtEnterPage />} />
      <Route path="/portal/settings" element={<SettingsPage />} />
      <Route path="/portal/path" element={<PathPage />} />
      <Route path="/portal/internship" element={<InternshipPage />} />
      {/* Career Prep v27 (CP3.1): the room. Gated in the page by the career_prep flag (server-decided). */}
      <Route path="/portal/career/room" element={<CareerPrepRoomPage />} />
      {/* Career Prep v27 (CP9.1): the candidate interview room the booking emails link to. Gated in the page by the career_prep flag. */}
      <Route path="/portal/career/interview/:interviewId" element={<InterviewRoomPage />} />
      {/* Career Prep v27 (CP5.2): the deep link to the Career Prep floor; the room closes to it. */}
      <Route path="/portal/career" element={<CareerPrepFloorPage />} />
      <Route path="/portal/schedule" element={<SchedulePage />} />
      {/* Public event list (CCPP Registration-labelled events). Ungated like
          Schedule — these are open-to-the-community events, not paid content. */}
      <Route path="/portal/events" element={<EventsPage />} />
      <Route path="/portal/points" element={<PointsPage />} />
      {/* Colaberry Campus Game Room (C10): no PageGate (the arcade building has no gate); its API is behind the campus pilot. */}
      <Route path="/portal/game-room" element={<GameRoomPage />} />
      {/* C11b: the campus home (full-bleed, no PortalShell, no PageGate: every learner has a campus; it sends anyone without one to Today). */}
      <Route path="/portal/campus" element={<CampusHomePage />} />
      <Route path="/portal/projects" element={<PageGate feature="projects"><ProjectsPage /></PageGate>} />
      {/* Living Career Portfolio — the private Career Studio. Gated like its
          siblings; the resume prerequisite inside it is enforced server-side. */}
      <Route path="/portal/portfolio" element={<PageGate feature="portfolio"><PortfolioPage /></PageGate>} />
      {/* C128: My work, every piece the learner made, and each piece's own viewer page. Same gate as the
          Studio; the server only ever answers for the caller's own pieces. */}
      {/* C129: the Gallery's landing room, a summary of the learner's own work. */}
      <Route path="/portal/portfolio/dashboard" element={<PageGate feature="portfolio"><PortfolioDashboardPage /></PageGate>} />
      <Route path="/portal/portfolio/work" element={<PageGate feature="portfolio"><MyWorkPage /></PageGate>} />
      <Route path="/portal/portfolio/work/:id" element={<PageGate feature="portfolio"><WorkPiecePage /></PageGate>} />
      {/* The learner's own page as a PAGE, opened in a new tab from Publishing. `preview`
          is a static segment and /portal/portfolio has no dynamic child, so it shadows
          nothing. Same entitlement gate as the Studio it is reached from. */}
      <Route
        path="/portal/portfolio/preview"
        element={(
          // `chromeless`: this opens in its own tab as a standalone render of the
          // learner's public page, so the gate must not flash a portal sidebar around
          // it while entitlement resolves. Same check, no chrome.
          <PageGate feature="portfolio" chromeless>
            <PortfolioPreviewPage />
          </PageGate>
        )}
      />
      {/* Cert Prep — Claude Certified Architect readiness. Paywalled like its
          siblings; the Week 7 fence is enforced SERVER-side and the page renders
          whatever the API says, so a client reaching this route early still sees
          the locked state rather than an empty dashboard. */}
      <Route path="/portal/cert-prep" element={<PageGate feature="cert-prep"><CertPrepPage /></PageGate>} />
      <Route path="/portal/community" element={<CommunityPage />} />
      <Route path="/portal/community/people" element={<PeopleDirectoryPage />} />
      {/* L8.3 — watch a past class back. AUTHENTICATED, unlike the live link: a replay list
          is per-viewer by definition, and its endpoint answers 401 to a stranger. No
          PageGate: the page's own entries carry the entitlement answer per class, so gating
          the whole surface would hide a free replay behind a paid wall. */}
      <Route path="/portal/replays" element={<ReplaysPage />} />
      <Route path="/portal/rooms" element={<RoomsPage />} />
      <Route path="/portal/rooms/:roomId" element={<RoomsPage />} />
      <Route path="/portal/library" element={<GlobalLibraryPage />} />
      <Route path="/portal/plans" element={<PlansPage />} />
      {/* Manager surface — renders its own PortalShell chrome; the shell adds the
          "Your company" nav group only for org managers, and the page itself
          shows a friendly error if a non-manager reaches it. */}
      <Route path="/portal/company" element={<CompanyPage />} />
      {/* W48: the client home moved to its own site at /ai-project; this keeps old links and sign-in redirects working. */}
      <Route path="/portal/client" element={<Navigate to="/ai-project" replace />} />
      <Route path="/portal/classroom" element={<PageGate feature="classroom"><ClassroomPage /></PageGate>} />
      {/* Learning Runtime Intelligence — immersive per-card student workspace. */}
      <Route path="/portal/runtime/:cardId" element={<RuntimeWorkspace />} />
      {/* The build-side twin of the runtime: same page shape, a story instead
          of a card. Keyed on the STORY id, which is what a student sees. */}
      <Route path="/portal/projects/workspace/:projectId/:taskId" element={<ProjectWorkspacePage />} />
      {/* Student view of an ASSIGNED government project. Access is enforced server-side (the guarded
          /api/portal/gov-projects/:id endpoint); an unassigned project resolves to a "not found" page. */}
      <Route path="/portal/gov-projects/:projectId" element={<GovProjectPortalPage />} />
      {/* Retired AI Project Builder entry points → student home. */}
      <Route path="/portal/home" element={<Navigate to="/portal/today" replace />} />
      <Route path="/portal/dashboard" element={<Navigate to="/portal/today" replace />} />
      {/* Legacy student pages that still use the lean PortalLayout chrome. */}
      <Route element={<PortalLayout />}>
        {/* Retired: the legacy curriculum-modules browser had zero CurriculumModule
            rows linked to any current cohort and 500'd on every open (found
            2026-07-30 via a real student report). Redirect rather than delete the
            route outright, in case an old bookmark or email link still points here. */}
        <Route path="/portal/curriculum" element={<Navigate to="/portal/today" replace />} />
        <Route path="/portal/classroom/week/:weekNum" element={<ClassroomWeekPage />} />
        <Route path="/portal/curriculum/lessons/:lessonId" element={<PortalLessonPage />} />
        <Route path="/portal/sessions" element={<PortalSessionsPage />} />
        {/* Retired: the class waiting room is now the session's Colaberry
            Commons room (see NextLiveClassCard/ClassroomPage/etc, which all
            link to /portal/rooms/:room_id directly). Redirect rather than
            delete the route outright, in case an old bookmark or email link
            still points here — matches the /portal/curriculum precedent above. */}
        <Route path="/portal/sessions/:id" element={<Navigate to="/portal/sessions" replace />} />
        <Route path="/portal/assignments" element={<PortalAssignmentsPage />} />
        <Route path="/portal/progress" element={<PortalProgressPage />} />
      </Route>
    </Route>
  </Route>
);

export default portalRoutes;
