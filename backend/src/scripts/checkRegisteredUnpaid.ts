/**
 * Registered but not paid? Check a list of people (Task 3, intern request 216b253f, step 2). READ ONLY: it reads the
 * platform database and PaySimple (GET only) and prints answers. It changes nothing, sends nothing, and is safe to rerun.
 *
 * Input on stdin, so emails are never written to a file on the server:
 *   [{"label":"Person 1","email":"someone@example.com"}, ...]
 * Output: one line per person with the label, the answer, the registration date, the reasons and any app.colaberry vs
 * PaySimple mismatches, then the totals. Emails and names are never printed, only the label.
 *
 *   docker exec -i accelerator-backend node dist/scripts/checkRegisteredUnpaid.js < people.json
 *
 * Exit codes: 0 done (even when some answers are "Can't tell"), 1 the database could not be reached, 2 bad input.
 */
import { sequelize } from '../config/database';
import { classifyRegisteredUnpaid, ANSWER_LABEL, type Answer, type Verdict } from '../services/admissionsOps/payments/registeredUnpaid';
import { readPerson, liveReadDeps, type ReadDeps } from '../services/admissionsOps/payments/registeredUnpaidReads';

export interface PersonInput { label: string; email: string }
export interface PersonResult extends Verdict { person: string; ms: number }

const MAX_PEOPLE = 50;

/** Validates the stdin JSON. Throws a message fit to print; never echoes an email back. */
export function parsePeople(raw: string): PersonInput[] {
  let data: unknown;
  try { data = JSON.parse(raw); } catch { throw new Error('Input is not JSON. Expected [{"label":"Person 1","email":"..."}].'); }
  if (!Array.isArray(data) || data.length === 0) throw new Error('Input must be a non-empty list of people.');
  if (data.length > MAX_PEOPLE) throw new Error(`At most ${MAX_PEOPLE} people per run.`);
  const labels = new Set<string>();
  return data.map((p, i) => {
    const label = typeof (p as PersonInput)?.label === 'string' ? (p as PersonInput).label.trim() : '';
    const email = typeof (p as PersonInput)?.email === 'string' ? (p as PersonInput).email.trim() : '';
    if (!label || label.length > 40) throw new Error(`Entry ${i + 1}: label is missing or longer than 40 characters.`);
    if (/@/.test(label)) throw new Error(`Entry ${i + 1}: the label must not be an email.`);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error(`Entry ${i + 1} (${label}): email is missing or malformed.`);
    if (labels.has(label)) throw new Error(`Entry ${i + 1}: label "${label}" is used twice.`);
    labels.add(label);
    return { label, email };
  });
}

/** One person at a time, so a slow PaySimple read never fans out into a burst of calls. */
export async function checkPeople(people: PersonInput[], deps: ReadDeps): Promise<PersonResult[]> {
  const out: PersonResult[] = [];
  for (const p of people) {
    const t0 = Date.now();
    const { enrollments, paysimple } = await readPerson(p.email, deps);
    out.push({ person: p.label, ...classifyRegisteredUnpaid(enrollments, paysimple), ms: Date.now() - t0 });
  }
  return out;
}

export function formatResults(results: PersonResult[]): string {
  const lines = results.map((r) => [
    `${r.person}: ${r.label}`,
    `  registered: ${r.registered_on ?? 'not found'}; took ${(r.ms / 1000).toFixed(1)} s`,
    ...r.reasons.map((x) => `  - ${x}`),
    ...r.mismatches.map((x) => `  ! mismatch: ${x}`),
  ].join('\n'));
  const count = (a: Answer) => results.filter((r) => r.answer === a).length;
  const totals = (Object.keys(ANSWER_LABEL) as Answer[]).map((a) => `${ANSWER_LABEL[a]} ${count(a)}`).join(', ');
  const mismatched = results.filter((r) => r.mismatches.length).length;
  return [...lines, '', `Totals: ${totals}. People with a mismatch: ${mismatched} of ${results.length}.`].join('\n');
}

async function readStdin(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const c of process.stdin) chunks.push(c as Buffer);
  return Buffer.concat(chunks).toString('utf8');
}

async function main(): Promise<void> {
  let people: PersonInput[];
  try { people = parsePeople(await readStdin()); } catch (err) {
    console.error(JSON.stringify({ level: 'error', service: 'checkRegisteredUnpaid', event: 'bad_input', error_class: 'ValidationError', message: (err as Error).message }));
    process.exit(2);
  }
  try { await sequelize.authenticate(); } catch (err) {
    console.error(JSON.stringify({ level: 'error', service: 'checkRegisteredUnpaid', event: 'db_unreachable', error_class: 'UpstreamUnavailable', message: String((err as Error)?.message ?? err).slice(0, 200) }));
    process.exit(1);
  }
  const t0 = Date.now();
  const results = await checkPeople(people, liveReadDeps);
  console.log(formatResults(results));
  console.error(JSON.stringify({ level: 'info', service: 'checkRegisteredUnpaid', event: 'run_done', outcome: 'success', duration_ms: Date.now() - t0, context: { people: results.length } }));
  await sequelize.close();
}

if (require.main === module) void main();
