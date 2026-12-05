/**
 * Basecamp C23 (round-1 leftovers), decided by Ali 2026-12-04: "Declare 3, skip graph".
 *
 * Backend code requires pdfkit, adm-zip and @modelcontextprotocol/sdk, but until this change only the repo root
 * declared them, and only as devDependencies. They reached the production image by accident: the backend
 * Dockerfile runs a plain `npm ci`, which installs dev packages too. Any `npm ci --omit=dev` would have broken
 * the gov-bid ZIP reader, the proposal OOXML reader and the MCP servers.
 *
 * These tests hold the declaration in place on both sides: backend/package.json says it, and the one root
 * lockfile agrees (the backend workspace entry lists it and the installed entry is no longer marked dev), because
 * an out-of-sync lockfile fails `npm ci` in the image build.
 *
 * @microsoft/microsoft-graph-client is deliberately NOT declared: msGraphService requires it lazily, it is
 * installed nowhere today, and declaring it would add a new package to the production image. That stays Ali's call.
 */
import * as fs from 'fs';
import * as path from 'path';

const repoRoot = path.resolve(__dirname, '..', '..', '..');
const backendPkg = JSON.parse(fs.readFileSync(path.join(repoRoot, 'backend', 'package.json'), 'utf8'));
const lock = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package-lock.json'), 'utf8'));

const DECLARED = ['pdfkit', 'adm-zip', '@modelcontextprotocol/sdk'] as const;

describe('backend declares the packages its code requires (C23)', () => {
  it.each(DECLARED)('%s is a backend production dependency', (name) => {
    expect(backendPkg.dependencies?.[name]).toEqual(expect.any(String));
    expect(backendPkg.devDependencies?.[name]).toBeUndefined();
  });

  it.each(DECLARED)('%s: the lockfile backend workspace entry agrees with backend/package.json', (name) => {
    expect(lock.packages.backend.dependencies[name]).toBe(backendPkg.dependencies[name]);
  });

  it.each(DECLARED)('%s: the installed lockfile entry is a production package, not dev', (name) => {
    const entry = lock.packages[`node_modules/${name}`];
    expect(entry).toBeDefined();
    expect(entry.dev).toBeUndefined();
  });

  it('the lockfile backend entry lists exactly what backend/package.json declares', () => {
    expect(lock.packages.backend.dependencies).toEqual(backendPkg.dependencies);
  });

  it('microsoft-graph-client stays undeclared (adding it to the image is a separate decision)', () => {
    expect(backendPkg.dependencies?.['@microsoft/microsoft-graph-client']).toBeUndefined();
    expect(lock.packages['node_modules/@microsoft/microsoft-graph-client']).toBeUndefined();
  });
});
