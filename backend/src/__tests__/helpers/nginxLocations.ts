/**
 * A model of nginx's location-selection order, for tests that need to know which block
 * nginx actually picks for a path.
 *
 * WHY A MODEL AND NOT A STRING SEARCH. "some location in the file raises this limit" and
 * "the block nginx picks raises this limit" are different questions, and only the second
 * one is true in production. The same gap in the other direction is what let `/m/` 404
 * every signed image on 2026-09-15 and the platform-view walkthrough 404 its video on
 * 2026-12-14: a `^~` location existed for neither, a plain prefix existed for both, and
 * an extension regex quietly outranked it.
 *
 * Not a jest suite: `jest.config.ts` collects only `*.test.ts` / `*.test.js`, so a plain
 * `.ts` file inside `__tests__` is importable without being run as an empty suite.
 *
 * Two older copies of this logic live in `nginxUploadLimits.contract.test.ts` and
 * `routes/__tests__/brandContentIdeas.nginx.test.ts`. They are grandfathered; whoever
 * next edits either should import from here instead, per the modular-composition rule in
 * CLAUDE.md. Do not migrate them speculatively: the upload-limit one is a contract test
 * and carries its own `client_max_body_size` extraction.
 */
import * as fs from 'fs';
import * as path from 'path';

export type LocationOp = 'prefix' | '^~' | '~' | '~*' | '=';

export interface Loc {
  /** The modifier nginx was given. A bare prefix reads as `prefix`. */
  op: LocationOp;
  /** The path or pattern, with any surrounding quotes removed. */
  pattern: string;
  /** The block body, braces included, so a caller can assert directives inside it. */
  body: string;
}

/** The repository's production nginx config. */
export const NGINX_CONF_PATH = path.resolve(__dirname, '..', '..', '..', '..', 'nginx', 'nginx.conf');

export function readNginxConf(): string {
  return fs.readFileSync(NGINX_CONF_PATH, 'utf8');
}

/**
 * Every `location` block in a config, in file order.
 *
 * The pattern alternation handles QUOTED patterns first on purpose. A quoted pattern may
 * contain braces (`[0-9a-f-]{36}`), which is why nginx requires the quotes at all, since it
 * would otherwise read `{` as a block opener. A single character class that excludes `{`
 * truncates every quoted regex, and a truncated pattern silently stops matching the paths
 * it governs.
 */
export function locations(conf: string): Loc[] {
  const out: Loc[] = [];
  const re = /location\s+(=|\^~|~\*|~)?\s*(?:"([^"]+)"|([^"\s{]+))\s*\{/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(conf)) !== null) {
    const start = m.index + m[0].length - 1;
    let depth = 1;
    let i = start;
    while (i < conf.length && depth > 0) {
      i += 1;
      if (conf[i] === '{') depth += 1;
      else if (conf[i] === '}') depth -= 1;
    }
    out.push({ op: (m[1] as LocationOp) ?? 'prefix', pattern: m[2] ?? m[3], body: conf.slice(start, i) });
  }
  return out;
}

/**
 * The block nginx serves `requestPath` from.
 *
 * nginx's real order: an exact `=` wins outright; then, if the longest matching prefix
 * carries `^~`, that prefix wins and regexes are never evaluated; then the FIRST matching
 * regex in file order; and only if no regex matches does the longest plain prefix win.
 */
export function winner(requestPath: string, locs: Loc[]): Loc | undefined {
  const exact = locs.find((l) => l.op === '=' && l.pattern === requestPath);
  if (exact) return exact;

  const prefixes = locs
    .filter((l) => (l.op === 'prefix' || l.op === '^~') && requestPath.startsWith(l.pattern))
    .sort((a, b) => b.pattern.length - a.pattern.length);
  if (prefixes[0]?.op === '^~') return prefixes[0];

  const regex = locs.find(
    (l) => (l.op === '~' || l.op === '~*') && new RegExp(l.pattern, l.op === '~*' ? 'i' : '').test(requestPath),
  );
  return regex ?? prefixes[0];
}

/** True when the block proxies to the application rather than serving a file. */
export function proxiesToBackend(loc: Loc | undefined): boolean {
  return /proxy_pass\s+http:\/\/accelerator-backend:3001\s*;/.test(loc?.body ?? '');
}
