/**
 * Saved views (AO4.1): a person's named filter sets on the Students screen. Every read and write is scoped to the
 * owner (the signed-in person's email), so one person can never see, change or delete another's view. Saving a name
 * that exists updates it (unique on owner + screen + name, upserted), so a double-click or a retry leaves one view.
 * A stored view whose filters no longer validate is skipped and logged, never returned half-formed.
 */
import AdmissionsOpsSavedView from '../../../models/AdmissionsOpsSavedView';
import { ViewFilters } from './studentsSchema';

export interface SavedView { id: string; name: string; filters: ViewFilters; updated_at: string }
const SCREEN = 'students';

export async function listViews(owner: string): Promise<SavedView[]> {
  const rows = await AdmissionsOpsSavedView.findAll({ where: { owner, screen: SCREEN }, order: [['name', 'ASC']], limit: 50 });
  const out: SavedView[] = [];
  for (const r of rows) {
    const f = ViewFilters.safeParse(r.filters);
    if (!f.success) {
      console.warn(JSON.stringify({ timestamp: new Date().toISOString(), level: 'warn', service: 'backend', event: 'admissions_ops_saved_view_invalid',
        outcome: 'failure', error_class: 'ContractViolation', context: { id: r.id } }));
      continue;
    }
    out.push({ id: r.id, name: r.name, filters: f.data, updated_at: new Date(r.updated_at).toISOString() });
  }
  return out;
}

export async function saveView(owner: string, name: string, filters: ViewFilters): Promise<SavedView> {
  const now = new Date();
  // ON CONFLICT (owner, screen, name): the unique index, so a second save updates instead of inserting.
  await AdmissionsOpsSavedView.upsert({ owner, screen: SCREEN, name, filters, updated_at: now },
    { conflictFields: ['owner', 'screen', 'name'], fields: ['filters', 'updated_at'] });
  const row = await AdmissionsOpsSavedView.findOne({ where: { owner, screen: SCREEN, name } });
  if (!row) throw new Error('saved view missing after upsert');
  return { id: row.id, name: row.name, filters, updated_at: new Date(row.updated_at).toISOString() };
}

/** Deletes only the owner's own view. 'gone' when it does not exist or is someone else's (the same answer, on purpose). */
export async function deleteView(owner: string, id: string): Promise<'deleted' | 'gone'> {
  const n = await AdmissionsOpsSavedView.destroy({ where: { id, owner, screen: SCREEN } });
  return n > 0 ? 'deleted' : 'gone';
}
