/**
 * Whether the admin shell can offer "back to where you came from".
 *
 * Ali, 2026-12-03: "there should be a back button so you can go back to the
 * page you came from."
 *
 * React Router keeps an index in `window.history.state.idx`, counting entries
 * it has pushed in THIS tab's session. `idx > 0` means there is somewhere of
 * ours to go back to; `idx === 0` means this page is the first thing the tab
 * loaded, so `navigate(-1)` would leave the app entirely - out to whatever the
 * browser had open before, or to a dead end on a fresh tab.
 *
 * That is why the control is disabled rather than hidden at idx 0: chrome that
 * appears and disappears is harder to trust than chrome that is visibly
 * unavailable, and the title says which it is.
 *
 * Read defensively. `history.state` is whatever anyone last wrote there, not a
 * guaranteed React Router shape - a plain `pushState` elsewhere in the app, or
 * a restored session, can leave it null or missing `idx`.
 */
export function canGoBack(historyState: unknown): boolean {
  if (typeof historyState !== 'object' || historyState === null) return false;
  const idx = (historyState as { idx?: unknown }).idx;
  return typeof idx === 'number' && Number.isFinite(idx) && idx > 0;
}

export const BACK_LABEL = 'Back';

export function backTitle(available: boolean): string {
  return available
    ? 'Back to the previous page'
    : 'No previous page in this tab';
}
