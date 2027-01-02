/**
 * Regenerate `backend/src/data/platformOperations/schedulerRegistryScan.ts` from the scheduler source.
 *
 *   npx ts-node backend/src/scripts/scanSchedulerRegistry.ts
 *   npx ts-node backend/src/scripts/scanSchedulerRegistry.ts --check   # exit 1 if stale
 *
 * One responsibility: write that list. It reads two source files, talks to no database, and a second run
 * on unchanged source rewrites the same bytes. The test suite compares the committed file with the source,
 * so adding a scheduler entry without regenerating fails there.
 */
import fs from 'fs';
import path from 'path';
import { scanSchedulerRegistry } from '../services/platformOperations/timerWatch/scanSchedulerRegistry';
import type { SchedulerRegistryEntry } from '../services/platformOperations/timerWatch/timerWatchTypes';

const SRC = path.resolve(__dirname, '..');
const OUT_FILE = path.join(SRC, 'data', 'platformOperations', 'schedulerRegistryScan.ts');

const HEADER = `/**
 * GENERATED FILE - DO NOT EDIT BY HAND.
 *
 * Every entry of the scheduler's two registries (services/aiOpsScheduler.ts) and the ai_agents row its
 * runs are recorded on. Regenerate with:  npx ts-node backend/src/scripts/scanSchedulerRegistry.ts
 */
import type { SchedulerRegistryEntry } from '../../services/platformOperations/timerWatch/timerWatchTypes';

export const SCHEDULER_REGISTRY_SCAN: readonly SchedulerRegistryEntry[] = [
`;

export function render(entries: readonly SchedulerRegistryEntry[]): string {
  const lines = entries.map((e) => `  { registry: ${JSON.stringify(e.registry)}, agentName: ${JSON.stringify(e.agentName)}, `
    + `label: ${JSON.stringify(e.label)}, schedule: ${JSON.stringify(e.schedule)}, how: ${JSON.stringify(e.how)}, row: ${JSON.stringify(e.row)} },`);
  return `${HEADER}${lines.join('\n')}\n];\n`;
}

/** The list as the source stands now. Exported for the freshness test. */
export function scanFromDisk(): SchedulerRegistryEntry[] {
  const read = (f: string) => fs.readFileSync(path.join(SRC, 'services', f), 'utf8');
  return scanSchedulerRegistry(read('aiOpsScheduler.ts'), read('aiOrchestrator.ts'));
}

function main(): void {
  const entries = scanFromDisk();
  const next = render(entries);
  const current = fs.existsSync(OUT_FILE) ? fs.readFileSync(OUT_FILE, 'utf8').replace(/\r\n/g, '\n') : '';
  if (process.argv.includes('--check')) {
    if (current === next) { console.log(`scheduler registry scan is current: ${entries.length} entries`); return; }
    console.error('scheduler registry scan is STALE. Run: npx ts-node backend/src/scripts/scanSchedulerRegistry.ts');
    process.exit(1);
  }
  fs.writeFileSync(OUT_FILE, next);
  console.log(`${current === next ? 'unchanged' : 'rewrote'} schedulerRegistryScan.ts: ${entries.length} entries`);
}

if (require.main === module) main();
