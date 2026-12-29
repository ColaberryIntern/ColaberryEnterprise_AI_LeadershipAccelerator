/**
 * SC5.1: the Synapse Connect capture upload must reach the backend. nginx's default body limit is 1 MB, so a card photo
 * or voice note over that would be refused at the edge with an HTML 413 the app never sees. This pins the exact
 * location: it exists, raises the body limit to 26m (multer's 25 MB cap + 1m of multipart envelope), proxies to the
 * backend, wins under nginx's real selection order for the capture path, and raises nothing else.
 */
import fs from 'fs';
import path from 'path';
import { CONNECT_UPLOAD_MAX_BYTES } from '../connectUpload';

const CONF = fs.readFileSync(path.resolve(__dirname, '../../../../nginx/nginx.conf'), 'utf8');
const CAPTURE = '/api/admin/connect/captures';
const CARD_PHOTO_RE = '^/api/ali/session/[0-9a-fA-F-]{36}/card-photo$';
const PUBLIC_SESSION = '5e550000-0000-4000-8000-000000000001';

type Loc = { op: string; pattern: string; body: string };
function locations(): Loc[] {
  const out: Loc[] = [];
  const re = /location\s+(=|\^~|~\*|~)?\s*(?:"([^"]+)"|([^"\s{]+))\s*\{/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(CONF)) !== null) {
    const start = m.index + m[0].length - 1;
    let depth = 1;
    let i = start;
    while (i < CONF.length && depth > 0) {
      i += 1;
      if (CONF[i] === '{') depth += 1;
      else if (CONF[i] === '}') depth -= 1;
    }
    out.push({ op: m[1] ?? 'prefix', pattern: m[2] ?? m[3], body: CONF.slice(start, i) });
  }
  return out;
}

/** nginx's order: exact `=`, then the longest prefix if it is `^~`, then the FIRST matching regex in file order. */
function winner(p: string, locs: Loc[]): Loc | undefined {
  const exact = locs.find((l) => l.op === '=' && l.pattern === p);
  if (exact) return exact;
  const prefixes = locs.filter((l) => (l.op === 'prefix' || l.op === '^~') && p.startsWith(l.pattern)).sort((a, b) => b.pattern.length - a.pattern.length);
  if (prefixes[0]?.op === '^~') return prefixes[0];
  return locs.find((l) => (l.op === '~' || l.op === '~*') && new RegExp(l.pattern, l.op === '~*' ? 'i' : '').test(p)) ?? prefixes[0];
}

const sizeOf = (body: string): string | null => (/client_max_body_size\s+(\d+[km]?)\s*;/.exec(body) || [])[1] ?? null;

describe('nginx raises the Synapse Connect capture upload (SC5.1)', () => {
  const locs = locations();

  it('found the nginx locations at all (a parse that returned nothing must fail)', () => {
    expect(locs.length).toBeGreaterThan(20);
  });

  it('the capture path is won by its exact location, raised to 26m and proxied to the backend', () => {
    const w = winner(CAPTURE, locs);
    expect(w).toMatchObject({ op: '=', pattern: CAPTURE });
    expect(sizeOf(w!.body)).toBe('26m');
    expect(w!.body).toMatch(/proxy_pass\s+http:\/\/accelerator-backend:3001;/);
  });

  it('26m is the multer cap plus 1 MB of multipart envelope', () => {
    expect(CONNECT_UPLOAD_MAX_BYTES).toBe(25 * 1024 * 1024);
    expect(26 * 1024 * 1024 - CONNECT_UPLOAD_MAX_BYTES).toBe(1024 * 1024);
  });

  it('SC5.5a: the public card-photo path is won by its anchored regex, raised to 26m and proxied to the backend', () => {
    const w = winner(`/api/ali/session/${PUBLIC_SESSION}/card-photo`, locs);
    expect(w?.op).toBe('~');
    expect(w?.pattern).toBe(CARD_PHOTO_RE);
    expect(sizeOf(w!.body)).toBe('26m');
    expect(w!.body).toMatch(/proxy_pass\s+http:\/\/accelerator-backend:3001;/);
  });

  it('SC5.5a: the card-photo regex raises nothing else on /api/ali', () => {
    for (const p of [`/api/ali/session/${PUBLIC_SESSION}/exchange`, `/api/ali/session/${PUBLIC_SESSION}/card-photo/x`, '/api/ali/session/abc/card-photo', '/api/ali/card']) {
      const w = winner(p, locs);
      expect(w?.pattern).not.toBe(CARD_PHOTO_RE);
      expect(sizeOf(w?.body ?? '')).not.toBe('26m');
    }
  });

  it('raises only that path: its neighbors keep the /api/ default', () => {
    for (const p of ['/api/admin/connect/captures/x', '/api/admin/connect/capture', '/api/admin/connect/sources']) {
      const w = winner(p, locs);
      expect(w?.pattern).not.toBe(CAPTURE);
      expect(sizeOf(w?.body ?? '')).not.toBe('26m');
    }
  });
});
