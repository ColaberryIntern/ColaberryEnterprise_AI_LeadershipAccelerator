import React, { lazy } from 'react';
import { Route } from 'react-router-dom';
import { hubRoute } from '../hubRoute';
import { voiceStudioChildRoutes } from '../../components/admin/voiceStudio/voiceStudioRoutes';

/**
 * AN2.2: the Grow group's framed hubs (Marketing, Communications, Gov Contracts), moved out of
 * routes/adminRoutes.tsx unchanged and wrapped in their hub frames (routes/hubRoute.tsx). Marketing keeps its own
 * brand frame (MarketingShell) under the hub tab bar; Comms Hub and Voice Studio keep their own tab layouts. Paths,
 * pages and guards are pinned by routes/__tests__/adminRouteTable.test.tsx. Revenue has its own workspace shell
 * (routes/revenueRoutes.tsx) and pure redirects stay in adminRoutes.tsx: they render nothing to frame.
 */
const AdminVisitorsPage = lazy(() => import('../../pages/admin/AdminVisitorsPage'));
const AdminCardPerformancePage = lazy(() => import('../../pages/admin/AdminCardPerformancePage'));
const AdminFlyerJobsPage = lazy(() => import('../../pages/admin/AdminFlyerJobsPage'));
const AdminSolutionPacksPage = lazy(() => import('../../pages/admin/solutionPacks/AdminSolutionPacksPage'));
const AdminPackPartnersPage = lazy(() => import('../../pages/admin/solutionPacks/AdminPackPartnersPage'));
const AdminTrackingEstatePage = lazy(() => import('../../pages/admin/AdminTrackingEstatePage'));
const AdminCampaignsPage = lazy(() => import('../../pages/admin/AdminCampaignsPage'));
/*
 * The REDIRECT, not the page.
 *
 * `/admin/explorer-growth` now resolves to a component that reads the status
 * registry and decides: with the journey dark or the registry unreadable it
 * renders Explorer's page unchanged, and otherwise it forwards to the merged
 * page. It is a lazy import like its neighbours, and it imports Explorer's page
 * itself for the fallback - so the old bundle is only fetched when it is the
 * answer. It can render a page, so it is framed.
 */
