#!/usr/bin/env node
/**
 * Route-auth lint (TBI audit P0-1 guard).
 *
 * Fails if any admin route file lacks a recognized auth guard — the regression check for the P0-1
 * remediation (15 admin route files were unauthenticated). Recognized guards: requireAdmin (the
 * standard admin gate), requireCoryAuthorized (Cory's command interface), requireAnyAdmin (any
 * admin-portal identity incl. bridge-minted staff mgmt tokens — used by /api/admin/me which
 * self-scopes by role), requireSection (per-section mgmt-RBAC guard), requireSalesOrAdmin
 * (sales + admin, used by lead routes), and requireAgentManagerOrAdmin (AI Workforce Management —
 * a super_admin, or an admin whose own org_member is upstream of the target agent; wraps
 * requireAdmin internally, so it's a strictly narrower gate, not a bypass). A new admin route file
 * with no guard fails CI loudly instead of silently shipping an open endpoint.
 *
 * 2026-08-28: added requireAgentManagerOrAdmin after discovering agentRoleCharterRoutes.ts
 * correctly failed this check — it uses the real guard, but the guard name wasn't recognized yet.
 * (agentDetailRoutes.ts, which adopted the same guard one PR earlier, had passed only by accident:
 * this lint does a plain substring search over the WHOLE file including comments, and that file's
 * own prose happened to contain the literal text "requireAdmin". That's a pre-existing weakness in
 * how this check matches — a comment mentioning a guard name passes as readily as a real import —
 * not something this change attempts to fix; it's flagged here for whoever next touches this file.)
 *
 * 2026-11-05: added requireAgentManagerOrDomainBuilder, the read-only sibling of
 * requireAgentManagerOrAdmin — the same gate plus a GET-only path for the verified intended
 * BUILDER of the agent's domain. It wraps requireAdmin internally for exactly the same reason, so
 * it is also a narrower gate rather than a bypass. This repeated the 2026-08-28 story precisely:
 * agentExplainabilityRoutes.ts failed this check the moment it adopted the new guard, while
 * agentDetailRoutes.ts, agentGoalRoutes.ts and agentRoleCharterRoutes.ts passed — the first
 * because its header comment still says "requireAgentManagerOrAdmin" in prose, the other two
 * because they genuinely still import it for their write routes. Only the file whose prose
 * happened not to mention a guard name reported the truth, which is the substring weakness noted
 * above doing real damage rather than hypothetical damage.
 *
 * 2026-12-29: added requireAgentToolRunner (domainToolRunRoutes.ts), the gate on running a domain agent's
 * tool: requireAdmin first, then a super admin, the agent's manager, or the verified builder of its domain.
 * domainToolRunBatchRoutes.ts imports it and failed here, correctly, because the name was not known; its
 * own test pins the gate on every route in the file, and 401/403 for a caller who may not use them.
 *
 * Run: `node scripts/lint-route-auth.js`
 */
const fs = require('fs');
const path = require('path');

const DIR = path.resolve(__dirname, '../backend/src/routes/admin');
const GUARDS = [
  'requireAdmin',
  'requireCoryAuthorized',
  'requireAnyAdmin',
  'requireSection',
  'requireSalesOrAdmin',
  'requireAgentManagerOrAdmin',
  'requireAgentManagerOrDomainBuilder',
  'requireAgentToolRunner',
];

let files;
try {
  files = fs.readdirSync(DIR).filter((f) => f.endsWith('.ts'));
} catch (e) {
  console.error('[route-auth-lint] cannot read', DIR, '-', e.message);
  process.exit(1);
}

const unguarded = files.filter((f) => {
  const src = fs.readFileSync(path.join(DIR, f), 'utf8');
  return !GUARDS.some((g) => src.includes(g));
});

if (unguarded.length) {
  console.error('[route-auth-lint] FAIL — admin route files with no recognized auth guard:');
  unguarded.forEach((f) => console.error('  - backend/src/routes/admin/' + f));
  console.error('Every admin route file must apply requireAdmin (or requireCoryAuthorized).');
  process.exit(1);
}

console.log(`[route-auth-lint] OK — all ${files.length} admin route files are auth-guarded.`);
