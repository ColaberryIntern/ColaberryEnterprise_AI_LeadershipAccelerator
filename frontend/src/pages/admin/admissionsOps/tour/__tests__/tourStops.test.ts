import fs from 'fs';
import path from 'path';
import { SCREENS, type ScreenId } from '../../screens';
import { SAMPLE_STUDENT, TICKETS_URL, TOUR_STOPS, screenNumber } from '../tourStops';

const OPS = path.join(__dirname, '..', '..');
const read = (...p: string[]) => fs.readFileSync(path.join(OPS, ...p), 'utf8');
const folder = (dir: string) => fs.readdirSync(path.join(OPS, dir)).filter((f) => /\.tsx$/.test(f)).map((f) => read(dir, f)).join('\n');

/** Where each screen's elements are written. Names must come from the step's own screen, not from anywhere. */
const SOURCE: Record<ScreenId, () => string> = {
  today: () => folder('today'), admissions: () => folder('admissions'),
  students: () => read('students', 'StudentsScreen.tsx') + read('students', 'StudentsSide.tsx') + read('OpsSearchBox.tsx'),
  student360: () => ['Student360Screen', 'Student360Cards', 'Student360History', 'Student360Side'].map((f) => read('students', `${f}.tsx`)).join('\n'),
  academics: () => folder('academics'), payments: () => read('payments', 'PaymentsScreen.tsx'), tfcAudit: () => read('payments', 'TfcAuditScreen.tsx'),
  support: () => folder('support'), communications: () => folder('communications'), compliance: () => folder('compliance'),
  reports: () => read('reports', 'ReportsScreen.tsx'), weeklyReport: () => read('reports', 'WeeklyReportScreen.tsx'),
  agent: () => read('agent', 'AgentScreen.tsx'), approvals: () => folder('approvals'), knowledge: () => folder('knowledge'), setup: () => folder('setup'),
};

/** Names built in code, each with the literal that makes the value real. */
const BUILT: Record<string, [string, string]> = {
  'today-lens-all': ['data-testid={`today-lens-${l.id}`}', "id: 'all'"],
  'history-filter-all': ["data-testid={`history-filter-${key ?? 'all'}`}", 'chip(null,'],
  'approvals-tab-open': ['data-testid={`approvals-tab-${t.id}`}', "id: 'open'"],
};

const onScreens = TOUR_STOPS.filter((s) => s.screen);

describe('the tour stops', () => {
  it('cover every screen exactly once, between a welcome and a finish', () => {
    expect(onScreens.map((s) => s.screen).sort()).toEqual(SCREENS.map((s) => s.id).sort());
    expect(TOUR_STOPS[0].id).toBe('welcome');
    expect(TOUR_STOPS[TOUR_STOPS.length - 1].id).toBe('finish');
    expect(new Set(TOUR_STOPS.map((s) => s.id)).size).toBe(TOUR_STOPS.length);
  });

  it('are numbered like the PDF guide', () => {
    expect(onScreens.map((s) => s.id)).toEqual(['today', 'students', 'student360', 'support', 'admissions', 'academics', 'payments', 'tfcAudit',
      'communications', 'compliance', 'reports', 'weeklyReport', 'approvals', 'knowledge', 'agent', 'setup']);
    expect(screenNumber(0)).toBeNull();
    expect(screenNumber(4)).toEqual({ n: 4, of: 16 });
    expect(screenNumber(TOUR_STOPS.length - 1)).toBeNull();
  });

  it.each(onScreens.map((s) => [s.id, s] as const))('%s points only at elements its own screen renders', (_id, stop) => {
    const src = SOURCE[stop.screen as ScreenId]();
    expect(stop.tries.length).toBeGreaterThan(0);
    for (const t of stop.tries) {
      expect(t.targets.length).toBeGreaterThan(0);
      for (const name of t.targets) {
        const parts = BUILT[name] ?? [`data-testid="${name}"`];
        for (const part of parts) expect({ name, found: src.includes(part) }).toEqual({ name, found: true });
      }
    }
  });

  it('end at the Report a problem button and the AO11 ticket list', () => {
    const src = fs.readFileSync(path.join(OPS, '..', 'marketing', 'bugReport', 'ReportAProblem.tsx'), 'utf8');
    expect(TOUR_STOPS[TOUR_STOPS.length - 1].tries[0].targets).toEqual(['report-problem-open']);
    expect(src).toContain('data-testid="report-problem-open"');
    expect(TICKETS_URL).toMatch(/^https:\/\/app\.basecamp\.com\//);
  });

  it('open only the sample student, and only Support carries a warning before it opens', () => {
    expect(TOUR_STOPS.filter((s) => s.ref).map((s) => [s.screen, s.ref])).toEqual([['student360', SAMPLE_STUDENT]]);
    expect(SAMPLE_STUDENT).toMatch(/^sample-/);
    expect(TOUR_STOPS.filter((s) => s.openWarning).map((s) => s.id)).toEqual(['support']);
  });

  it('use no em or en dashes', () => {
    expect(JSON.stringify(TOUR_STOPS)).not.toMatch(/[–—]/);
  });
});
