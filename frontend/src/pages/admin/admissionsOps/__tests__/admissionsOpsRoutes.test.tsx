import React, { Suspense } from 'react';
import { act } from 'react-dom/test-utils';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import fs from 'fs';
import path from 'path';
import AdmissionsOpsLayout, { OPS_BUG_REPORT_ENDPOINT } from '../AdmissionsOpsLayout';
import { admissionsOpsChildRoutes } from '../admissionsOpsRoutes';
import PlaceholderScreen from '../PlaceholderScreen';
import { SCREENS, screenHref, WORK_SECTIONS, TOOL_SECTIONS, OPS_BASE, type ScreenId } from '../screens';
import { currentScreen } from '../currentScreen';
import { TODAY_SAMPLE } from '../today/todaySample.fixture';
import { checkSystems, getApprovalCount, getSystems, getToday, postIntent } from '../../../../services/admissionsOpsApi';
import { getReviewQueue, getStudents, listViews } from '../../../../services/admissionsOpsStudentsApi';
import { getStudent360 } from '../../../../services/admissionsOpsStudent360Api';
import { getAgentLog } from '../../../../services/admissionsOpsAgentLogApi';
import { getTargets } from '../../../../services/admissionsOpsTargetsApi';
import { listApprovals } from '../../../../services/admissionsOpsApprovalsApi';
import { getKnowledge } from '../../../../services/admissionsOpsKnowledgeApi';
import { getReports } from '../../../../services/admissionsOpsReportsApi';

// Today is a real screen (AO2.1) and the layout reads the approval count (AO2.3); their calls are answered here. CRA
// resets mock implementations before each test, so the answers are set in beforeEach rather than in the factory.
jest.mock('../../../../services/admissionsOpsApi', () => ({ getToday: jest.fn(), getApprovalCount: jest.fn(), postIntent: jest.fn(), getSystems: jest.fn(), checkSystems: jest.fn(), newRequestId: () => 'req-test-0001' }));
// AO4.1: Students reads its own module; answered here so every screen renders.
// AO4.2: Student 360 reads its own module; answered 404 here so it renders its "no such student" state.
// AO4.3: Setup's audit log reads its own module.
jest.mock('../../../../services/admissionsOpsAgentLogApi', () => ({ getAgentLog: jest.fn() }));
// AO5.2: Setup's target panel reads its own module.
jest.mock('../../../../services/admissionsOpsTargetsApi', () => ({ getTargets: jest.fn(), saveTarget: jest.fn() }));
jest.mock('../../../../services/admissionsOpsGuideApi', () => ({ getMode: () => new Promise(() => undefined), setMode: jest.fn(), stopAgent: jest.fn(), setAgentEnabled: jest.fn(), openGuideStream: () => () => undefined }));
jest.mock('../../../../services/admissionsOpsBriefingApi', () => ({ getAlertSettings: () => new Promise(() => undefined), saveThresholds: jest.fn(), saveSchedule: jest.fn(), getBriefing: () => new Promise(() => undefined) }));
// AO5.3: Approvals reads its own module.
jest.mock('../../../../services/admissionsOpsApprovalsApi', () => ({ listApprovals: jest.fn(), decideApproval: jest.fn() }));
// AO5.4: Knowledge reads its own module.
jest.mock('../../../../services/admissionsOpsKnowledgeApi', () => ({ getKnowledge: jest.fn(), getVersions: jest.fn(), addDocument: jest.fn(), searchKnowledge: jest.fn() }));
// AO6.1: Admissions reads its own module (left pending here: the route test only needs its root).
jest.mock('../../../../services/admissionsOpsAdmissionsApi', () => ({ getAdmissions: () => new Promise(() => undefined) }));
jest.mock('../../../../services/admissionsOpsAcademicsApi', () => ({ getAcademics: () => new Promise(() => undefined) }));
jest.mock('../../../../services/admissionsOpsPaymentsApi', () => ({ getPayments: () => new Promise(() => undefined) }));
jest.mock('../../../../services/admissionsOpsTfcApi', () => ({ getTfcAudit: () => new Promise(() => undefined), uploadTfcExport: jest.fn() }));
jest.mock('../../../../services/admissionsOpsSupportApi', () => ({ getSupport: () => new Promise(() => undefined) }));
jest.mock('../../../../services/admissionsOpsCommunicationsApi', () => ({ getInbox: () => new Promise(() => undefined), getThread: jest.fn(), checkDraft: jest.fn() }));
jest.mock('../../../../services/admissionsOpsComplianceApi', () => ({ getCompliance: () => new Promise(() => undefined), getDocuments: jest.fn(), getLetter: jest.fn(), logRequest: jest.fn() }));
jest.mock('../../../../services/admissionsOpsReportsApi', () => ({ getReports: jest.fn(), buildReport: jest.fn(), getRun: jest.fn() }));
jest.mock('../../../../services/admissionsOpsWeeklyReportApi', () => ({ getWeekly: () => new Promise(() => undefined), sendWeeklyForApproval: jest.fn() }));
jest.mock('../../../../services/admissionsOpsWorkspaceApi', () => ({ getWorkspace: () => new Promise(() => undefined) }));
jest.mock('../../../../services/admissionsOpsStudent360Api', () => ({ getStudent360: jest.fn() }));
jest.mock('../../../../services/admissionsOpsStudentsApi', () => ({ getStudents: jest.fn(), searchStudents: jest.fn(), listViews: jest.fn(), saveView: jest.fn(), deleteView: jest.fn(), getReviewQueue: jest.fn() }));
beforeEach(() => {
  (getToday as jest.Mock).mockResolvedValue(TODAY_SAMPLE);
  (getStudents as jest.Mock).mockResolvedValue({ sample: true, generated_at: '2026-12-01T15:00:00.000Z', rows: [] });
  (listViews as jest.Mock).mockResolvedValue([]);
  (getReviewQueue as jest.Mock).mockResolvedValue([]);
  (getStudent360 as jest.Mock).mockRejectedValue({ response: { status: 404 } });
  (getAgentLog as jest.Mock).mockResolvedValue([]);
  (getTargets as jest.Mock).mockResolvedValue({ current: null, history: [], may_edit: false });
  (listApprovals as jest.Mock).mockResolvedValue([]);
  (getKnowledge as jest.Mock).mockResolvedValue({ today: '2026-12-02', documents: [], findings: [] });
  (getReports as jest.Mock).mockResolvedValue([]);
  (getApprovalCount as jest.Mock).mockResolvedValue(0);
  (postIntent as jest.Mock).mockResolvedValue({ outcome: 'done' });
  (getSystems as jest.Mock).mockResolvedValue({ generated_at: '2026-12-01T15:00:00.000Z', systems: [] });
  (checkSystems as jest.Mock).mockResolvedValue({ generated_at: '2026-12-01T15:00:00.000Z', systems: [] });
});
// Screens built for real render their own root instead of a placeholder (Today AO2.1, Setup AO3.4, Students AO4.1,
// Student 360 AO4.2, which shows its not-found state for the made-up ref this test uses).
const REAL: Partial<Record<ScreenId, string>> = { today: 'ops-today', setup: 'ops-setup', students: 'ops-students', student360: 'student360-error', approvals: 'ops-approvals', knowledge: 'ops-knowledge', admissions: 'admissions-loading', academics: 'academics-loading', payments: 'payments-loading', tfcAudit: 'tfc-loading', support: 'support-loading', communications: 'comms-loading', compliance: 'compliance-loading', reports: 'ops-reports', weeklyReport: 'weekly-loading', agent: 'workspace-loading' };

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;
beforeEach(() => { host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host); });
afterEach(() => { act(() => root.unmount()); host.remove(); });

