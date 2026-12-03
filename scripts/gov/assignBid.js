#!/usr/bin/env node
// assignBid.js - assign a vetted gov bid to an intern from the command line (the same process the Synapse
// "Assign" button runs). Builds one script (govAssignCore + the input line + remote/govAssign) and pipes it to
// the prod backend container over ssh. Inputs travel inside the script body: no shell string is ever built from
// them, and they are validated here AND again in the container.
//
//   node scripts/gov/assignBid.js interns                                   # who can I assign?
//   node scripts/gov/assignBid.js bids                                      # which bids are ready to assign?
//   node scripts/gov/assignBid.js assign <gws:key> <internIdentityId>       # dry run: prints the planned steps
//   node scripts/gov/assignBid.js assign <gws:key> <internIdentityId> --go  # does it
//
// Needs the prod ssh key (root@95.216.199.47). Exit 0 = done or dry run; 1 = refused/failed (the reason is printed).
// Timeout: 9 minutes for the whole run (the container caps each step itself). No automatic retry: a re-run is
// safe because every step is idempotent. Session CC-20261202-goul.
'use strict';
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const Core = require('./govAssignCore');

const HOST = process.env.GOV_ASSIGN_SSH_HOST || 'root@95.216.199.47';
const CONTAINER = 'accelerator-backend';
const TIMEOUT_MS = 9 * 60 * 1000;
// Deploy guard (T2 finding, 2026-12-03; the [d] keeps pgrep from matching this very command line, which
// made the first version report a deploy forever): a prod deploy restarts the backend container and kills a running
// `docker exec`, orphaning whatever step was in flight. Refuse to start while deploy-prod.sh runs. FIXED string:
// no input is ever interpolated into it.
const DEPLOY_BUSY_EXIT = 75;
const REMOTE_CMD = `if pgrep -f "[d]eploy-prod.sh" >/dev/null; then echo GOVBUSY; exit ${DEPLOY_BUSY_EXIT}; fi; docker exec -i ${CONTAINER} node -`;

/** The exact program sent to the container. PURE apart from reading the two sibling files. */
function buildBundle(input) {
  const core = fs.readFileSync(path.join(__dirname, 'govAssignCore.js'), 'utf8');
  const remote = fs.readFileSync(path.join(__dirname, 'remote', 'govAssign.js'), 'utf8');
  return core + '\n;globalThis.__GA = ' + JSON.stringify(input) + ';\n' + remote;
}

/** Run the bundle in the container; resolves with the parsed GOVJSON object. */
function runRemote(input, opts) {
  const o = opts || {};
  return new Promise((resolve) => {
    const child = spawn('ssh', ['-o', 'BatchMode=yes', '-o', 'ConnectTimeout=20', o.host || HOST, REMOTE_CMD], { stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    const timer = setTimeout(() => { child.kill(); }, o.timeoutMs || TIMEOUT_MS);
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { err += d; if (o.onLog) o.onLog(String(d)); });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code === DEPLOY_BUSY_EXIT || out.startsWith('GOVBUSY')) return resolve({ error: 'A production deploy is running. Try again in a few minutes; nothing was changed.', errorClass: 'UpstreamUnavailable', retryable: true });
      const line = out.split('\n').find((l) => l.startsWith('GOVJSON '));
      if (!line) return resolve({ error: 'No result from the server (exit ' + code + '). ' + err.split('\n').filter(Boolean).slice(-2).join(' ').slice(0, 300), errorClass: 'UpstreamUnavailable' });
      try { resolve(JSON.parse(line.slice(8))); } catch (e) { resolve({ error: 'Unreadable result from the server.', errorClass: 'ContractViolation' }); }
    });
    child.stdin.end(buildBundle(input));
  });
}

async function main(argv) {
  const [mode, key, assignee] = argv.filter((a) => !a.startsWith('--'));
  const input = { mode, key, assignee, actor: process.env.GOV_ASSIGN_ACTOR || 'ali@colaberry.com', go: argv.includes('--go') ? '1' : '0' };
  const v = Core.validateInputs(input);
  if (!v.ok) { console.error('Refused: ' + v.errors.join('; ')); return 1; }
  const r = await runRemote(input, { onLog: argv.includes('--verbose') ? (s) => process.stderr.write(s) : null });
  if (mode === 'interns' && Array.isArray(r.interns)) {
    for (const i of r.interns) console.log([i.identityId, i.name, i.email, i.hasProject ? 'has-project' : 'free', i.onGov ? 'on-gov' : ''].join('\t'));
  } else if (mode === 'bids' && Array.isArray(r.bids)) {
    for (const b of r.bids) console.log([b.key, b.deadline || 'no date', b.title, b.agency].join('\t'));
  } else {
    console.log(JSON.stringify(r, null, 2));
  }
  console.log(Core.resultText(r));
  return r.error || (r.blocked && r.blocked.reason !== 'already_assigned') ? 1 : 0;
}

if (require.main === module) main(process.argv.slice(2)).then((c) => process.exit(c));
module.exports = { buildBundle, runRemote, REMOTE_CMD, DEPLOY_BUSY_EXIT };
