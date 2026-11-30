/**
 * The server-to-browser channel for Guide mode (AO9.1): one Server-Sent Events stream per open workspace, keyed by the
 * signed-in person. Events carry a monotonic id; each person keeps the last 50, so a browser that reconnects with
 * Last-Event-ID gets what it missed and nothing twice. A comment line every 25 seconds keeps proxies from closing an
 * idle stream; X-Accel-Buffering: no tells nginx not to buffer it.
 *
 * DEVIATION (documented, CLAUDE.md 12-factor "stateless where possible"): subscribers and the replay buffer live in this
 * process's memory. Production runs one backend container, so every intent and every stream meet here. A second backend
 * replica would need a shared bus (Postgres LISTEN/NOTIFY) before Guide mode could fan out across them. A restart drops
 * the buffer; browsers reconnect and simply start from the next event.
 */
import type { Response } from 'express';
import type { GuideEvent } from './guideHooks';

const KEEP = 50;
const HEARTBEAT_MS = 25_000;
interface Sent { id: number; event: GuideEvent }
let nextId = 1;
const buffers = new Map<string, Sent[]>();
const subscribers = new Map<string, Set<Response>>();

const key = (person: string) => person.trim().toLowerCase();
const frame = (s: Sent) => `id: ${s.id}\nevent: ${s.event.type}\ndata: ${JSON.stringify(s.event)}\n\n`;

export function publish(person: string, event: GuideEvent): number {
  const k = key(person);
  const sent = { id: nextId++, event };
  const buf = buffers.get(k) ?? [];
  buf.push(sent);
  if (buf.length > KEEP) buf.splice(0, buf.length - KEEP);
  buffers.set(k, buf);
  for (const res of subscribers.get(k) ?? []) res.write(frame(sent));
  return sent.id;
}

/** To everyone with a buffer or an open stream (the global off switch). */
export function publishAll(event: GuideEvent): void {
  for (const k of new Set([...buffers.keys(), ...subscribers.keys()])) publish(k, event);
}

/** Open a stream for a person; replays what came after lastEventId. Returns the unsubscribe function. */
export function subscribe(person: string, res: Response, lastEventId: number | null): () => void {
  const k = key(person);
  res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
  res.write(': connected\n\n');
  if (lastEventId !== null) for (const s of buffers.get(k) ?? []) if (s.id > lastEventId) res.write(frame(s));
  const set = subscribers.get(k) ?? new Set<Response>();
  set.add(res); subscribers.set(k, set);
  const beat = setInterval(() => res.write(': keep-alive\n\n'), HEARTBEAT_MS);
  beat.unref?.();
  return () => { clearInterval(beat); set.delete(res); if (!set.size) subscribers.delete(k); };
}

/** Test seams. */
export const openStreams = (person: string) => subscribers.get(key(person))?.size ?? 0;
export function resetChannel(): void { buffers.clear(); subscribers.clear(); nextId = 1; }
