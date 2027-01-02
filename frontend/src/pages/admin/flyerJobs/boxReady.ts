import type { Job, PickupCall } from '../../../services/flyerJobApi';

/** "Your box is ready" (FJ3): the message Ali pastes into the TaskRabbit chat. The app sends nothing itself. */

/** A shop with no street address is saved as "Map: lat, lng"; the tasker gets a link that opens that point. */
export function placeForChat(address: string): string {
  const m = /^Map: (-?\d+(?:\.\d+)?), (-?\d+(?:\.\d+)?)$/.exec(address.trim());
  return m ? `https://www.google.com/maps/search/?api=1&query=${m[1]},${m[2]}` : address.trim();
}

export function boxReadyMessage(job: Pick<Job, 'pickup'>): string {
  const p = job.pickup;
  const line = (label: string, v: string | null) => (v && v.trim() ? [`${label}: ${v.trim()}`] : []);
  return [
    'Hi! Your box of flyers is ready to pick up.',
    ...line('Shop', p.store), ...line('Where', p.address ? placeForChat(p.address) : null),
    ...line('Order number', p.order_ref), ...line('Name on the order', p.name), ...line('Notes', p.notes),
    'Once you have the box, open your job link to see each stop. Thank you!',
  ].join('\n');
}

/** What the tasker would have to ask about, in the words used on the Pickup form. */
export function missingForPickup(job: Pick<Job, 'pickup'>): string[] {
  const p = job.pickup;
  return ([['store', p.store], ['address', p.address], ['order reference', p.order_ref], ['pickup name', p.name]] as const)
    .filter(([, v]) => !v || !v.trim()).map(([label]) => label);
}

const CALL_STATES: Record<string, string> = {
  requested: 'Starting the call...', reserved: 'Starting the call...', dispatching: 'Starting the call...', queued: 'Starting the call...',
  ringing: 'Ringing the test number...', answered: 'On the call now.', session_active: 'On the call now.',
  completed: 'The test call finished.', busy: 'The test number was busy.', no_answer: 'Nobody answered the test call.',
  failed: 'The test call failed.', canceled: 'The test call was canceled.', blocked: 'The test call was blocked. Nothing was dialed.',
  dispatch_unknown: 'The phone company did not confirm the call, so it may still ring. Wait before trying again.',
};
export const callStateText = (state: string): string => CALL_STATES[state] ?? `Call status: ${state.replace(/_/g, ' ')}.`;

const RUNNING = new Set(['requested', 'reserved', 'dispatching', 'queued', 'ringing', 'answered', 'session_active']);
/** A call ends by itself after 3 minutes; past 5 the page stops asking for its status. */
export const WATCH_MS = 5 * 60 * 1000;
export const isRunning = (c: PickupCall['last_call'], now: number): boolean =>
  c !== null && RUNNING.has(c.state) && now - Date.parse(c.created_at) < WATCH_MS;
