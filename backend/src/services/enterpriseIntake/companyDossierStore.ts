/**
 * companyDossierStore - where the dossier meets the database and Basecamp (2026-12-22).
 *
 * Kept apart from companyDossier so that module stays pure apart from its one network call.
 *
 *   - dossiersInLastDay: the count the daily cap is checked against, read from the dossiers
 *     already stored on intakes (research.dossier.generated_at). No new table.
 *   - dossierHtml: the dossier as part of the research comment on the client's Basecamp list.
 *   - rerunResearch: an admin asks for the research again (after a re-extraction, or because the
 *     first run had nothing). It clears the "done" marks so researchSoon runs it fresh and posts
 *     the new brief as a new comment. Ali's meeting brief and the options email are not resent:
 *     each has its own sent_at, which this does not touch.
 */
import { literal } from 'sequelize';
import EnterpriseIntake from '../../models/EnterpriseIntake';
import { Dossier, SECTIONS, factCount } from './companyDossier';
import { esc } from './enterpriseIntakeText';

export async function dossiersInLastDay(now = new Date()): Promise<number> {
  const since = new Date(now.getTime() - 24 * 60 * 60 * 1000).toISOString();
  return EnterpriseIntake.count({
    where: literal(`(research->'dossier'->>'generated_at') > ${EnterpriseIntake.sequelize!.escape(since)}`) as never,
  });
}

/** Host only, for a short visible link label. */
const hostOf = (url: string): string => {
  try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return 'source'; }
};

/** The dossier as Basecamp HTML. Empty string when there is none, so older research renders as before. */
export function dossierHtml(raw: unknown): string {
  const d = raw as Dossier | null | undefined;
  if (!d || !d.sections) return '';
  const parts = [
    `<br><div><strong>Public research dossier (AI web search, ${factCount(d)} facts, ${d.sources.length} sources)</strong></div>`,
    `<div><strong>Industry:</strong> ${esc(d.industry)}. <strong>Location:</strong> ${esc(d.location)}</div>`,
  ];
  for (const [key, label] of SECTIONS) {
    const facts = d.sections[key] || [];
    if (!facts.length) continue;
    parts.push(`<div><strong>${esc(label)}</strong></div>`, `<ul>${facts.map((f) => `<li>${esc(f.text)} ${
      f.source === 'interview' ? '(interview)' : `(<a href="${esc(f.source)}">${esc(hostOf(f.source))}</a>)`
    }</li>`).join('')}</ul>`);
  }
  if (d.dropped) parts.push(`<div><em>${d.dropped} statement(s) dropped because their source was not a page the search read.</em></div>`);
  return parts.join('');
}

export type RerunResult = 'queued' | 'missing' | 'not_interviewed' | 'running';

/** Clear the research marks and start it again. The caller (admin route) runs researchSoon. */
export async function rerunResearch(intakeId: string): Promise<RerunResult> {
  const i = await EnterpriseIntake.findByPk(intakeId);
  if (!i) return 'missing';
  if (!i.understanding_id) return 'not_interviewed';
  // 2026-12-22: never reset a run that is in flight (it would finish and then a second run would start).
  const { researchRunning } = await import('./researchClaim');
  if (researchRunning(i)) return 'running';
  await i.update({ researched_at: null, research_attempts: 0, bc_research_posted_at: null });
  const { researchSoon } = await import('./enterpriseIntakeResearch');
  researchSoon(intakeId);
  return 'queued';
}
