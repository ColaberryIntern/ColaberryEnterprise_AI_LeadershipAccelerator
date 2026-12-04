/**
 * enterpriseIntakeStepArtifacts: the two pages every intake checklist step carries before it may close (BT1.4).
 * A ONE-PAGE visual (where the client stands and the step's key facts at a glance) and a document (the step's full
 * record). Pure: HTML strings from what the intake row already holds; ticketPdf renders them, the gate attaches them.
 *
 * Self-contained pages (inline CSS, no images, no scripts, no links that load anything), so the renderer can refuse
 * every network request. Text is escaped; signed links are stripped; transcripts and long fields are capped.
 * Internal material (pilot options, the proposal) appears here because these PDFs live only on Ali's intake list,
 * never on a client surface.
 */
import type EnterpriseIntake from '../../models/EnterpriseIntake';
import { CHECKLIST, checklistTitle } from './enterpriseIntakeChecklist';
import { esc, stripSignedLinks } from './enterpriseIntakeText';

export interface WriteupItem { dimension: string; value: string }
export interface StepPage { name: string; html: string }
export interface StepArtifacts { visual: StepPage; document: StepPage }

type Intake = Partial<EnterpriseIntake> & Pick<EnterpriseIntake, 'id' | 'company' | 'full_name'>;
interface Research { summary?: string; industry?: string; size_signals?: string; systems?: string[]; open_questions?: string[]; news?: Array<{ headline: string; why_it_matters: string }>; ai_trends?: Array<{ headline: string; why_it_matters: string }> }
interface PilotOption { title?: string; service?: string; what_it_does?: string; success_measure?: string; first_step?: string; why_this_fits?: string }

const TRANSCRIPT_CAP = 40_000;
const FIELD_CAP = 6_000;

const t = (v: unknown, cap = FIELD_CAP): string => {
  const s = stripSignedLinks(String(v ?? '')).trim();
  return esc(s.length > cap ? `${s.slice(0, cap)} ... [cut at ${cap.toLocaleString('en-US')} characters]` : s) || 'not stated';
};
const when = (d: unknown): string => {
  if (!d) return 'not yet';
  const x = new Date(d as string);
  if (Number.isNaN(x.getTime())) return 'not yet';
  return `${new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' }).format(x)} CT`;
};
const yearly = (h: unknown) => (h === null || h === undefined || h === '' ? 'not stated' : `${Math.round(Number(h) * 52).toLocaleString('en-US')}`);