const ExplorerGrowthRedirect = lazy(() => import('../../pages/admin/ExplorerGrowthRedirect'));
const GrowthJourneyPage = lazy(() => import('../../pages/admin/GrowthJourneyPage'));
const GrowthJourneyHandoffPage = lazy(() => import('../../pages/admin/HandoffDetailPage'));
const CampaignBuilderPage = lazy(() => import('../../pages/admin/CampaignBuilderPage'));
const AdminCampaignDetailPage = lazy(() => import('../../pages/admin/AdminCampaignDetailPage'));
const AdminApolloPage = lazy(() => import('../../pages/admin/AdminApolloPage'));
const AdminImportPage = lazy(() => import('../../pages/admin/AdminImportPage'));
const AdminSourcesPage = lazy(() => import('../../pages/admin/AdminSourcesPage'));
const AdminIngestLogsPage = lazy(() => import('../../pages/admin/AdminIngestLogsPage'));
const AdminRoutingRulesPage = lazy(() => import('../../pages/admin/AdminRoutingRulesPage'));
const AdminAutonomousPage = lazy(() => import('../../pages/admin/AdminAutonomousPage'));
const MarketingShell = lazy(() => import('../../pages/admin/marketing/MarketingShell'));
const AdminMarketingOverviewPage = lazy(() => import('../../pages/admin/marketing/AdminMarketingOverviewPage'));
const AdminMarketingPerformancePage = lazy(() => import('../../pages/admin/marketing/AdminMarketingPerformancePage'));
const AdminBrandsPage = lazy(() => import('../../pages/admin/marketing/AdminBrandsPage'));
const AdminBrandEnginePage = lazy(() => import('../../pages/admin/marketing/brandEngine/AdminBrandEnginePage'));
const AdminBrandProducerPage = lazy(() => import('../../pages/admin/marketing/brandEngine/AdminBrandProducerPage'));
const AdminMediaLibraryPage = lazy(() => import('../../pages/admin/marketing/library/AdminMediaLibraryPage'));
const AdminMarketingCalendarPage = lazy(() => import('../../pages/admin/marketing/AdminMarketingCalendarPage'));
const AdminContentComposerPage = lazy(() => import('../../pages/admin/marketing/composer/AdminContentComposerPage'));
const AdminContentQueuePage = lazy(() => import('../../pages/admin/marketing/AdminContentQueuePage'));
const AdminPublishingQueuePage = lazy(() => import('../../pages/admin/marketing/AdminPublishingQueuePage'));
const AdminLandingPagesPage = lazy(() => import('../../pages/admin/marketing/AdminLandingPagesPage'));
const AdminAdSpendPage = lazy(() => import('../../pages/admin/marketing/adSpend/AdminAdSpendPage'));
const AdminOpenHouseAttendeesPage = lazy(() => import('../../pages/admin/marketing/AdminOpenHouseAttendeesPage'));
const AdminCommunicationsPage = lazy(() => import('../../pages/admin/AdminCommunicationsPage'));
const CommsHubLayout = lazy(() => import('../../components/admin/commsHub/CommsHubLayout'));
const CommsHubTodayTab = lazy(() => import('../../components/admin/commsHub/TodayTab'));
const CommsHubEventsTab = lazy(() => import('../../components/admin/commsHub/EventsTab'));
const CommsHubComposeTab = lazy(() => import('../../components/admin/commsHub/ComposeTab'));
const CommsHubScheduleTab = lazy(() => import('../../components/admin/commsHub/ScheduleTab'));
// Voice AI Studio console (VS3.3). Route only, no nav entry yet: the API answers 404 until VOICE_STUDIO_UI_ENABLED.
const VoiceStudioLayout = lazy(() => import('../../components/admin/voiceStudio/VoiceStudioLayout'));
const MissedOpportunitiesPage = lazy(() => import('../../pages/admin/MissedOpportunitiesPage'));
const InboxCOSPage = lazy(() => import('../../pages/admin/inbox/InboxCOSPage'));
const ContentQueuePage = lazy(() => import('../../pages/admin/ContentQueuePage'));
const AdminGovOpportunitiesPage = lazy(() => import('../../pages/admin/AdminGovOpportunitiesPage'));
const AdminGovServicesPage = lazy(() => import('../../pages/admin/AdminGovServicesPage'));
const AdminGovSectionPage = lazy(() => import('../../pages/admin/AdminGovSectionPage')); // GV2.2
const AdminGovContractCockpitPage = lazy(() => import('../../pages/admin/AdminGovContractCockpitPage'));

