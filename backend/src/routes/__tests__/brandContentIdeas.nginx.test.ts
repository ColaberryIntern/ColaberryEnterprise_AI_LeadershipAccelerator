/**
 * BE3.1 voice memos must reach the backend: nginx's default body limit is 1 MB, and a memo over that is refused at the
 * edge with an HTML 413 the app never sees. The upload-limit contract test cannot read these two paths (they come from
 * one router factory, makeIdeasRouter(base)), so this test pins them: the anchored location exists with 26m (multer's
 * 25 MB VOICE_MAX_BYTES + 1m of multipart envelope), and under nginx's real selection order it is the block that wins
 * for both paths. Found by the BE3.6 checkpoint: the full suite flagged the factory as an upload the guard could not see.
 */
import fs from 'fs';
import path from 'path';
import { VOICE_MAX_BYTES } from '../brandContentIdeasRouter';

const CONF = fs.readFileSync(path.resolve(__dirname, '../../../../nginx/nginx.conf'), 'utf8');
const VOICE_PATHS = ['/api/admin/marketing/brand-content/ideas/voice', '/api/board/brand-engine/ideas/voice'];
const PATTERN = '^/api/(admin/marketing/brand-content|board/brand-engine)/ideas/voice$';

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

describe('nginx raises the brand voice-memo uploads (BE3.1)', () => {
  const locs = locations();

  it('found the nginx locations at all (a parse that returned nothing must fail)', () => {
    expect(locs.length).toBeGreaterThan(20);
  });

  it.each(VOICE_PATHS)('%s is served by the voice block, raised to 26m', (p) => {
    const w = winner(p, locs);
    expect(w?.pattern).toBe(PATTERN);
    expect(w!.body).toMatch(/client_max_body_size 26m;/);
    expect(w!.body).toMatch(/proxy_pass http:\/\/accelerator-backend:3001;/);
  });

  it('26m is the multer cap plus the 1m envelope margin', () => {
    expect(VOICE_MAX_BYTES).toBe(25 * 1024 * 1024);
  });

  it('the pattern is anchored: nothing else under the ideas routes is raised', () => {
    const re = new RegExp(PATTERN);
    for (const p of VOICE_PATHS) expect(re.test(p)).toBe(true);
    for (const other of [
      '/api/admin/marketing/brand-content/ideas', '/api/admin/marketing/brand-content/ideas/shipped',
      '/api/board/brand-engine/ideas/voice/x', '/api/board/brand-engine/ideas/0123/dismiss', '/api/x/admin/marketing/brand-content/ideas/voice',
    ]) expect(re.test(other)).toBe(false);
  });
});
