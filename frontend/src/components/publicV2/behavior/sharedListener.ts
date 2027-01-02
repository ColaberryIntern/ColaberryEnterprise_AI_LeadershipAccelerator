/**
 * One DOM listener per key, however many times it is asked for.
 *
 * The behavior hooks (theme, menus, scroll) delegate from `document` or `window`, the way
 * Aleem's site.js does, so they keep working for any markup that carries his data- attributes.
 * A hook can mount more than once (StrictMode runs effects twice in development; a test can
 * render two layouts), and a second copy of a click handler would toggle the theme or the menu
 * twice, which is the same as not at all. So each listener is reference counted by key: the
 * first caller attaches it, the last release detaches it.
 *
 * Handlers passed here must be stateless (they read state from the DOM), because only the first
 * caller's handler is attached.
 */

type Target = Pick<Window, 'addEventListener' | 'removeEventListener'>;

interface Registration {
  count: number;
  detach: () => void;
}

const registrations = new Map<string, Registration>();

export function shareListener(
  key: string,
  target: Target,
  type: string,
  handler: (event: Event) => void,
  options?: AddEventListenerOptions,
): () => void {
  let reg = registrations.get(key);
  if (reg) {
    reg.count += 1;
  } else {
    target.addEventListener(type, handler, options);
    reg = { count: 1, detach: () => target.removeEventListener(type, handler, options) };
    registrations.set(key, reg);
  }
  let released = false;
  return () => {
    if (released) return;
    released = true;
    const current = registrations.get(key);
    if (!current) return;
    current.count -= 1;
    if (current.count <= 0) {
      current.detach();
      registrations.delete(key);
    }
  };
}

/** Number of live keys; for tests. */
export function sharedListenerCount(key: string): number {
  return registrations.get(key)?.count ?? 0;
}
