/**
 * FJ1: the tasker's job page (/flyer/<token>) is a private link and must never be indexed or cached, and the drop photo
 * upload must reach the backend (nginx's 1 MB default would 413 a phone photo at the edge). Paths are resolved through
 * nginx's own selection order (helpers/nginxLocations.ts), not by searching the file.
 */
import fs from 'fs';
import path from 'path';
import { locations, proxiesToBackend, readNginxConf, winner, type Loc } from '../../__tests__/helpers/nginxLocations';
import { FLYER_PHOTO_MAX_BYTES } from '../../config/flyerUpload';
import { mintFlyerToken } from '../../services/flyerJobs/flyerToken';

const DEV_CONF = fs.readFileSync(path.resolve(__dirname, '../../../../nginx/nginx.dev.conf'), 'utf8');
const TOKEN = mintFlyerToken();
const CARD = '0f1e0000-0000-4000-8000-000000000001';

describe.each([
  ['nginx.conf', readNginxConf()],
  ['nginx.dev.conf', DEV_CONF],
])('%s keeps flyer job links out of search', (_name, conf) => {
  const locs: Loc[] = locations(conf);

  it.each([`/flyer/${TOKEN}`, '/flyer/abc', `/flyer/${TOKEN}.png`])('%s is served by the /flyer/ block, noindex, from the SPA shell', (p) => {
    const w = winner(p, locs);
    expect(w?.op).toBe('^~');
    expect(w?.pattern).toBe('/flyer/');
    expect(w!.body).toMatch(/add_header X-Robots-Tag "noindex, nofollow" always;/);
    expect(w!.body).toMatch(/rewrite \^ \/index\.html break;/);
    expect(w!.body).not.toMatch(/try_files/);
  });

  it('neighbors are not swept in', () => {
    for (const p of ['/flyers', '/flyer', `/api/flyer/${TOKEN}`]) expect(winner(p, locs)?.pattern).not.toBe('/flyer/');
  });
});

describe('nginx.conf raises the drop upload, and only it', () => {
  const locs = locations(readNginxConf());
  const DROP = `/api/flyer/${TOKEN}/cards/${CARD}/drop`;

  it('the drop path wins a location that raises the body to 9m and proxies to the backend', () => {
    const w = winner(DROP, locs);
    expect(w?.body).toMatch(/client_max_body_size 9m;/);
    expect(proxiesToBackend(w)).toBe(true);
    // 9m is the 8 MB multer cap plus room for the multipart envelope.
    expect(FLYER_PHOTO_MAX_BYTES).toBe(8 * 1024 * 1024);
  });

  it.each([`/api/flyer/${TOKEN}`, `/api/flyer/${TOKEN}/cards/${CARD}/skip`, `/api/flyer/${TOKEN}/cards/${CARD}/drop/x`])('%s is not raised', (p) => {
    expect(winner(p, locs)?.body ?? '').not.toMatch(/client_max_body_size/);
  });
});
