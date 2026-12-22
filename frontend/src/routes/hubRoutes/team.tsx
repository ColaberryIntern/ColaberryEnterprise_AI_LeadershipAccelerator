import React, { lazy } from 'react';
import { Route } from 'react-router-dom';
import { hubRoute } from '../hubRoute';

/**
 * AN2.4: the Team & AI group's framed hubs, AI Workforce and Intelligence, moved out of routes/adminRoutes.tsx
 * unchanged and wrapped in their hub frames (routes/hubRoute.tsx). Interns, the group's third hub, is in
 * hubRoutes/students.tsx with the rest of AN2.3. Paths, pages and guards are pinned by
 * routes/__tests__/adminRouteTable.test.tsx.
 *
 * The agent pages (/admin/agents/:id and /admin/internship/agent/:domainKey) are AI Workforce's live Agents tab: the
 * registry matches them by pattern (adminOs/hubsData.ts livePaths), so the frame lights Agents on them. The pages the
 * agent dashboard took out of the navigation (My Domain, Change Requests, Tool Requests, Capability Board) belong to no
 * hub and stay in adminRoutes.tsx, unframed, as before.
 */
const WorkforceOSPage = lazy(() => import('../../pages/admin/workforce/WorkforceOSPage'));
const AgentDashboardPage = lazy(() => import('../../pages/admin/AgentDashboardPage'));
const AdminBuilderPathPage = lazy(() => import('../../pages/admin/AdminBuilderPathPage'));
const AdminAllDomainsPage = lazy(() => import('../../pages/admin/AdminAllDomainsPage'));
const AdminToolsPage = lazy(() => import('../../pages/admin/AdminToolsPage'));
const AgentOrphansPage = lazy(() => import('../../pages/admin/AgentOrphansPage'));
const AgentDetailPage = lazy(() => import('../../pages/admin/AgentDetailPage'));
const AdminAgentDomainPage = lazy(() => import('../../pages/admin/AdminAgentDomainPage'));
const AdminFactoryCommandCenterPage = lazy(() => import('../../pages/admin/AdminFactoryCommandCenterPage'));
const CbSystemCommand = lazy(() => import('../../pages/admin/CbSystemCommand'));
const EnterpriseIntelligencePage = lazy(() => import('../../pages/admin/intelligence/EnterpriseIntelligencePage'));
const IntelligenceOSPage = lazy(() => import('../../pages/admin/intelligence/IntelligenceOSPage'));
const IntelligenceDiscoveryPage = lazy(() => import('../../pages/admin/intelligence/IntelligenceDiscoveryPage'));
const IntelligenceSettingsPage = lazy(() => import('../../pages/admin/intelligence/IntelligenceSettingsPage'));
const AdminICPInsightsPage = lazy(() => import('../../pages/admin/AdminICPInsightsPage'));
const AdminKnowledgeOpsPage = lazy(() => import('../../pages/admin/AdminKnowledgeOpsPage'));

function aiWorkforceRoutes(): React.ReactElement[] {
  return [
    <Route key="/admin/workforce" path="/admin/workforce" element={<WorkforceOSPage />} />,
    /*
      AF12.1. The one nav entry that replaced four. Ali asked for My Domain, Change
      Requests, Tool Requests and the Capability Board to leave the left navigation and
      live inside the agent dashboard. Taken to zero entries it would have stranded the
      seven builders: the Agents sub-list sits on section `agents`, which no builder role
      carries. This carries `dashboard`, which every mgmt role holds, and the four pages
      below keep their routes so existing bookmarks and deep links still work.
      (AN2.4: those four routes now sit in routes/adminRoutes.tsx, outside every hub frame.)
    */
    <Route key="/admin/agent-dashboard" path="/admin/agent-dashboard" element={<AgentDashboardPage />} />,
    /* The owner-facing board: where all seven builders are, and what is
       waiting on Ali. Its API is requireAdmin, not a section, because it returns
       all ten domains by design. */
    <Route key="/admin/builder-path" path="/admin/builder-path" element={<AdminBuilderPathPage />} />,
    /* The programme-wide counterpart to My Domain. Same data source as the
       agent-domain routes, gated on 'program'; My Domain stays scoped by
       ownership and must not be widened to cover this. */
    <Route key="/admin/all-domains" path="/admin/all-domains" element={<AdminAllDomainsPage />} />,
    /* Reese manager-growth mission, Phase 3 (T09/T10) — fleet-wide
       read-only effective-access resolver + tool catalog. */
    <Route key="/admin/tools" path="/admin/tools" element={<AdminToolsPage />} />,
    <Route key="/admin/agent-orphans" path="/admin/agent-orphans" element={<AgentOrphansPage />} />,
    <Route key="/admin/agents/:id" path="/admin/agents/:id" element={<AgentDetailPage />} />,
    <Route key="/admin/internship/agent/:domainKey" path="/admin/internship/agent/:domainKey" element={<AdminAgentDomainPage />} />,
    <Route key="/admin/factory" path="/admin/factory" element={<AdminFactoryCommandCenterPage />} />,
    <Route key="/admin/cb-system" path="/admin/cb-system" element={<CbSystemCommand />} />,
  ];
}

function intelligenceRoutes(): React.ReactElement[] {
  return [
    <Route key="/admin/brain" path="/admin/brain" element={<EnterpriseIntelligencePage />} />,
    <Route key="/admin/intelligence" path="/admin/intelligence" element={<IntelligenceOSPage />} />,
    <Route key="/admin/intelligence/discovery" path="/admin/intelligence/discovery" element={<IntelligenceDiscoveryPage />} />,
    <Route key="/admin/intelligence/settings" path="/admin/intelligence/settings" element={<IntelligenceSettingsPage />} />,
    <Route key="/admin/insights" path="/admin/insights" element={<AdminICPInsightsPage />} />,
    <Route key="/admin/knowledge-ops" path="/admin/knowledge-ops" element={<AdminKnowledgeOpsPage />} />,
  ];
}

/** The Team & AI group's AI Workforce and Intelligence hubs, as siblings for the admin route tree. */
export function teamHubRoutes(): React.ReactElement[] {
  return [
    hubRoute('ai-workforce', aiWorkforceRoutes()),
    hubRoute('intelligence', intelligenceRoutes()),
  ];
}
