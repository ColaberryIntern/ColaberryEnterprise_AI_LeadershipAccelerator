/**
 * Career Prep job simulations (JS R1): the static simulation pages run someone else's scripts, so the block nginx PICKS
 * for them must sandbox them to an opaque origin (no access to the portal's storage or cookies) and must 404 a missing
 * file instead of serving the SPA shell. Resolved through nginx's own selection order (helpers/nginxLocations.ts).
 */
import fs from 'fs';
import path from 'path';
import { locations, readNginxConf, winner, type Loc } from '../../__tests__/helpers/nginxLocations';

const DEV_CONF = fs.readFileSync(path.resolve(__dirname, '../../../../nginx/nginx.dev.conf'), 'utf8');
const PAGE = '/career-prep/simulations/fde-returns-assistant/index.html';
const SIM_FILE = path.resolve(__dirname, '../../../../frontend/public', `.${PAGE}`);

describe.each([
  ['nginx.conf', readNginxConf(), true],
  ['nginx.dev.conf', DEV_CONF, false],
])('%s sandboxes the simulation pages', (_name, conf, withSecurityHeaders) => {
  const locs: Loc[] = locations(conf);

  it.each([PAGE, '/career-prep/simulations/fde-returns-assistant/', '/career-prep/simulations/x/logo.png'])('%s is served by the sandboxed block', (p) => {
    const w = winner(p, locs);
    expect(w?.op).toBe('^~');
    expect(w?.pattern).toBe('/career-prep/simulations/');
    expect(w!.body).toMatch(/add_header Content-Security-Policy "sandbox allow-scripts[^"]*" always;/);
    expect(w!.body).not.toMatch(/allow-same-origin/);
    expect(w!.body).toMatch(/try_files \$uri =404;/);
    if (withSecurityHeaders) expect(w!.body).toMatch(/include \/etc\/nginx\/security-headers\.conf;/);
  });

  it('the portal and the Career Prep API are not swept in', () => {
    for (const p of ['/portal/career/room', '/career-prep', '/api/portal/career-prep/assignments']) expect(winner(p, locs)?.pattern).not.toBe('/career-prep/simulations/');
  });
});

describe('the pinned simulation file', () => {
  const html = fs.readFileSync(SIM_FILE, 'utf8');
  it('loads nothing from another host (it must work offline and inside the sandbox)', () => {
    expect(html).not.toMatch(/(src|href)\s*=\s*["']https?:\/\//i);
  });
  it('is the FDE returns-assistant console', () => {
    expect(html).toMatch(/<title>Returns Assistant/);
  });
});
