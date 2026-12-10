/**
 * WC3.3 (CC-20261205-sch1): can a member with these roles VIEW a channel? Pure, Discord's documented order:
 *   base = @everyone role | each of the member's roles  (ADMINISTRATOR → everything)
 *   then the channel's overwrites: @everyone (deny, allow), the member's roles combined (deny, allow), the member itself.
 * Permission fields arrive as decimal strings (64-bit), so BigInt throughout. A value that is not a number string is 0n
 * (no permission), never a throw: a malformed overwrite can only hide a room, never reveal one.
 */
export const VIEW_CHANNEL = 1n << 10n;
export const ADMINISTRATOR = 1n << 3n;

export interface DiscordRole { id: string; permissions: string }
/** type 0 = role, 1 = member. */
export interface Overwrite { id: string; type: number; allow: string; deny: string }
export interface Viewer { userId: string | null; roleIds: string[] }

export const bits = (v: unknown): bigint => (typeof v === 'string' && /^\d{1,20}$/.test(v) ? BigInt(v) : typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 ? BigInt(v) : 0n);

/** The member's permissions in the guild, before any channel overwrite. guildId is the @everyone role's id. */
export function basePermissions(guildId: string, roles: DiscordRole[], viewer: Viewer): bigint {
  const byId = new Map(roles.map((r) => [r.id, bits(r.permissions)]));
  let p = byId.get(guildId) ?? 0n;
  for (const id of viewer.roleIds) p |= byId.get(id) ?? 0n;
  return p;
}

export function canView(guildId: string, roles: DiscordRole[], overwrites: Overwrite[], viewer: Viewer): boolean {
  const base = basePermissions(guildId, roles, viewer);
  if (base & ADMINISTRATOR) return true;
  let p = base;
  const everyone = overwrites.find((o) => o.type === 0 && o.id === guildId);
  if (everyone) p = (p & ~bits(everyone.deny)) | bits(everyone.allow);
  let allow = 0n, deny = 0n;
  for (const o of overwrites) {
    if (o.type === 0 && o.id !== guildId && viewer.roleIds.includes(o.id)) { allow |= bits(o.allow); deny |= bits(o.deny); }
  }
  p = (p & ~deny) | allow;
  const mine = viewer.userId ? overwrites.find((o) => o.type === 1 && o.id === viewer.userId) : undefined;
  if (mine) p = (p & ~bits(mine.deny)) | bits(mine.allow);
  return (p & VIEW_CHANNEL) !== 0n;
}
