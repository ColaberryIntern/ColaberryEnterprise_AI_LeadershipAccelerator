/** main.js's `$`, `$$` and `phone`, typed. */

export const $ = <T extends Element = HTMLElement>(sel: string, el?: ParentNode | null): T | null =>
  (el || document).querySelector<T>(sel);

export const $$ = <T extends Element = HTMLElement>(sel: string, el?: ParentNode | null): T[] =>
  Array.from((el || document).querySelectorAll<T>(sel));

export const phone = (): boolean => window.innerWidth < 700;

/** matchMedia that answers false where it is missing (old browsers, jsdom without a stub). */
export const mq = (query: string): boolean =>
  typeof window.matchMedia === 'function' && window.matchMedia(query).matches;
