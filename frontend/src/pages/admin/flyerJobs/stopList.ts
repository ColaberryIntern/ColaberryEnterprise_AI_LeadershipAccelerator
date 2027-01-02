import type { PlannedStop } from '../../../services/flyerJobApi';

/**
 * Planned stops as pasted text (FJ4). Pure. One stop per line, in the order the tasker should visit them:
 * "Name, address", or the two columns of a spreadsheet (a tab between them), or "Name | address". A line that is only an
 * address ("100 Sample St, Plano") uses its first part as the name. A leading "1." or "2)" is dropped.
 */
export const MAX_STOP_NAME = 120;
export const MAX_STOP_ADDRESS = 300;

export function parseStop(raw: string): PlannedStop | null {
  const line = raw.replace(/^\s*\d{1,3}[.)]\s+/, '').trim();
  if (!line) return null;
  const cut = /\t|\s\|\s/.exec(line) ?? /,/.exec(line);
  if (!cut) return { name: line, address: line };
  const name = line.slice(0, cut.index).trim();
  const rest = line.slice(cut.index + cut[0].length).split(/\t|\s\|\s/).map((s) => s.trim()).filter(Boolean).join(', ');
  if (!name || !rest) return { name: name || rest, address: name || rest };
  return cut[0] === ',' && /^\d+\s/.test(line) ? { name, address: line } : { name, address: rest };
}

export const parseStops = (text: string): PlannedStop[] => text.split(/\r?\n/).map(parseStop).filter((s): s is PlannedStop => s !== null);

/** Back to text for editing. Tabs, so a name with a comma in it survives the round trip. */
export const stopsToText = (stops: ReadonlyArray<PlannedStop | null>): string =>
  stops.filter((s): s is PlannedStop => s !== null).map((s) => `${s.name}\t${s.address}`).join('\n');

/** The first thing wrong with the list, or null. The server checks the same rules. */
export function stopsProblem(stops: readonly PlannedStop[], max: number): string | null {
  if (stops.length > max) return `There are ${stops.length} stops, and this job can hold ${max}.`;
  const long = stops.findIndex((s) => s.name.length > MAX_STOP_NAME || s.address.length > MAX_STOP_ADDRESS);
  return long >= 0 ? `Stop ${long + 1} is too long.` : null;
}
