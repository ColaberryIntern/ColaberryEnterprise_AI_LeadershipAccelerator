#!/usr/bin/env node
/*
 * scaffold-demo-spec: read a project's Command Center data and write a first-pass
 * demo-spec.json at schema_version 2: screens, navigation, the Human / Agent split, seeded
 * sample rows, AND the trust-and-work timeline the spec contract requires.
 *
 *   node tools/scaffold-demo-spec.mjs --repo <repo root> [--out demo/demo-spec.json]
 *
 * `scaffold-demo-core.mjs` and `scaffold-demo-events.mjs` must sit BESIDE this file. They are
 * imported by relative path, so moving one without the others stops the tool at its first line.
 *
 * READS (all written by the spine or by STORY-000, never by this tool):
 *   .colaberry/plan.json            requirements, stories, agents, derived roles/systems/guardrails
 *   .colaberry/manifest.json        plan version + hash (stamped on the demo so staleness shows)
 *   command-center/data-model.json  the proposed tables: the shape of the sample data
 *
 * ---- WHY THIS FILE IS ONLY A SHELL ----------------------------------------
 *
 * The derivation used to live here. The PLATFORM needs the same one: when a student publishes
 * from the portal, the server builds their demo from the data model they upload, and with no
 * way to reach this file it emitted a trust timeline and no screens at all. One card, four
 * audit lines: an audit trail rather than a preview of anything.
 *
 * Two copies of one derivation is the failure this repo keeps naming, so the derivation moved
 * to `backend/src/services/sbp/demoScaffold/spec.ts`. The server imports it, and the core
 * beside this file is emitted from those same bytes. What stays here is the part the server
 * must NOT have: reading a disk, parsing an argv, and writing a file.
 *
 * PURE apart from the file reads and the one write: no clock, no network, no Math.random. The
 * sample is seeded from the plan hash, so the same plan always gives the same demo and a
 * reviewer can tell "the plan changed" from "the dice changed".
 *
 * This is the FLOOR, not the finished demo. It is correct and connected but generic. The story
 * prompt has the builder's agent refine it into one believable scenario.
 */
import fs from 'node:fs';
import path from 'node:path';
import { buildScaffoldSpec } from './scaffold-demo-core.mjs';

const args = Object.fromEntries(process.argv.slice(2).reduce((acc, a, i, all) => (a.startsWith('--') ? [...acc, [a.slice(2), all[i + 1]]] : acc), []));
const repo = args.repo || '.';
const out = args.out || path.join(repo, 'demo', 'demo-spec.json');
const read = (p) => JSON.parse(fs.readFileSync(path.join(repo, p), 'utf8'));
const tryRead = (p) => { try { return read(p); } catch { return null; } };

const spec = buildScaffoldSpec({
  plan: read('.colaberry/plan.json'),
  manifest: tryRead('.colaberry/manifest.json') || {},
  dataModel: tryRead('command-center/data-model.json') || { tables: [] },
});

fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, `${JSON.stringify(spec, null, 2)}\n`);
console.log(`wrote ${out}: ${Object.keys(spec.screens).length} screens, ${Object.keys(spec.entities).length} entities, ${Object.values(spec.entities).reduce((n, e) => n + e.rows.length, 0)} sample rows, ${spec.events.length} timeline events, seed ${spec.source.seed}`);
