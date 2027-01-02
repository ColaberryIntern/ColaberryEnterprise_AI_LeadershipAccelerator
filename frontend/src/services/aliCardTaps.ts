/**
 * SC8.2: the card's tap sender (R5_DESIGN_NOTE.md D3). First-party only: taps go to /api/ali/session/:id/events,
 * keyed by the visit id the server issued. No fingerprint, no third-party script, never typed text (a target is a
 * key such as an opportunity key or a story slug; anything else is dropped here, so one stray value can never cost
 * the whole batch a 400).
 *
 * - Batches: sends every 3 seconds, or at once when 20 taps are waiting (the route takes at most 50).
 * - Retries once on a network failure or a 5xx, then drops the batch: taps are best effort and never block the card.
 * - On pagehide everything waiting goes out with navigator.sendBeacon (a typed Blob, so express.json reads it).
 * - seq: a per-visit counter kept in localStorage, so a reload continues the sequence and a replayed batch adds nothing.
 *
 * Its own module on purpose: aliCardApi is mocked whole in several tests, and this must stay independent of axios.
 */

export type TapName =
  | 'tile_open' | 'offering_action' | 'partner_open' | 'sheet_close'
  | 'save_contact' | 'linkedin_open' | 'exchange_open' | 'exchange_sent'
  | 'sample_chip' | 'answer_sent' | 'opportunity_open' | 'custom_problem' | 'back'
  | 'unit_switch' | 'slider_change' | 'watch_run' | 'run_approve'
  | 'blueprint_get' | 'blueprint_saved' | 'copy_link' | 'build_with_ali' | 'other_opportunities'
  | 'story_open' | 'signup_sent' | 'qr_share_open' | 'website_open'
  // SP2.1: a Solution Pack opened from the card; the target is the pack slug.
  | 'pack_option_open';

export interface QueuedTap { seq: number; name: TapName; target?: string }

export interface TapSenderOptions {
  fetchImpl?: (url: string, init: RequestInit) => Promise<{ ok: boolean; status: number }>;
  beacon?: (url: string, data: Blob) => boolean;
  storage?: Pick<Storage, 'getItem' | 'setItem'> | null;
  intervalMs?: number;
  retryMs?: number;
  base?: string;
}

export interface TapSender {
  tap(name: TapName, target?: string | null): void;
  /** Send what is waiting now (fetch). */
  flush(): Promise<void>;
  /** Send what is waiting with sendBeacon (page is going away). */
  flushOnHide(): void;
  dispose(): void;
}

export const TAP_INTERVAL_MS = 3000;
export const TAP_EAGER_AT = 20;
const BATCH_MAX = 50;
const KEY = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,119}$/;
const seqKey = (sid: string): string => `ali_card_tap_seq:${sid}`;

export const safeTarget = (t: string | null | undefined): string | undefined => (typeof t === 'string' && KEY.test(t) ? t : undefined);

function defaultStorage(): Pick<Storage, 'getItem' | 'setItem'> | null {
  try { return window.localStorage; } catch { return null; }
}

export function createTapSender(sessionId: string, opts: TapSenderOptions = {}): TapSender {
  const fetchImpl = opts.fetchImpl ?? ((url: string, init: RequestInit) => fetch(url, init));
  const beacon = opts.beacon ?? ((url: string, data: Blob) => (typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function' ? navigator.sendBeacon(url, data) : false));
  const storage = opts.storage === undefined ? defaultStorage() : opts.storage;
  const intervalMs = opts.intervalMs ?? TAP_INTERVAL_MS;
  const retryMs = opts.retryMs ?? 1000;
  const url = `${opts.base ?? (process.env.REACT_APP_API_URL || '')}/api/ali/session/${encodeURIComponent(sessionId)}/events`;

  let seq = Number(storage?.getItem(seqKey(sessionId)) ?? 0) || 0;
  let queue: QueuedTap[] = [];
  let timer: ReturnType<typeof setTimeout> | null = null;
  let disposed = false;

  const nextSeq = (): number => {
    seq += 1;
    try { storage?.setItem(seqKey(sessionId), String(seq)); } catch { /* private mode: the in-memory counter still orders this page's taps */ }
    return seq;
  };

  const send = async (batch: QueuedTap[], attempt = 1): Promise<void> => {
    try {
      const res = await fetchImpl(url, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ taps: batch }), keepalive: true, credentials: 'omit',
      });
      if (res.status >= 500 && attempt === 1) await new Promise((r) => setTimeout(r, retryMs)).then(() => send(batch, 2));
    } catch {
      if (attempt === 1) await new Promise((r) => setTimeout(r, retryMs)).then(() => send(batch, 2));
    }
  };

  const take = (): QueuedTap[][] => {
    const batches: QueuedTap[][] = [];
    while (queue.length) batches.push(queue.splice(0, BATCH_MAX));
    return batches;
  };

  const flush = async (): Promise<void> => {
    if (timer) { clearTimeout(timer); timer = null; }
    await Promise.all(take().map((b) => send(b)));
  };

  return {
    tap(name, target) {
      if (disposed) return;
      const t = safeTarget(target);
      queue.push(t ? { seq: nextSeq(), name, target: t } : { seq: nextSeq(), name });
      if (queue.length >= TAP_EAGER_AT) { void flush(); return; }
      if (!timer) timer = setTimeout(() => { timer = null; void flush(); }, intervalMs);
    },
    flush,
    flushOnHide() {
      if (timer) { clearTimeout(timer); timer = null; }
      for (const b of take()) {
        const data = new Blob([JSON.stringify({ taps: b })], { type: 'application/json' });
        if (!beacon(url, data)) void send(b);
      }
    },
    dispose() {
      disposed = true;
      if (timer) { clearTimeout(timer); timer = null; }
      queue = [];
    },
  };
}
