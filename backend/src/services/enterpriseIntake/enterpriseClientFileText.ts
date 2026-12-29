/**
 * The customer file as plain text, for the Claude tab SYNAPSE opens from E-Intake (EI1.1, used by EI1.4).
 *
 * Labelled sections, dates in Central time, research and pilot options written out in full (not
 * linked). It never carries a signed link: the file it renders has none, and any URL with a
 * token in it is cut as a second guard. Capped at TEXT_CAP characters, the long parts (transcript,
 * emails, calls) are cut first and the cut is said in words. Pure.
 */
import { isUnavailable, type ClientFile, type Section } from './enterpriseClientFile';
import type { ClientDetail } from './enterpriseClientDetail';
import { stripSignedLinks } from './enterpriseIntakeText';
import { buildPlanText } from './clientPlan/clientPlanText';
import { askText, optionsText, researchSourcesText, researchText } from './enterpriseClientFileResearch';

/** Signed links never leave the server in this text: one guard for the whole intake service (enterpriseIntakeText). */
export { stripSignedLinks };

export const TEXT_CAP = 150_000;
const TZ = 'America/Chicago';

const when = (v: unknown): string => {
  if (!v) return '';
  const d = new Date(v as string);
  if (Number.isNaN(d.getTime())) return String(v);
  return `${new Intl.DateTimeFormat('en-US', { timeZone: TZ, month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' }).format(d)} CT`;
};


/** The same guard over every string in a value (the JSON file E-Intake returns). Dates and numbers are kept as they are. */
export function stripSignedLinksDeep<T>(v: T): T {
  if (typeof v === 'string') return stripSignedLinks(v) as unknown as T;
  if (Array.isArray(v)) return v.map((x) => stripSignedLinksDeep(x)) as unknown as T;
  if (v && typeof v === 'object' && !(v instanceof Date)) {
    return Object.fromEntries(Object.entries(v as Record<string, unknown>).map(([k, x]) => [k, stripSignedLinksDeep(x)])) as T;
  }
  return v;
}

function asText(v: unknown, depth = 0): string {
  if (v === null || v === undefined || v === '') return 'none';
  if (typeof v === 'string') return v;
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  if (Array.isArray(v)) return v.length ? v.map((x) => `${'  '.repeat(depth)}- ${asText(x, depth + 1)}`).join('\n') : 'none';
  if (typeof v === 'object') {
    return Object.entries(v as Record<string, unknown>)
      .filter(([, x]) => x !== null && x !== undefined && x !== '')
      .map(([k, x]) => `${'  '.repeat(depth)}${k}: ${typeof x === 'object' ? `\n${asText(x, depth + 1)}` : asText(x, depth + 1)}`)
      .join('\n') || 'none';
  }
  return String(v);
}

const sectionText = <T>(s: Section<T>, draw: (x: T) => string): string =>
  isUnavailable(s) ? `(could not be read: ${s.unavailable})` : draw(s);

const block = (title: string, body: string) => `## ${title}\n${body.trim() || 'none'}\n`;

/** Long parts, cut first when the file is over the cap. */
function cut(s: string, max: number, what: string): string {
  return s.length <= max ? s : `${s.slice(0, max)}\n[${what} cut at ${max.toLocaleString('en-US')} characters]`;
}

/**
 * 2026-12-22 (Ali: "harden the process as part of the spine"): where every field of the client record goes in this
 * file. Typed against ClientDetail, so a field added to the admin page's record does not compile until someone decides
 * here whether the SYNAPSE E-Intake tab gets it. enterpriseClientFileCoverage.test.ts checks each "rendered" claim.
 */
const RESEARCH_STATE_TEXT: Record<ClientDetail['researchState'], string> = {
  not_interviewed: 'not started (no interview yet)', waiting: 'waiting for the sweep', running: 'running now', done: 'done',
  gave_up: 'GAVE UP after every allowed attempt; use Research again on the admin page',
};

