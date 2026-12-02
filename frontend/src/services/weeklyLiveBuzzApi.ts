import api from '../utils/api';

/** The buzz check for a trend Short (Ali's Dec 2 rules). Full administrators only; others get a 403. Read-only. */
export interface BuzzVideo { id: string; url: string; title: string; channel: string; description: string; views: number | null; publishedAt: string; ageDays: number }
export interface BuzzPart { pass: boolean; days: number; checked: number; meeting: number; proof: BuzzVideo[] }
export interface BuzzResult { pass: boolean; topic: BuzzPart; likeOurs: BuzzPart; reason: string; humanCheck: string; topicName: string; checkedAt: string; searches: number }
export interface BuzzRequest { topic: string; names: string[]; likeOursQueries: string[] }

export async function runBuzzCheck(req: BuzzRequest): Promise<BuzzResult> {
  return (await api.post('/api/admin/live/buzz-check', req)).data;
}
