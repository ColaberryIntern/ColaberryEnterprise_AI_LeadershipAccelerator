import api from '../utils/api';
import { parseNeedsYouRows, type NeedsYouApiRow } from '../adminOs/needsYou';

/** GET /api/admin/needs-you (AN3.1): one count per queue this viewer may work. Backend: routes/admin/needsYouRoutes.ts. */
export const NEEDS_YOU_PATH = '/api/admin/needs-you';

/**
 * `quiet`: the sidebar polls this every minute, so a failure must not raise the global error toast once a minute.
 * The caller logs it and keeps the last good answer. A malformed body rejects as well, so it is treated the same way.
 */
export async function fetchNeedsYou(): Promise<NeedsYouApiRow[]> {
  const res = await api.get(NEEDS_YOU_PATH, { quiet: true, timeout: 15000 });
  const rows = parseNeedsYouRows(res.data);
  if (!rows) throw new Error('needs_you_contract_violation');
  return rows;
}