/** Render a placeholder on its own: every screen is real since AO9.2, but the placeholder stays the fallback. */
async function renderPlaceholder(id: ScreenId): Promise<void> {
  await act(async () => { root.render(<MemoryRouter key={id} initialEntries={['/x/sample-ref']}><Routes><Route path="/x/:ref" element={<PlaceholderScreen id={id} />} /></Routes></MemoryRouter>); });
}
/** Render the route tree at a path and wait for the lazy layout to resolve. */
async function renderAt(path: string): Promise<void> {
  await act(async () => {
    root.render(
      // Keyed on the path: MemoryRouter ignores a changed initialEntries on re-render.
      <MemoryRouter key={path} initialEntries={[path]}>
        <Suspense fallback={<div data-testid="loading" />}>
          <Routes><Route path={OPS_BASE} element={<AdmissionsOpsLayout />}>{admissionsOpsChildRoutes()}</Route></Routes>
        </Suspense>
      </MemoryRouter>,
    );
  });
  for (let i = 0; i < 20 && host.querySelector('[data-testid="loading"]'); i++) {
    await act(async () => { await new Promise((r) => setTimeout(r, 10)); });
  }
  // Let Today's data call settle (lazy module, resolved promise, then the state update).
  for (let i = 0; i < 5; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
}
const q = (testId: string) => host.querySelector(`[data-testid="${testId}"]`);
const sectionBar = () => host.querySelector('nav[aria-label="Admissions and Ops sections"]');
const urlFor = (id: ScreenId) => (id === 'student360' ? `${OPS_BASE}/students/sample-ref` : screenHref(id));

describe('AO1.4 the Admissions & Ops route tree', () => {
  it.each(SCREENS.map((s) => [s.id]))('resolves %s inside the layout, with the section bar', async (id) => {
    await renderAt(urlFor(id as ScreenId));
    expect(q(REAL[id as ScreenId] ?? `ops-placeholder-${id}`)).not.toBeNull();
    expect(sectionBar()).not.toBeNull();
  });

  it('has 16 screens: 9 work sections, 4 tools and 3 opened from inside', () => {
    expect(SCREENS).toHaveLength(16);
    expect(WORK_SECTIONS.map((s) => s.title)).toEqual(['Today', 'Admissions', 'Students', 'Academics', 'Payments', 'Support', 'Communications', 'Compliance', 'Reports']);
    expect(TOOL_SECTIONS).toHaveLength(4);
    expect(SCREENS.filter((s) => s.place === 'inner').map((s) => s.id)).toEqual(['student360', 'tfcAudit', 'weeklyReport']);
  });

  it('highlights the owning section for screens opened from inside another', async () => {
    await renderAt(`${OPS_BASE}/payments/tfc-audit`);
    expect(q('ops-section-payments')?.getAttribute('aria-current')).toBe('page');
    expect(q('ops-section-today')?.getAttribute('aria-current')).toBeNull();
  });

  it('the active tab follows the URL, and only one tab is active', async () => {
    await renderAt(`${OPS_BASE}/students/abc`);
    expect(q('student360-error')).not.toBeNull();
    expect(q('ops-section-students')?.getAttribute('aria-current')).toBe('page');
    expect(host.querySelectorAll('[aria-current="page"]')).toHaveLength(1);
  });

  it('every screen is reachable by clicking: the rendered hrefs land on all 16 screens', async () => {
    const reached = new Set<string>();
    for (const s of SCREENS) {
      await renderAt(urlFor(s.id));
      for (const a of host.querySelectorAll('a[href]')) {
        const target = currentScreen(a.getAttribute('href') ?? '');
        if (target) reached.add(target.id);
      }
    }
    expect([...reached].sort()).toEqual(SCREENS.map((s) => s.id).sort());
  });

  // Every screen is real since AO9.2; the placeholder (still the fallback) is rendered on its own for its cross-links.
  it('the Student 360 cross-link opens an example record and says so', async () => {
    await renderPlaceholder('agent');
    const a = q('ops-crosslink-student360');
    expect(a?.getAttribute('href')).toBe(`${OPS_BASE}/students/example`);
    expect(a?.textContent).toBe('Student 360 (example record)');
  });

  it('Report a problem sits on every screen, on its own admissions_ops endpoint, not the Marketing one', async () => {
    for (const path of [OPS_BASE, `${OPS_BASE}/payments/tfc-audit`, `${OPS_BASE}/nope`]) {
      await renderAt(path);
      expect({ path, button: q('report-problem-open')?.textContent?.trim() }).toEqual({ path, button: 'Report a problem' });
    }
    expect(OPS_BUG_REPORT_ENDPOINT).toBe('/api/admin/admissions-ops/bug-report');
  });

  it('an unknown child path shows the not-found state inside the workspace', async () => {
    await renderAt(`${OPS_BASE}/nope`);
    expect(q('ops-not-found')).not.toBeNull();
    expect(sectionBar()).not.toBeNull();
  });

  it('no placeholder shows a figure of any kind', async () => {
    expect(SCREENS.filter((x) => !REAL[x.id])).toEqual([]);
    for (const s of SCREENS) {
      await renderPlaceholder(s.id);
      // Screen names are not figures ("Student 360" is a name), nor is the ref this test put in the URL.
      let text = (q(`ops-placeholder-${s.id}`)?.textContent ?? '').replace(/sample-ref/g, '');
      for (const t of SCREENS.map((x) => x.title)) text = text.split(t).join('');
      expect({ id: s.id, empty: text.length === 0, digits: /\d/.test(text) }).toEqual({ id: s.id, empty: false, digits: false });
    }
  });

  it('cross-links point where the demo links', async () => {
    await renderPlaceholder('agent');
    expect(q('ops-crosslink-tfcAudit')?.getAttribute('href')).toBe(`${OPS_BASE}/payments/tfc-audit`);
    expect(q('ops-crosslink-weeklyReport')?.getAttribute('href')).toBe(`${OPS_BASE}/reports/weekly-opportunity`);
  });
});

describe('the real admin route table wires the workspace the same way', () => {
  it('declares the layout route literally and mounts the child routes from this module', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', '..', '..', '..', 'routes', 'adminRoutes.tsx'), 'utf8');
    expect(src).toContain('<Route path="/admin/admissions-ops" element={<AdmissionsOpsLayout />}>{admissionsOpsChildRoutes()}</Route>');
    expect(src.split('\n').length).toBeLessThanOrEqual(500);
  });
});

describe('currentScreen', () => {
  it('maps paths to screens, most specific first, tolerating a trailing slash', () => {
    expect(currentScreen(`${OPS_BASE}`)?.id).toBe('today');
    expect(currentScreen(`${OPS_BASE}/`)?.id).toBe('today');
    expect(currentScreen(`${OPS_BASE}/students`)?.id).toBe('students');
    expect(currentScreen(`${OPS_BASE}/students/x-1`)?.id).toBe('student360');
    expect(currentScreen(`${OPS_BASE}/reports/weekly-opportunity`)?.id).toBe('weeklyReport');
    expect(currentScreen(`${OPS_BASE}/unknown`)).toBeNull();
    expect(currentScreen('/admin/dashboard')).toBeNull();
  });
});
