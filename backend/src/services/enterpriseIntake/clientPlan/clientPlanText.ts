/** The build plan as plain text, for the customer file SYNAPSE's E-Intake tab reads. PURE. */
import type { ClientPlanReviewData } from './clientPlanActions';

export function buildPlanText(r: ClientPlanReviewData): string {
  const p = r.plan;
  const state = !r.project ? 'no build project yet'
    : r.running ? 'being written now'
      : p?.status === 'approved' ? `approved by ${p.approved_by || 'an admin'}`
        : r.storiesOnBoard ? 'tasks were loaded without this review'
          : p?.status === 'failed' ? `the last try failed (${p.error_class || 'unknown'}); the server log has the detail`
            : p ? 'WAITING FOR ALI: approve it on the client page, Demo tab' : 'not written yet';
  const list = (title: string, rows: string[]) => (rows.length ? [title, ...rows.map((x) => `- ${x}`)] : []);
  return [
    `State: ${state}`,
    `Live plan: ${r.published ? `version ${r.published.version}, ${r.published.stories} stories` : 'none'} · Stories on the board: ${r.storiesOnBoard}`,
    ...(p?.version ? [`Plan version ${p.version}: ${p.stories} stories, ${p.requirements} requirements`] : []),
    ...list('To check:', (p?.flags || []).flatMap((f) => [f.message, ...f.details.map((d) => `  ${d}`)])),
    ...list('Decisions:', r.notes.decisions.map((d) => `${d.question}: ${d.answer}`)),
    ...(r.notes.kickoff ? ['Kickoff notes:', r.notes.kickoff] : []),
    ...(r.outline ? r.outline.releases.flatMap((x) => list(`${x.name}:`, x.stories.map((s) => `${s.id} ${s.title}`))) : []),
    ...(r.pages ? [`Hosted pages: ${r.pages.state}`] : []),
  ].join('\n');
}
