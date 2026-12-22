#!/usr/bin/env node
/**
 * AN1.2 (Admin Navigation): freeze today's admin access so the sidebar redesign can be proved to change none of it.
 *
 *   node scripts/nav/freezeAccessSnapshot.js <base commit>
 *
 * Reads the nav files AS THEY ARE AT <base commit> (git show, not the working tree), compiles them with the
 * frontend's own TypeScript, and writes frontend/src/adminOs/__fixtures__/accessSnapshot.json: for every identity in
 * accessIdentities.json (generated from the backend's adminAllowedSections), the sidebar entries it sees and the
 * route verdict for every admin path the nav knows. Run ONCE, at the start of the build; later tickets compare
 * against it and never regenerate it (the point is a baseline the new code cannot move).
 *
 * The sidebar model below is AdminLayout's at the base commit (pinned links through resolveLink and the
 * requiresMgmtBridge filter, visibleNavGroups, each live sub-list for a holder of its section, FULL_ADMIN_LINKS for
 * a full admin). The route verdict is ProtectedRoute's; the script refuses to run if the base file no longer
 * contains that formula, so a changed gate cannot be frozen under the old rule. Live sub-list feeds are assumed
 * non-empty: the snapshot is about who MAY see a node, and the row-scoped feed is unchanged by this build.
 *
 * Read-only apart from the one output file; same base, same output (no timestamps). Exit 1 with a message on any
 * failure (bad commit, missing file, formula drift).
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const LAYOUT = 'frontend/src/components/Layout';
const NAV_FILES = ['adminNav.ts', 'adminNavProgramGroups.ts', 'fullAdminNav.ts', 'adminNavResolve.ts'];
const GATE_FORMULA = 'const allowed = section ? canSection(section) : !isScopedRep;';
const OUT = path.join(ROOT, 'frontend/src/adminOs/__fixtures__/accessSnapshot.json');
const IDENTITIES = path.join(ROOT, 'frontend/src/adminOs/__fixtures__/accessIdentities.json');
// Detail paths standing for the `:id` routes under the live sub-lists and a nav prefix, plus one unknown path.
const SAMPLE_PATHS = ['/admin/agents/sample-agent', '/admin/internship/agent/sample-agent',
  '/admin/internship/gov-contract/sample-contract', '/admin/growth-journey/handoffs/sample-id', '/admin/not-a-page'];

function fail(msg) { console.error(`freezeAccessSnapshot: ${msg}`); process.exit(1); }
function gitShow(base, file) {
  try { return execFileSync('git', ['show', `${base}:${file}`], { cwd: ROOT, encoding: 'utf8' }); }
  catch (e) { return fail(`cannot read ${file} at ${base}`); }
}

function loadBaseNav(base) {
  const ts = require(path.join(ROOT, 'frontend/node_modules/typescript'));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nav-freeze-'));
  for (const f of NAV_FILES) {
    const js = ts.transpileModule(gitShow(base, `${LAYOUT}/${f}`), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2019 } }).outputText;
    fs.writeFileSync(path.join(dir, f.replace(/\.ts$/, '.js')), js);
  }
  const nav = require(path.join(dir, 'adminNav.js'));
  return { nav, full: require(path.join(dir, 'fullAdminNav.js')), resolve: require(path.join(dir, 'adminNavResolve.js')) };
}

function main() {
  const base = process.argv[2];
  if (!base) fail('usage: freezeAccessSnapshot.js <base commit>');
  let sha;
  try { sha = execFileSync('git', ['rev-parse', '--verify', `${base}^{commit}`], { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); }
  catch (e) { fail(`not a commit: ${base}`); }
  if (!gitShow(sha, 'frontend/src/components/ProtectedRoute.tsx').includes(GATE_FORMULA)) fail('ProtectedRoute formula changed at base');
  const { nav, full, resolve } = loadBaseNav(sha);
  const { identities } = JSON.parse(fs.readFileSync(IDENTITIES, 'utf8'));

  const subLists = nav.NAV_GROUPS.flatMap((g) => g.subLists || []);
  const inApp = (p) => p.startsWith('/admin');
  const paths = [...new Set([
    ...nav.ALL_LINKS.map((l) => l.path).filter(inApp), ...full.FULL_ADMIN_LINKS.map((l) => l.path),
    ...nav.UNLISTED_PATH_SECTIONS.map(([p]) => p), ...nav.API_ENFORCED_PATHS, ...nav.UNIVERSAL_ADMIN_PATHS, ...SAMPLE_PATHS,
  ])].sort();
  for (const sl of subLists) {
    if (!SAMPLE_PATHS.some((p) => sl.paths.some((re) => re.test(p)))) fail(`no sample path for sub-list ${sl.source}`);
  }

  const verdict = (p, who) => {
    if (nav.UNIVERSAL_ADMIN_PATHS.includes(p)) return 'universal';
    if (nav.API_ENFORCED_PATHS.some((a) => p === a || p.startsWith(a + '/'))) return 'api';
    const section = nav.sectionForPath(p);
    const isScopedRep = who.adminRole === 'sales' && !who.mgmtRole;
    return (section ? who.canSection(section) : !isScopedRep) ? 'allowed' : 'denied';
  };

  const out = { base: sha, note: 'Frozen by scripts/nav/freezeAccessSnapshot.js. Never regenerate after AN1.2.',
    sections: Object.fromEntries(paths.map((p) => [p, nav.sectionForPath(p)])), identities: {} };
  for (const id of identities) {
    const canSection = (s) => id.sections.includes(s);
    if (full.isFullAdmin({ adminRole: id.adminRole, mgmtRole: id.mgmtRole, meLoaded: true }) !== id.isFullAdmin) {
      fail(`${id.id}: frontend isFullAdmin disagrees with the backend gate`);
    }
    const visible = [];
    for (const l of nav.PINNED_LINKS) {
      const r = resolve.resolveLink(l, canSection);
      if (r && (!r.requiresMgmtBridge || id.hasPortalAccount)) visible.push({ from: l.path, href: r.path });
    }
    for (const g of nav.visibleNavGroups(canSection, () => true)) {
      for (const l of g.links) visible.push({ from: l.path, href: l.path });
      for (const sl of g.subLists || []) if (canSection(sl.section)) visible.push({ from: `live:${sl.source}`, href: null });
    }
    if (id.isFullAdmin) for (const l of full.FULL_ADMIN_LINKS) visible.push({ from: l.path, href: l.path });
    visible.sort((a, b) => a.from.localeCompare(b.from));
    const who = { canSection, adminRole: id.adminRole, mgmtRole: id.mgmtRole };
    const routes = Object.fromEntries(paths.map((p) => [p, verdict(p, who)]));
    out.identities[id.id] = { visible, routes };
  }
  fs.writeFileSync(OUT, JSON.stringify(out, null, 1) + '\n');
  console.log(`froze ${identities.length} identities x ${paths.length} paths at ${sha.slice(0, 9)} -> ${path.relative(ROOT, OUT)}`);
}

main();
