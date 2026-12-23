import React, { lazy } from 'react';
import { Route } from 'react-router-dom';
import { hubRoute } from '../hubRoute';

/**
 * AN2.3: the Students group's framed hubs (Students, Placement, Program) and Interns, moved out of
 * routes/adminRoutes.tsx unchanged and wrapped in their hub frames (routes/hubRoute.tsx). Paths, pages and guards are
 * pinned by routes/__tests__/adminRouteTable.test.tsx. Admissions & Ops keeps its own workspace shell. Three pages of
 * these hubs stay in adminRoutes.tsx OUTSIDE AdminLayout, deliberately, and so outside any frame: AI Training
 * (/admin/ai-training-enter) and the two Live Studio setup screens open in a new tab as a cold render.
 */
const PeoplePage = lazy(() => import('../../pages/admin/PeoplePage'));
const PersonProfilePage = lazy(() => import('../../pages/admin/PersonProfilePage'));
const CareerReviewPage = lazy(() => import('../../pages/admin/CareerReviewPage'));
const AdminStudentStoryPage = lazy(() => import('../../pages/admin/AdminStudentStoryPage'));
const PlacementStudentsPage = lazy(() => import('../../pages/admin/PlacementStudentsPage'));
const CareerDeskPage = lazy(() => import('../../pages/admin/careerDesk/CareerDeskPage'));
const AdminAcceleratorPage = lazy(() => import('../../pages/admin/AdminAcceleratorPage'));
const AdminAcceleratorSessionTimelinePage = lazy(() => import('../../pages/admin/AdminAcceleratorSessionTimelinePage'));
const AdminStudentSuccessSnapshotPage = lazy(() => import('../../pages/admin/studentSuccessSnapshot/AdminStudentSuccessSnapshotPage'));
const AdminCapeSettingsPage = lazy(() => import('../../pages/admin/AdminCapeSettingsPage'));
const AdminFeedControlGovernancePage = lazy(() => import('../../pages/admin/AdminFeedControlGovernancePage'));
const AdminCertPrepPage = lazy(() => import('../../pages/admin/certprep/AdminCertPrepPage'));
const AdminCommunityRolesPage = lazy(() => import('../../pages/admin/AdminCommunityRolesPage'));
const AdminOrchestrationPage = lazy(() => import('../../pages/admin/AdminOrchestrationPage'));
const AdminProjectOverview = lazy(() => import('../../pages/admin/AdminProjectOverview'));
const AdminCaseStudiesPage = lazy(() => import('../../pages/admin/AdminCaseStudiesPage'));
const AdminCaseStudyDetailPage = lazy(() => import('../../pages/admin/AdminCaseStudyDetailPage'));
const AdminInternshipPage = lazy(() => import('../../pages/admin/AdminInternshipPage'));
const AdminInternArtifactPage = lazy(() => import('../../pages/admin/AdminInternArtifactPage'));
const AdminInternVideoPage = lazy(() => import('../../pages/admin/AdminInternVideoPage'));

function studentsRoutes(): React.ReactElement[] {
  return [
    <Route key="/admin/students" path="/admin/students" element={<AdminStudentStoryPage />} />,
    <Route key="/admin/people" path="/admin/people" element={<PeoplePage />} />,
    /* `:ref` rather than `:email`: admin surfaces link with whatever identifier
       their rows carry, and most carry a lead id and no address. The segment
       accepts an email, `lead:123` or `enrollment:<uuid>`, all resolved
       server-side. Existing /admin/people/<email> links are unchanged. */
    <Route key="/admin/people/:ref" path="/admin/people/:ref" element={<PersonProfilePage />} />,
    /* Portfolio review. INSIDE ProtectedRoute and AdminLayout: it first shipped
       beside /admin/login, outside the auth guard entirely, so the page was
       publicly loadable (the API still 401d, so no data leaked, but the surface
       was reachable). Found by Ali opening it and seeing no admin chrome - the
       missing sidebar was the visible symptom of the missing guard. */
    <Route key="/admin/career-review" path="/admin/career-review" element={<CareerReviewPage />} />,
  ];
}