/** A file-name-safe slug of the company; the step and kind make each artifact name unique on its list. */
export function slug(company: unknown): string {
  return String(company ?? '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'client';
}

const CSS = "body{font:13px/1.45 'Segoe UI',Arial,sans-serif;color:#1a1a1a;margin:0;padding:22px}.band{font-size:11px;letter-spacing:.08em;text-transform:uppercase;color:#2E6A86;font-weight:700}h1{font-size:22px;margin:4px 0 2px}h2{font-size:15px;margin:16px 0 6px;color:#2E6A86}.k{color:#666;margin:0 0 12px}.steps{display:flex;gap:4px;margin:12px 0}.s{flex:1;border-radius:6px;padding:6px 4px;font-size:10.5px;text-align:center;background:#f1f1f0;color:#777}.s.done{background:#e3f4e7;color:#1f7a35;font-weight:700}.s.now{background:#2E6A86;color:#fff;font-weight:700}.tiles{display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin:10px 0}.tile{border:1px solid #e4e4e3;border-radius:8px;padding:8px}.tile b{display:block;font-size:10.5px;color:#666;text-transform:uppercase;letter-spacing:.04em}.tile span{font-size:14px;font-weight:600}table{border-collapse:collapse;width:100%}td,th{border-bottom:1px solid #e4e4e3;padding:5px 8px;text-align:left;vertical-align:top}th{width:30%;color:#555;font-weight:600}.pre{white-space:pre-wrap}.foot{margin-top:14px;font-size:11px;color:#777}";
const page = (title: string, body: string) => `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${esc(title)}</title><style>${CSS}</style></head><body>${body}</body></html>`;

function ladder(key: string): string {
  const at = CHECKLIST.findIndex((s) => s.key === key);
  return `<div class="steps">${CHECKLIST.map((s, n) => `<div class="s ${n < at ? 'done' : n === at ? 'now' : ''}">${esc(s.title.split(/[:(]/)[0].slice(0, 28))}</div>`).join('')}</div>`;
}

const tiles = (xs: Array<[string, unknown]>) =>
  `<div class="tiles">${xs.slice(0, 9).map(([k, v]) => `<div class="tile"><b>${esc(k)}</b><span>${t(v, 140)}</span></div>`).join('')}</div>`;
const rows = (xs: Array<[string, unknown]>) => `<table>${xs.map(([k, v]) => `<tr><th>${esc(k)}</th><td class="pre">${t(v)}</td></tr>`).join('')}</table>`;
const bullets = (xs: unknown[] | undefined) => (xs && xs.length ? `<ul>${xs.map((x) => `<li>${t(x, 600)}</li>`).join('')}</ul>` : '<p>none</p>');

function formAnswers(i: Intake): Array<[string, unknown]> {
  return [
    ['Name', i.full_name], ['Role', i.role], ['Email', i.email], ['Phone', i.phone], ['AI may call', i.call_consent ? 'yes' : 'no'],
    ['Website', i.website], ['Service', i.service], ['Department', i.department], ['When they want to start', i.start_timing],
    ['People who do it today', i.people_count], ['Hours a week in total', i.hours_per_week], ['Hours a year', yearly(i.hours_per_week)],
    ['What AI needs to return', i.required_return], ['Who else decides', i.other_deciders], ['The process', i.process],
  ];
}

function writeup(items: WriteupItem[]): string {
  if (!items.length) return '<p>The write-up found nothing to record.</p>';
  const g = new Map<string, string[]>();
  for (const it of items) g.set(String(it.dimension || 'other').replace(/_/g, ' '), [...(g.get(String(it.dimension || 'other').replace(/_/g, ' ')) || []), it.value]);
  return [...g].map(([k, vs]) => `<h2>${esc(k.charAt(0).toUpperCase() + k.slice(1))}</h2>${bullets(vs)}`).join('');
}

function options(opts: PilotOption[]): string {
  if (!opts.length) return '<p>No pilot options drafted yet.</p>';
  return opts.map((o, n) => `<h2>Option ${n + 1}: ${t(o.title, 120)} (${t(o.service, 20)})</h2>${rows([['What it does', o.what_it_does], ['Success measure', o.success_measure], ['First step', o.first_step], ['Why it fits', o.why_this_fits]])}`).join('');
}

const timeline = (i: Intake): Array<[string, unknown]> => [
  ['Form', when(i.createdAt)], ['Interview', when(i.interviewed_at)], ['Research', when(i.researched_at)],
  ['Options email sent', when(i.options_email_sent_at)], ['Meeting', when(i.meeting_start)], ['Proposal drafted', when(i.proposal_drafted_at)],
  ['Proposal sent', when(i.proposal_sent_at)], ['Signed', when(i.signed_at)], ['Lost', i.lost_at ? `${when(i.lost_at)}: ${i.lost_reason || ''}` : 'no'],
];

/** The key facts on each step's one-page visual, and the full record in its document. */
function content(i: Intake, key: string, items: WriteupItem[]): { facts: Array<[string, unknown]>; doc: string } {
  const r = (i.research || {}) as Research;
  const opts = (Array.isArray(i.pilot_options) ? i.pilot_options : []) as PilotOption[];
  switch (key) {
    case 'form':
      return { facts: [['Contact', `${i.full_name}, ${i.role || ''}`], ['Service', i.service], ['Department', i.department], ['People', i.people_count], ['Hours a week', i.hours_per_week], ['Hours a year', yearly(i.hours_per_week)], ['Start', i.start_timing], ['Who else decides', i.other_deciders], ['AI may call', i.call_consent ? 'yes' : 'no']], doc: `<h2>Every form answer</h2>${rows(formAnswers(i))}` };
    case 'interview': {
      const dims = new Set(items.map((x) => x.dimension)).size;
      return {
        facts: [['Interviewed', when(i.interviewed_at)], ['How', i.interviewed_via === 'call' ? 'phone call' : 'typed chat'], ['Facts recorded', items.length], ['Topics covered', dims], ['Transcript', i.transcript ? `${String(i.transcript).length.toLocaleString('en-US')} characters` : 'none kept']],
        doc: `<h2>Write-up</h2>${writeup(items)}<h2>Transcript</h2><div class="pre">${t(i.transcript, TRANSCRIPT_CAP)}</div>`,
      };
    }
    case 'research':
      return {
        facts: [['Industry', r.industry], ['Size', r.size_signals], ['Systems', (r.systems || []).join(', ') || 'none found'], ['News picked', (r.news || []).length], ['Open questions', (r.open_questions || []).length], ['Pilot options', opts.length]],
        doc: `<h2>Summary</h2><p>${t(r.summary)}</p>${rows([['Industry', r.industry], ['Size signals', r.size_signals]])}<h2>Systems</h2>${bullets(r.systems)}<h2>Open questions</h2>${bullets(r.open_questions)}<h2>News</h2>${bullets((r.news || []).map((n) => `${n.headline}: ${n.why_it_matters}`))}<h2>AI trends</h2>${bullets((r.ai_trends || []).map((n) => `${n.headline}: ${n.why_it_matters}`))}<h2>Draft pilot options (internal)</h2>${options(opts)}`,
      };
    case 'options':
      return {
        facts: [['Options', opts.length], ...opts.slice(0, 3).map((o, n) => [`Option ${n + 1}`, `${o.title} (${o.service})`] as [string, unknown]), ['Options email sent', when(i.options_email_sent_at)]],
        doc: `${options(opts)}<h2>Options email</h2>${rows([['Subject', i.options_email_subject], ['Body', i.options_email_body], ['Sent', when(i.options_email_sent_at)]])}`,
      };
    case 'meeting':
      return { facts: [['Meeting', when(i.meeting_start)], ['Ends', when(i.meeting_end)], ['Notes posted', when(i.bc_meeting_posted_at)]], doc: rows([['Starts', when(i.meeting_start)], ['Ends', when(i.meeting_end)], ['Notes posted on the list', when(i.bc_meeting_posted_at)]]) };
    case 'proposal':
    case 'approve':
      return {
        facts: [['Proposal', i.proposal_subject], ['Drafted', when(i.proposal_drafted_at)], ['Sent', when(i.proposal_sent_at)]],
        doc: `<h2>Proposal (internal)</h2>${rows([['Subject', i.proposal_subject], ['Drafted', when(i.proposal_drafted_at)], ['Sent', when(i.proposal_sent_at)], ['Body', i.proposal_body]])}`,
      };
    default:
      return { facts: [['Signed', when(i.signed_at)], ['Lost', i.lost_at ? when(i.lost_at) : 'no'], ['Client project', i.bc_project_id || 'not yet'], ['Business account', i.org_id ? 'linked' : 'not linked']], doc: rows([['Signed', when(i.signed_at)], ['Lost', i.lost_at ? `${when(i.lost_at)}: ${i.lost_reason || ''}` : 'no'], ['Client project', i.bc_project_id || 'not yet']]) };
  }
}

export function stepArtifacts(i: Intake, key: string, items: WriteupItem[] = [], now = new Date()): StepArtifacts {
  const step = CHECKLIST.find((s) => s.key === key);
  if (!step) throw new Error(`unknown checklist step ${key}`);
  const title = checklistTitle(step);
  const base = `${slug(i.company)}-${key}`;
  const { facts, doc } = content(i, key, items);
  const head = `<div class="band">Colaberry Enterprise Intake</div><h1>${esc(i.company || 'Unknown company')}: ${esc(title)}</h1><p class="k">${esc(i.full_name)} · recorded ${esc(when(now))}</p>`;
  return {
    visual: { name: `${base}-visual.pdf`, html: page(`${title} visual`, `${head}${ladder(key)}${tiles(facts)}<div class="foot">The full record is in the document PDF on this to-do, and on the Enterprise client page.</div>`) },
    document: { name: `${base}-document.pdf`, html: page(`${title} document`, `${head}${doc}<h2>Timeline</h2>${rows(timeline(i))}`) },
  };
}
