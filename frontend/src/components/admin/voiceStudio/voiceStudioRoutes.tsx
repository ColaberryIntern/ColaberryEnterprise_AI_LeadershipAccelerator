import React, { lazy } from 'react';
import { Route } from 'react-router-dom';

/**
 * The Voice Studio console's child routes, one per tab. routes/adminRoutes.tsx declares the parent literally,
 * `<Route path="/admin/voice-studio" element={<VoiceStudioLayout />}>`, because the admin drift guards read that
 * file for real admin routes; the tabs live here because that file is at the 500-line ceiling. Each tab is
 * lazy-loaded, as before, so the console adds nothing to the admin bundle until it is opened.
 */
const OverviewTab = lazy(() => import('./OverviewTab'));
const AgentsTab = lazy(() => import('./AgentsTab'));
const KnowledgeTab = lazy(() => import('./KnowledgeTab'));
const VoiceLabTab = lazy(() => import('./VoiceLabTab'));
const NumbersRoutingTab = lazy(() => import('./NumbersRoutingTab'));
const CallExplorerTab = lazy(() => import('./CallExplorerTab'));
const TrustCenterTab = lazy(() => import('./TrustCenterTab'));
const QualityTab = lazy(() => import('./QualityTab'));
const CostsTab = lazy(() => import('./CostsTab'));

export function voiceStudioChildRoutes(): React.ReactElement[] {
  return [
    <Route key="overview" index element={<OverviewTab />} />,
    <Route key="agents" path="agents" element={<AgentsTab />} />,
    <Route key="knowledge" path="knowledge" element={<KnowledgeTab />} />,
    <Route key="lab" path="lab" element={<VoiceLabTab />} />,
    <Route key="numbers" path="numbers" element={<NumbersRoutingTab />} />,
    <Route key="calls" path="calls" element={<CallExplorerTab />} />,
    <Route key="trust" path="trust" element={<TrustCenterTab />} />,
    <Route key="quality" path="quality" element={<QualityTab />} />,
    <Route key="costs" path="costs" element={<CostsTab />} />,
  ];
}
