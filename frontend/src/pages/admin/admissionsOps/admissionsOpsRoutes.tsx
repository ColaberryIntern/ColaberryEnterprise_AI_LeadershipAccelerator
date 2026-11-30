import React from 'react';
import { Route } from 'react-router-dom';
import { SCREENS } from './screens';
import PlaceholderScreen from './PlaceholderScreen';
import TodayScreen from './today/TodayScreen';
import SetupScreen from './setup/SetupScreen';
import StudentsScreen from './students/StudentsScreen';
import Student360Screen from './students/Student360Screen';
import ApprovalsScreen from './approvals/ApprovalsScreen';
import KnowledgeScreen from './knowledge/KnowledgeScreen';
import AdmissionsScreen from './admissions/AdmissionsScreen';
import AcademicsScreen from './academics/AcademicsScreen';
import PaymentsScreen from './payments/PaymentsScreen';
import TfcAuditScreen from './payments/TfcAuditScreen';
import SupportScreen from './support/SupportScreen';
import CommunicationsScreen from './communications/CommunicationsScreen';
import ComplianceScreen from './compliance/ComplianceScreen';
import ReportsScreen from './reports/ReportsScreen';
import WeeklyReportScreen from './reports/WeeklyReportScreen';
import AgentScreen from './agent/AgentScreen';

/**
 * The Admissions & Ops child routes (AO1.4): one child route per screen, so a refresh keeps the screen.
 * routes/adminRoutes.tsx declares the parent literally, `<Route path="/admin/admissions-ops" element={<Layout />}>`,
 * because the Campus HQ drift guard reads that file for real admin routes; the 16 children live here because that
 * file is at the 500-line ceiling. A screen that is built for real replaces its placeholder here (Setup: AO3.4).
 * An unknown child path renders the not-found state inside the workspace.
 */
/** Screens built for real (Setup AO3.4, Students AO4.1, Student 360 AO4.2, Approvals AO5.3, Knowledge AO5.4, Admissions AO6.1, Academics AO6.2, Payments AO6.3); the rest show their placeholder until their release. */
const REAL: Partial<Record<string, React.ReactElement>> = { setup: <SetupScreen />, students: <StudentsScreen />, student360: <Student360Screen />, approvals: <ApprovalsScreen />, knowledge: <KnowledgeScreen />, admissions: <AdmissionsScreen />, academics: <AcademicsScreen />, payments: <PaymentsScreen />, tfcAudit: <TfcAuditScreen />, support: <SupportScreen />, communications: <CommunicationsScreen />, compliance: <ComplianceScreen />, reports: <ReportsScreen />, weeklyReport: <WeeklyReportScreen />, agent: <AgentScreen /> };

export function admissionsOpsChildRoutes(): React.ReactElement[] {
  return [
    ...SCREENS.map((s) => (s.path
      ? <Route key={s.id} path={s.path} element={REAL[s.id] ?? <PlaceholderScreen id={s.id} />} />
      // Today is built for real (AO2.1); it is the index screen.
      : <Route key={s.id} index element={<TodayScreen />} />)),
    <Route key="not-found" path="*" element={<OpsNotFound />} />,
  ];
}

function OpsNotFound(): React.ReactElement {
  return (
    <div className="alert alert-secondary" role="status" data-testid="ops-not-found">
      This page is not part of the Admissions &amp; Ops workspace. Use the section bar to choose a screen.
    </div>
  );
}