function marketingRoutes(): React.ReactElement[] {
  return [
    <Route key="/admin/visitors" path="/admin/visitors" element={<AdminVisitorsPage />} />,
    /* How Ali's /ali business card performs (Synapse Connect); gated by the synapse_connect section, not campaigns. */
    <Route key="/admin/card-performance" path="/admin/card-performance" element={<AdminCardPerformancePage />} />,
    /* FJ1: flyer jobs (tasker links, verified drops, pins); Synapse Connect data, so the same synapse_connect gate. */
    <Route key="/admin/flyer-jobs" path="/admin/flyer-jobs" element={<AdminFlyerJobsPage />} />,
    /* SP1.1: Solution Packs (record editor, codes), under card performance so they share its section and hub tab. */
    <Route key="/admin/card-performance/packs" path="/admin/card-performance/packs" element={<AdminSolutionPacksPage />} />,
    <Route key="/admin/card-performance/packs/:slug" path="/admin/card-performance/packs/:slug" element={<AdminSolutionPacksPage />} />,
    /* SP2.2: Solution Pack referral partners (codes, QR, customers, commission approve / paid), same section. */
    <Route key="/admin/card-performance/partners" path="/admin/card-performance/partners" element={<AdminPackPartnersPage />} />,
    <Route key="/admin/card-performance/partners/:profileId" path="/admin/card-performance/partners/:profileId" element={<AdminPackPartnersPage />} />,
    /* Estate map: which sites report to which brand, read live. */
    <Route key="/admin/tracking-estate" path="/admin/tracking-estate" element={<AdminTrackingEstatePage />} />,
    <Route key="/admin/campaigns" path="/admin/campaigns" element={<AdminCampaignsPage />} />,
    <Route key="/admin/explorer-growth" path="/admin/explorer-growth" element={<ExplorerGrowthRedirect />} />,
    <Route key="/admin/growth-journey/handoffs/:id" path="/admin/growth-journey/handoffs/:id" element={<GrowthJourneyHandoffPage />} />,
    <Route key="/admin/growth-journey" path="/admin/growth-journey" element={<GrowthJourneyPage />} />,
    <Route key="/admin/campaigns/build-cold" path="/admin/campaigns/build-cold" element={<CampaignBuilderPage />} />,
    <Route key="/admin/campaigns/:id" path="/admin/campaigns/:id" element={<AdminCampaignDetailPage />} />,
    <Route key="/admin/apollo" path="/admin/apollo" element={<AdminApolloPage />} />,
    <Route key="/admin/import" path="/admin/import" element={<AdminImportPage />} />,
    <Route key="/admin/sources" path="/admin/sources" element={<AdminSourcesPage />} />,
    <Route key="/admin/ingest-logs" path="/admin/ingest-logs" element={<AdminIngestLogsPage />} />,
    <Route key="/admin/routing-rules" path="/admin/routing-rules" element={<AdminRoutingRulesPage />} />,
    <Route key="/admin/autonomous" path="/admin/autonomous" element={<AdminAutonomousPage />} />,
    /* Every marketing page sits inside one frame that holds the chosen brand, the way
       Loomly scopes every screen to a calendar. A layout route rather than a component
       each page renders, so a new marketing page inherits the frame by being routed
       here instead of by remembering to include it. */
    <Route key="marketing-shell" element={<MarketingShell />}>
      <Route path="/admin/marketing" element={<AdminMarketingOverviewPage />} />
      <Route path="/admin/marketing/performance" element={<AdminMarketingPerformancePage />} />
      {/* Brands is a marketing surface and now lives under the marketing prefix with its
          siblings. `/admin/brands` stays as a redirect rather than a deletion: it is in
          bookmarks, it is where the LinkedIn OAuth callback returns the browser, and the
          redirect preserves that callback's query string. */}
      <Route path="/admin/marketing/brands" element={<AdminBrandsPage />} />
      {/* Brand engine approval page (BE2.2): phone first, ?brand=<id>. Its API answers 404 until the engine is switched on. */}
      <Route path="/admin/marketing/brand-engine" element={<AdminBrandEnginePage />} />
      {/* Producer page (BE6.2): the brand's released video briefs and master upload. Same brands section as above. */}
      <Route path="/admin/marketing/brand-engine/producer" element={<AdminBrandProducerPage />} />
      {/* Campaign 360 (spec section 4). Deliberately the SAME component as /admin/campaigns/:id -
          the detail page already carries the tabs the spec describes, and a second page would
          be the duplicate destination the spec forbids. The marketing path exists so the IA
          in the spec resolves; the canonical page is unchanged. */}
      <Route path="/admin/marketing/campaigns/:id" element={<AdminCampaignDetailPage />} />
      <Route path="/admin/marketing/calendar" element={<AdminMarketingCalendarPage />} />
      {/* Marketing composer (spec 8.1). Inherits section `campaigns` from /admin/marketing by
          longest prefix; the API side maps /api/admin/content the same way. */}
      <Route path="/admin/marketing/composer" element={<AdminContentComposerPage />} />
      <Route path="/admin/marketing/composer/:id" element={<AdminContentComposerPage />} />
      {/* The two queues the needs-attention signals link to (T015). Same section by prefix. */}
      <Route path="/admin/marketing/content" element={<AdminContentQueuePage />} />
      <Route path="/admin/marketing/publishing" element={<AdminPublishingQueuePage />} />
      {/* Landing page authoring: brief -> page -> preview -> publish at /p/:brand/:slug.
          Inside the marketing shell so it reads the brand from the bar rather than asking
          again, and inside /admin/marketing so it inherits section `campaigns` by prefix -
          the API side maps /api/admin/landing-pages the same way. */}
      <Route path="/admin/marketing/landing-pages" element={<AdminLandingPagesPage />} />
      {/* Ad spend ledger: typed, imported, or synced from Meta. Feeds the profitability card on
          Performance. Section `campaigns` by prefix, matching /api/admin/marketing/ad-spend. */}
      <Route path="/admin/marketing/ad-spend" element={<AdminAdSpendPage />} />
      {/* Open House signups: BOTH rosters on one screen. The portal Events page counts
          Eventbrite's attendees from CCPP; our own landing page writes to Postgres. On
          2026-11-11 that was 7 and 6 with zero overlap - thirteen people, and no screen
          showed more than seven. Section `campaigns` by prefix, matching
          /api/admin/marketing/open-house/attendees. */}
      <Route path="/admin/marketing/open-house-attendees" element={<AdminOpenHouseAttendeesPage />} />
      {/* The media library (LIB-2/LIB-3): every file and link this brand can post. Inside the
          same brand-scoped group as the rest of Marketing, because an asset belongs to one
          brand and the switcher above is what selects it. */}
      <Route path="/admin/marketing/library" element={<AdminMediaLibraryPage />} />
    </Route>,
  ];
}

