import api from '../utils/api';
import type { SelectedOpportunity } from './aliCardApi';
import type { RecipientCard } from './connectReviewApi';

/**
 * The contact's personalized card (SC6.5). Shapes mirror backend/src/routes/aliPersonalCardRoutes.ts. Quiet: the page
 * shows its own states (a 404 shows the standard card).
 */
export interface PersonalCard { card: RecipientCard; share: boolean; expires_at: string; blueprints: SelectedOpportunity[] }

/** A card token as minted (16 random bytes, base64url); anything else never reaches the server. */
export const isCardToken = (t: string | undefined): t is string => typeof t === 'string' && /^[A-Za-z0-9_-]{22}$/.test(t);

export async function fetchPersonalCard(token: string): Promise<PersonalCard> {
  return (await api.get<PersonalCard>(`/api/ali/p/${encodeURIComponent(token)}`, { quiet: true })).data;
}

export async function setSharing(token: string, share: boolean): Promise<boolean> {
  return (await api.post<{ share: boolean }>(`/api/ali/p/${encodeURIComponent(token)}/sharing`, { share }, { quiet: true })).data.share;
}
