# Admissions & Ops E2E: the local stack (AO9.3)

`admissionsOps.e2e.js` drives the Admissions & Ops workspace (`/admin/admissions-ops`) in a real browser (Edge, via Playwright). It runs 41 checks:

| Scenario | What it proves |
|---|---|
| Routes | All 16 screens render inside the layout (none is a placeholder). Every screen is reachable from a link the pages render. No page scrolls sideways at 390 px. |
| Scoped access | A person without the `admissions_ops` section sees no link to it, gets 403 from its API, and sees no Today data. No token gets 401. |
| Today | Every queue item names the systems it checked and when they were pulled, on the API and on screen. |
| Level 5 | An agent's refund request answers 202 and becomes an Approvals item at level 5. The agent cannot decide it. A non-leadership person cannot decide it. The owner approves it in the browser. The audit log shows no executed refund. |
| Guide | With the owner in Guide mode, an agent navigate moves the open screen. Stop drops the screen to Answer. The next agent navigate is refused and moves nothing. |
| Clean | Zero console errors, and no failed request on any workspace page. Nothing sent or queued: six outbound tables are unchanged. |

It refuses (exit 2) any URL or database that is not localhost. Identities are DEV_ONLY tokens signed with the **local** backend's `JWT_SECRET` for made-up `example.invalid` people. Leave every Mandrill, Gmail, GHL, Basecamp and model credential unset: nothing can send.

## 1. Postgres 16 (throwaway)

Any local Postgres 16 works. Without Docker, use the EDB binaries zip (`postgresql-16.x-1-windows-x64-binaries.zip`):

```
pgsql/bin/initdb -D data -U occ -A trust -E UTF8
pgsql/bin/pg_ctl -D data -o "-p 55491 -c listen_addresses=127.0.0.1" -l pg.log start
pgsql/bin/psql -h 127.0.0.1 -p 55491 -U occ -d postgres -c "CREATE DATABASE occ_e2e"
```

## 2. A checkout with its own packages

Run this in a **separate clone** outside OneDrive, never a worktree (`npm install` in a worktree prunes the main checkout's packages): `npm ci` at the root.

## 3. Schema and seed

From `backend/`, with `DATABASE_URL=postgres://occ@127.0.0.1:55491/occ_e2e`:

1. Create the model tables. Run this 3 or 4 times, because each pass resolves more foreign keys:
   ```
   node -e "require('ts-node').register({transpileOnly:true}); const {sequelize}=require('./src/config/database'); sequelize.options.logging=false; require('./src/models'); (async()=>{for(const m of Object.values(sequelize.models)){const failed=[];try{await m.sync()}catch(e){failed.push(m.name)}}console.log('not created this pass:',failed.length,failed.join(', '));await sequelize.close()})()"
   ```
   About 33 tables in unrelated subsystems (OpenClaw, brands) never resolve because their foreign keys are circular. Admissions & Ops does not use them. Its own tables are created at boot.
2. From the repo root, run `node tests/systemV2/admissions-ops/seedStack.js`. It is idempotent. It adds the two things the **shared** admin shell needs on an empty database:
   - an enrollment for each E2E identity (owner, staff, no access), for the campus presence ping;
   - an empty gov-contracts container, for the Gov Contracts list.

   Without them, those two calls fail on every page. Production has both.

## 4. Start

| Process | Port | Command |
|---|---|---|
| Backend | 3191 | from `backend/`: `NODE_ENV=development DB_BOOT_SYNC=false PORT=3191 FRONTEND_URL=http://localhost:3190 JWT_SECRET=<local> DATABASE_URL=... npx ts-node --transpile-only src/server.ts` |
| Site | 3190 | from the root: `SERVE_PORT=3190 API_URL=http://127.0.0.1:3191 node tests/systemV2/lib/localServe.js` |

Build the frontend first: from `frontend/`, run `CI=true npx react-scripts build`.

## 5. Run

```
JWT_SECRET=<local> DATABASE_URL=postgres://occ@127.0.0.1:55491/occ_e2e node tests/systemV2/admissions-ops/admissionsOps.e2e.js
```

Exit codes:
- 0: every check passed
- 1: a check failed
- 2: refused, or could not set up

Screenshots of every screen at 1280 px and 390 px, plus Approvals and Guide, go to `SHOT_DIR` (default: the system temp folder), through `scripts/captureHelpers.js`. Set `PW_CHANNEL=chrome` to use Chrome instead of Edge, and `HEADED=1` to watch the run.

## What a run leaves

The run deletes the Approvals item it made, and the owner's mode row. The agent audit log is append-only by design (the database refuses deletes), so its rows stay, marked with the run id.