export const FILE_TEXT_COVERAGE: Record<keyof ClientDetail, string> = {
  id: 'rendered: Links (the Enterprise profile URL)',
  company: 'rendered: title', fullName: 'rendered: Contact', role: 'rendered: Contact', email: 'rendered: Contact', phone: 'rendered: Contact',
  website: 'rendered: head', department: 'rendered: head', stage: 'rendered: head', createdAt: 'rendered: head', interviewedAt: 'rendered: head',
  interviewedVia: 'rendered: head', engagement: 'rendered: head', engagementOverride: 'rendered: head', leadId: 'rendered: head', callConsent: 'rendered: head',
  service: 'rendered: What they told us', startTiming: 'rendered: What they told us', peopleCount: 'rendered: What they told us',
  hoursPerWeek: 'rendered: What they told us', hoursPerYear: 'rendered: What they told us', process: 'rendered: What they told us',
  requiredReturn: 'rendered: What they told us', otherDeciders: 'rendered: What they told us',
  writeup: 'rendered: Interview write-up', transcript: 'rendered: Interview transcript',
  research: 'rendered: Research, Ask in the meeting, Research sources', pilotOptions: 'rendered: Pilot options',
  researchState: 'rendered: head', researchAttempts: 'rendered: head',
  optionsEmail: 'rendered: Options email', proposal: 'rendered: Proposal', signedAt: 'rendered: Signed / lost', lostAt: 'rendered: Signed / lost',
  lostReason: 'rendered: Signed / lost', plan: 'rendered: Meeting, Files they shared at booking, Timeline', businessAccount: 'rendered: Business account',
  basecampUrl: 'rendered: Links', projectUrl: 'rendered: Links',
  pricePlaceholder: 'not rendered: a fixed token for the proposal editor, not customer data',
};

