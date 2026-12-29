import { useLayoutEffect } from 'react';

/** The class Aleem's v6 stylesheets are scoped under (scripts/enterpriseV6/scopeCss.js). */
export const ENT6_CLASS = 'ent6';

/** Mounted shells; the class comes off only when the last one unmounts. */
let mounted = 0;

/**
 * Marks <html> as the public enterprise shell while the public layout is mounted, so the
 * v6 design applies there and nowhere else. On unmount (navigating to /admin or /portal in
 * the same tab) the class is removed and the admin renders exactly as before.
 *
 * useLayoutEffect, not useEffect: the class must be on <html> before the first paint, or
 * the page flashes unstyled for one frame.
 */
export default function useEnterpriseShell(): void {
  useLayoutEffect(() => {
    const html = document.documentElement;
    mounted += 1;
    html.classList.add(ENT6_CLASS);
    return () => {
      mounted -= 1;
      if (mounted <= 0) { mounted = 0; html.classList.remove(ENT6_CLASS); }
    };
  }, []);
}