function placementRoutes(): React.ReactElement[] {
  return [
    <Route key="/admin/placement/students" path="/admin/placement/students" element={<PlacementStudentsPage />} />,
    <Route key="/admin/placement/queue" path="/admin/placement/queue" element={<CareerDeskPage />} />,
    <Route key="/admin/placement/inboxes" path="/admin/placement/inboxes" element={<CareerDeskPage />} />,
    <Route key="/admin/placement/bookings" path="/admin/placement/bookings" element={<CareerDeskPage />} />,
    <Route key="/admin/placement/fees" path="/admin/placement/fees" element={<CareerDeskPage />} />,
  ];
}

function programRoutes(): React.ReactElement[] {
  return [
    <Route key="/admin/accelerator" path="/admin/accelerator" element={<AdminAcceleratorPage />} />,
    <Route key="/admin/accelerator/sessions/:sessionId/timeline" path="/admin/accelerator/sessions/:sessionId/timeline" element={<AdminAcceleratorSessionTimelinePage />} />,
    <Route key="/admin/accelerator/enrollments/:id/success-snapshot" path="/admin/accelerator/enrollments/:id/success-snapshot" element={<AdminStudentSuccessSnapshotPage />} />,
    <Route key="/admin/community-roles" path="/admin/community-roles" element={<AdminCommunityRolesPage />} />,
    <Route key="/admin/cert-prep" path="/admin/cert-prep" element={<AdminCertPrepPage />} />,
    <Route key="/admin/cape-settings" path="/admin/cape-settings" element={<AdminCapeSettingsPage />} />,
    <Route key="/admin/feed-control-governance" path="/admin/feed-control-governance" element={<AdminFeedControlGovernancePage />} />,
    <Route key="/admin/orchestration" path="/admin/orchestration" element={<AdminOrchestrationPage />} />,
    <Route key="/admin/projects" path="/admin/projects" element={<AdminProjectOverview />} />,
    /* Case Studies: the review desk for the publishable projection of a
       Project. The LIST is declared before the ":id" detail route.
       Under react-router v6 that ordering is a READABILITY convention, not
       a correctness requirement: v6 ranks by specificity, so a literal
       "/admin/case-studies/new" beats ":id" whichever order they appear in
       (probe-verified against 6.28.1). Kept in this order so the file reads
       list first, detail second. */
    <Route key="/admin/case-studies" path="/admin/case-studies" element={<AdminCaseStudiesPage />} />,
    <Route key="/admin/case-studies/:id" path="/admin/case-studies/:id" element={<AdminCaseStudyDetailPage />} />,
  ];
}

/* Interns: one tab (Applications), so its frame draws no tab bar; the page keeps its own ?view= tabs
   (Applications, Intern Console, Projects, Manage, Agents), which the frame never touches. Two pages under
   /admin/internship/ belong to other hubs by the registry's live-list patterns, as the sidebar shows them: a gov
   contract cockpit is Gov Contracts (hubRoutes/grow.tsx) and an agent domain page is AI Workforce (AN2.4). */
function internsRoutes(): React.ReactElement[] {
  return [
    <Route key="/admin/internship" path="/admin/internship" element={<AdminInternshipPage />} />,
    <Route key="/admin/internship/artifact/:id" path="/admin/internship/artifact/:id" element={<AdminInternArtifactPage />} />,
    <Route key="/admin/internship/video/:id" path="/admin/internship/video/:id" element={<AdminInternVideoPage />} />,
  ];
}

/** The Students group's framed hubs and Interns, as siblings for the admin route tree. */
export function studentsHubRoutes(): React.ReactElement[] {
  return [
    hubRoute('students', studentsRoutes()),
    hubRoute('placement', placementRoutes()),
    hubRoute('program', programRoutes()),
    hubRoute('interns', internsRoutes()),
  ];
}
