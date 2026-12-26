/**
 * SC4.4: a saved blueprint page (/ali/b/<token>) is one visitor's private page and must never be indexed. The header is
 * only real if the block nginx actually PICKS for those paths carries it, and survives the SPA fallback, so this test
 * resolves each path through nginx's own selection order (helpers/nginxLocations.ts) instead of searching the file.
 * Both configs are checked: dev is where a shared link is first opened.
 */
import fs from 'fs';
import path from 'path';
import { locations, readNginxConf, winner, type Loc } from '../../__tests__/helpers/nginxLocations';

const DEV_CONF = fs.readFileSync(path.resolve(__dirname, '../../../../nginx/nginx.dev.conf'), 'utf8');
const TOKEN = 'tok00000000000000000000000000001';
const SAVED_PATHS = [`/ali/b/${TOKEN}`, '/ali/b/abc', `/ali/b/${TOKEN}.png`, `/ali/b/${TOKEN}.ico`];

describe.each([
  ['nginx.conf', readNginxConf()],
  ['nginx.dev.conf', DEV_CONF],
])('%s keeps saved blueprints out of search (SC4.4)', (_name, conf) => {
  const locs: Loc[] = locations(conf);

  it('found the nginx locations at all (a parse that returned nothing must fail)', () => {
    expect(locs.length).toBeGreaterThan(3);
  });

  it.each(SAVED_PATHS)('%s is served by the /ali/b/ block, noindex always, from the SPA shell without try_files', (p) => {
    const w = winner(p, locs);
    expect(w?.op).toBe('^~');
    expect(w?.pattern).toBe('/ali/b/');
    expect(w!.body).toMatch(/add_header X-Robots-Tag "noindex, nofollow" always;/);
    expect(w!.body).toMatch(/rewrite \^ \/index\.html break;/);
    // try_files would redirect into `location = /index.html` and drop every header set here.
    expect(w!.body).not.toMatch(/try_files/);
  });

  it('the card itself and the API are not swept in', () => {
    for (const p of ['/ali', '/ali/', '/ali/qr', '/ali/bx', '/api/ali/b/abc']) expect(winner(p, locs)?.pattern).not.toBe('/ali/b/');
  });
});
