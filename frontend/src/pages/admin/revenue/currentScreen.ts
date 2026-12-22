import { matchPath } from 'react-router-dom';
import { SCREENS, type RevenueScreen } from './screens';

/** Candidates for matching: tabs, inner screens and sections without tabs (a section with tabs shares its first tab's path). */
const MATCHABLE = SCREENS.filter((s) => !(s.place === 'work' && s.sections.length === 0));

function split(path: string): { base: string; tab: string | null } {
  const [base, query] = path.split('?');
  return { base, tab: query ? new URLSearchParams(query).get('tab') : null };
}

/**
 * Which Revenue screen a URL is, or null when it is not one. Pure. A screen whose path carries `?tab=` wins when the
 * search matches; otherwise the plain path wins. Among plain paths the longest (most specific) wins, so
 * /admin/revenue/cash is Cash, not Today, and /admin/leads/17 is the lead, not All leads.
 * The section-bar entry to highlight is the result's `parent`.
 */
export function currentScreen(pathname: string, search = ''): RevenueScreen | null {
  const clean = pathname.replace(/\/+$/, '') || '/';
  const wanted = new URLSearchParams(search).get('tab');
  const ordered = [...MATCHABLE].sort((a, b) => {
    const qa = split(a.path).tab ? 1 : 0;
    const qb = split(b.path).tab ? 1 : 0;
    return qb - qa || b.path.length - a.path.length;
  });
  for (const s of ordered) {
    const { base, tab } = split(s.path);
    if (tab && tab !== wanted) continue;
    if (matchPath({ path: base, end: true }, clean)) return s;
  }
  return null;
}
