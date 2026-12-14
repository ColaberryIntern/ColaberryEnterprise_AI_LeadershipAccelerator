// tokenGuard.js: refuse to start a gov-pursuit run on a dead admin token.
//
// Why this exists: the admin JWT lasts about 4 hours. The one in
// scripts/.ali_admin_jwt.txt expired on 2026-12-02 at 22:06 UTC, and from then until
// 2026-12-11 not one ZIP reached the server (gov_source_bundles has no row after
// 2026-12-02 20:22 CT), while Ali kept downloading them every morning. Nothing said so;
// the next morning's email simply listed the same bids again. A run that cannot write
// must say so before Ali downloads anything, not after.
//
//   const { loadAdminToken } = require('./tokenGuard');
//   const TOKEN = loadAdminToken(tokenFile);   // exits 3 with instructions if unusable
//
// Dependency-free on purpose (see the skill's notes on node_modules under OneDrive).
// Never prints the token.
const fs = require('fs');

const MIN_MINUTES_LEFT = 20; // a batch upload plus checkNow can take ~15 minutes

function refuse(why) {
  console.error('');
  console.error('ADMIN TOKEN UNUSABLE: ' + why);
  console.error('Nothing was uploaded or recorded. Get a fresh one from the logged-in admin tab:');
  console.error("  browser console: copy(localStorage.getItem('admin_token'))");
  console.error('then paste it into scripts/.ali_admin_jwt.txt and re-run.');
  process.exit(3);
}

function loadAdminToken(file) {
  let raw;
  try { raw = fs.readFileSync(file, 'utf8').trim(); } catch (e) { refuse('cannot read ' + file + ' (' + e.code + ')'); }
  const parts = raw.split('.');
  if (parts.length !== 3) refuse('not a JWT (expected three dot-separated parts)');
  let claims;
  try { claims = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')); } catch { refuse('payload is not valid JSON'); }
  if (claims.role && !/admin/.test(String(claims.role))) refuse('role is "' + claims.role + '", not an admin token (the participant token returns 403)');
  if (typeof claims.exp === 'number') {
    const minsLeft = Math.floor((claims.exp * 1000 - Date.now()) / 60000);
    const when = new Date(claims.exp * 1000).toLocaleString('en-US', { timeZone: 'America/Chicago' }) + ' CT';
    if (minsLeft <= 0) refuse('expired ' + when);
    if (minsLeft < MIN_MINUTES_LEFT) refuse('expires in ' + minsLeft + ' min (' + when + '), too close to finish a run');
    console.log('admin token ok: expires ' + when + ' (' + minsLeft + ' min left)');
  }
  return raw;
}

module.exports = { loadAdminToken };