function communicationsRoutes(): React.ReactElement[] {
  return [
    <Route key="/admin/communications" path="/admin/communications" element={<AdminCommunicationsPage />} />,
    /* Communications Hub (CH1.3): one route, four tabs as child routes so a refresh keeps the tab. */
    <Route key="/admin/comms-hub" path="/admin/comms-hub" element={<CommsHubLayout />}>
      <Route index element={<CommsHubTodayTab />} />
      <Route path="events" element={<CommsHubEventsTab />} />
      <Route path="compose" element={<CommsHubComposeTab />} />
      <Route path="schedule" element={<CommsHubScheduleTab />} />
    </Route>,
    <Route key="/admin/voice-studio" path="/admin/voice-studio" element={<VoiceStudioLayout />}>{voiceStudioChildRoutes()}</Route>,
    <Route key="/admin/missed-opportunities" path="/admin/missed-opportunities" element={<MissedOpportunitiesPage />} />,
    <Route key="/admin/inbox" path="/admin/inbox" element={<InboxCOSPage />} />,
    <Route key="/admin/content-queue" path="/admin/content-queue" element={<ContentQueuePage />} />,
  ];
}

function govRoutes(): React.ReactElement[] {
  return [
    <Route key="/admin/gov-opportunities" path="/admin/gov-opportunities" element={<AdminGovOpportunitiesPage />} />,
    <Route key="/admin/gov-services" path="/admin/gov-services" element={<AdminGovServicesPage />} />,
    <Route key="/admin/my-gov-contracts" path="/admin/my-gov-contracts" element={<AdminGovSectionPage />} />,
    /* AN2.3: one contract's cockpit. Its URL sits under /admin/internship/, but the registry's Contracts live list
       claims it (the sidebar lights Gov Contracts on it), so it opens in the Gov Contracts frame. */
    <Route key="/admin/internship/gov-contract/:projectId" path="/admin/internship/gov-contract/:projectId" element={<AdminGovContractCockpitPage />} />,
  ];
}

/** The three framed Grow hubs, as siblings for the admin route tree. */
export function growHubRoutes(): React.ReactElement[] {
  return [
    hubRoute('marketing', marketingRoutes()),
    hubRoute('communications', communicationsRoutes()),
    hubRoute('gov', govRoutes()),
  ];
}
