/**
 * Students filters (AO4.1), pure. A filter only ever compares a row's own stated value; nothing is computed from
 * another status. Rows with something open come first, as the demo shows them.
 */
import type { StudentRow, ViewFilters } from '../../../../services/admissionsOpsStudentsApi';

export type FilterKey = 'program' | 'cohort' | 'academic' | 'contract' | 'payment_plan';
export const FILTER_LABEL: Record<FilterKey, string> = { program: 'Program', cohort: 'Cohort', academic: 'Academic', contract: 'Contract', payment_plan: 'Payment plan' };

const valueOf = (r: StudentRow, k: FilterKey): string | null =>
  k === 'academic' ? r.academic.value : k === 'contract' ? r.contract.value : k === 'cohort' ? r.cohort : r[k];

/** The choices each filter offers: the distinct values present, sorted. */
export function options(rows: StudentRow[], k: FilterKey): string[] {
  return [...new Set(rows.map((r) => valueOf(r, k)).filter((v): v is string => !!v))].sort((a, b) => a.localeCompare(b));
}

export function applyFilters(rows: StudentRow[], f: ViewFilters): StudentRow[] {
  const keys = Object.keys(FILTER_LABEL) as FilterKey[];
  const kept = rows.filter((r) => keys.every((k) => !f[k] || valueOf(r, k) === f[k])
    && (!f.priority || r.priority === f.priority)
    && (!f.attention_only || r.needs_attention !== null));
  return [...kept.filter((r) => r.needs_attention), ...kept.filter((r) => !r.needs_attention)];
}

/** Only the filters that are set, so a saved view stores exactly what the person chose. */
export function compact(f: ViewFilters): ViewFilters {
  return Object.fromEntries(Object.entries(f).filter(([, v]) => v !== undefined && v !== '' && v !== false)) as ViewFilters;
}
