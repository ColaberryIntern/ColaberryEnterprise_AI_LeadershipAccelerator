import api from '../utils/api';

/** Buzz watches (WL9.2): a Short's buzz check re-run every night until it posts. Full administrators only. */
export type ShortSlot = 'A' | 'B' | 'C' | 'D';
export interface BuzzWatch {
  id: string; slot: ShortSlot; topic: string; names: string[]; queries: string[]; post_on: string;
  last_checked_on: string | null; last_pass: boolean | null; last_reason: string | null; alerted_on: string | null;
}
export interface WatchList { enabled: boolean; watches: BuzzWatch[] }
export interface AddWatchRequest { slot: ShortSlot; topic: string; names: string[]; likeOursQueries: string[]; postOn: string }

const BASE = '/api/admin/live/buzz-watches';
export const listBuzzWatches = async (): Promise<WatchList> => (await api.get(BASE)).data;
export const addBuzzWatch = async (req: AddWatchRequest): Promise<{ watch: BuzzWatch; created: boolean }> => (await api.post(BASE, req)).data;
export const removeBuzzWatch = async (id: string): Promise<void> => { await api.delete(`${BASE}/${id}`); };
