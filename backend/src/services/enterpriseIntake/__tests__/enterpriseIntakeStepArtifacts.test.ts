/**
 * BT1.4: every checklist step's two pages: a one-page visual and a document, self-contained and safe.
 */
import { CHECKLIST } from '../enterpriseIntakeChecklist';
import { slug, stepArtifacts } from '../enterpriseIntakeStepArtifacts';

const intake: any = {
  id: 'i-1', company: 'Middlesex Glass', full_name: 'Dana Reyes', role: 'Controller', email: 'dana@mx.test', service: 'Build',
  department: 'Accounting', people_count: 3, hours_per_week: 39, start_timing: 'This quarter', process: 'Pay applications by hand.',
  interviewed_at: new Date('2026-12-04T15:00:00Z'), interviewed_via: 'chat', transcript: 'AI: Hi\nThem: Hello',
  research: { summary: 'Glass contractor.', industry: 'Construction', size_signals: '120 staff', systems: ['Sage 300'], news: [{ headline: 'New plant', why_it_matters: 'Growth' }] },
  pilot_options: [{ title: 'Pay app builder', service: 'Build', what_it_does: 'Drafts G702', success_measure: 'Hours', first_step: 'Pull SOVs', why_this_fits: 'Repeated' }],
  createdAt: new Date('2026-12-04T14:00:00Z'),
};

it.each(CHECKLIST.map((s) => [s.key]))('%s: two distinct, named, self-contained pages', (key) => {
  const a = stepArtifacts(intake, key, [{ dimension: 'systems', value: 'Sage 300' }]);
  expect(a.visual.name).toBe(`middlesex-glass-${key}-visual.pdf`);
  expect(a.document.name).toBe(`middlesex-glass-${key}-document.pdf`);
  for (const p of [a.visual, a.document]) {
    expect(p.html.startsWith('<!DOCTYPE html>')).toBe(true);
    expect(p.html).not.toMatch(/<script|<img|<link|src=|@import|url\(/i); // nothing that could load anything
    expect(p.html).toContain('Middlesex Glass');
  }
  expect(a.visual.html).not.toBe(a.document.html);
});

it('the form document holds every answer; research and interview hold their records', () => {
  expect(stepArtifacts(intake, 'form').document.html).toContain('Pay applications by hand.');
  expect(stepArtifacts(intake, 'research').document.html).toContain('Pay app builder');
  const iv = stepArtifacts(intake, 'interview', [{ dimension: 'current_workflow', value: 'Excel SOVs' }]).document.html;
  expect(iv).toContain('Excel SOVs');
  expect(iv).toContain('Them: Hello');
});

it('hostile text is escaped, signed links stripped, and a huge transcript is cut with a note', () => {
  const evil = { ...intake, company: '<script>x</script>', transcript: `https://e.test/v#t=SECRET ${'z'.repeat(50_000)}` };
  const a = stepArtifacts(evil, 'interview');
  expect(a.visual.html).not.toContain('<script>x');
  expect(a.document.html).not.toContain('SECRET');
  expect(a.document.html).toContain('[cut at 40,000 characters]');
});

it('an empty intake still renders (nothing stated, nothing drafted)', () => {
  const a = stepArtifacts({ id: 'i-2', company: '', full_name: 'X' }, 'research');
  expect(a.visual.name).toBe('client-research-visual.pdf');
  expect(a.document.html).toContain('No pilot options drafted yet.');
});

it('slug is file-name safe', () => {
  expect(slug('Café & Co. / "Glass"')).toBe('cafe-co-glass');
  expect(slug(null)).toBe('client');
});

it('an unknown step is refused', () => {
  expect(() => stepArtifacts(intake, 'nope')).toThrow('nope');
});