export function renderClientFileText(f: ClientFile, cap = TEXT_CAP): string {
  const b = f.base;
  const head = isUnavailable(b)
    ? `# Enterprise customer file\n(The main record could not be read: ${b.unavailable})\n`
    : [
      `# ${b.company || b.fullName}: Enterprise customer file`,
      `Contact: ${b.fullName}${b.role ? `, ${b.role}` : ''} <${b.email}>${b.phone ? `, ${b.phone}` : ''}`,
      `Website: ${b.website || 'none'} · Department: ${b.department || 'none'} · Stage: ${b.stage}`,
      `Booked: ${when(b.createdAt)} · Interviewed: ${when(b.interviewedAt) || 'not yet'}${b.interviewedVia ? ` (${b.interviewedVia === 'call' ? 'phone' : 'typed'})` : ''}`,
      `Research: ${RESEARCH_STATE_TEXT[b.researchState]}${b.researchAttempts ? ` (${b.researchAttempts} ${b.researchAttempts === 1 ? 'attempt' : 'attempts'})` : ''}`,
      `Engagement: ${b.engagement}${b.engagementOverride ? ' (set by staff)' : ' (from their form)'} · Lead: ${b.leadId ?? 'none'} · Call consent: ${b.callConsent ? 'yes' : 'no'}`,
    ].join('\n') + '\n';

  const parts: Array<[string, string, number | null]> = [];
  if (!isUnavailable(b)) {
    parts.push(['What they told us', asText({ process: b.process, people: b.peopleCount, hoursPerWeek: b.hoursPerWeek, hoursPerYear: b.hoursPerYear,
      start: b.startTiming, service: b.service, requiredReturn: b.requiredReturn, otherDeciders: b.otherDeciders }), null]);
    parts.push(['Interview write-up', b.writeup.map((w) => `- ${w.dimension}: ${w.value}`).join('\n'), null]);
    // 2026-12-22: written out like the admin Research tab, so the E-Intake tab reads the dossier, not a key dump.
    parts.push(['Research', researchText(b.research, when, (v) => asText(v)), null]);
    parts.push(['Ask in the meeting', askText(b.research) || 'none', null]);
    parts.push(['Pilot options (internal)', optionsText(b.pilotOptions, b.hoursPerYear), null]);
    parts.push(['Meeting', b.plan.meeting ? `${when(b.plan.meeting.start)}${b.plan.meeting.link ? ` · ${b.plan.meeting.link}` : ''}` : 'not booked', null]);
    parts.push(['Options email (internal)', b.optionsEmail.subject ? `Sent: ${when(b.optionsEmail.sentAt) || 'not sent'}\nSubject: ${b.optionsEmail.subject}\n${b.optionsEmail.body || ''}` : 'none', null]);
    parts.push(['Proposal (internal)', b.proposal.subject ? `Drafted: ${when(b.proposal.draftedAt)} · Sent: ${when(b.proposal.sentAt) || 'not sent'}\nSubject: ${b.proposal.subject}\n${b.proposal.body || ''}` : 'none', null]);
    parts.push(['Signed / lost', [b.signedAt ? `Signed ${when(b.signedAt)}` : '', b.lostAt ? `Lost ${when(b.lostAt)}: ${b.lostReason || ''}` : ''].filter(Boolean).join('\n') || 'neither', null]);
    parts.push(['Files they shared at booking', b.plan.files.map((x) => `- ${x.name} (${x.size} bytes, ${when(x.uploadedAt)})`).join('\n'), null]);
    parts.push(['Business account', b.businessAccount ? asText(b.businessAccount) : 'none', null]);
  }
  parts.push(['Their own research notes', asText(f.clientResearch), null]);
  parts.push(['Command Center and demo build', `${f.build.state}${f.build.startedAt ? `, started ${when(f.build.startedAt)}` : ''}${f.build.reason ? `, reason: ${f.build.reason}` : ''}`, null]);
  parts.push(['Build plan (internal)', sectionText(f.buildPlan, buildPlanText), null]);
  parts.push(['Client portal', sectionText(f.portal, (p) => !p ? 'no business account yet' :
    [`Switched ${p.enabled ? 'on' : 'off'} · stage ${p.stage || 'none'} · training seats ${p.trainingSeats ?? 'none'}`,
      ...Object.entries(p.sections).map(([k, rows]) => `${k}: ${rows.length ? `\n${rows.map((r) => `- ${r.title}${r.status ? ` [${r.status}]` : ''}${r.date ? ` (${when(r.date)})` : ''}`).join('\n')}` : 'none'}`)].join('\n')), null]);
  parts.push(['Timeline', f.timeline.map((t) => `- ${when(t.at)}: ${t.what}`).join('\n'), null]);
  parts.push(['Links', asText({ enterpriseProfile: f.urls.enterprise, basecampList: f.urls.basecampList, basecampProject: f.urls.basecampProject, website: f.urls.website }), null]);
  if (!isUnavailable(b)) parts.push(['Research sources', researchSourcesText(b.research) || 'none', null]);
  // The long, cuttable parts go last so the head and the decisions always survive the cap.
  parts.push(['Emails with them', sectionText(f.emails, (es) => es.map((e) => `### ${when(e.at)} · ${e.from} · ${e.subject}\n${e.text}`).join('\n\n')), 40_000]);
  parts.push(['Calls with them', sectionText(f.calls, (cs) => cs.map((c) => `### ${when(c.at)}${c.direction ? ` · ${c.direction}` : ''}${c.status ? ` · ${c.status}` : ''}\n${c.transcript}`).join('\n\n')), 30_000]);
  if (!isUnavailable(b)) parts.push(['Interview transcript', asText(b.transcript), 40_000]);

  const render = (squeeze: boolean) => stripSignedLinks(head + '\n' + parts.map(([t, body, max]) =>
    block(t, squeeze && max ? cut(body, max, t.toLowerCase()) : body)).join('\n'));
  let out = render(false);
  if (out.length > cap) out = render(true);
  if (out.length > cap) out = `${out.slice(0, cap)}\n[file cut at ${cap.toLocaleString('en-US')} characters]`;
  return out;
}
