import type { ProgramView } from './programStore';

/**
 * What kind of post a published post is (Release 5, W1). The label the "what's working" step groups posts by.
 *
 * Not the program's `series` field: that is the video-series registry (series.ts). A fixed list in code, so a value can
 * never drift between the tag route, the scoring and the scorecard's sentences, and every label is checked against the
 * scorecard's tone rules in its tests. Adding a kind is a code change on purpose.
 */
export const POST_KINDS = [
  { key: 'role_shift', label: 'Role Shift' },
  { key: 'ai_with_ali', label: 'AI with Ali' },
  { key: 'class_promo', label: 'Class promo' },
  { key: 'class_recap', label: 'Class recap' },
  { key: 'road_notes', label: 'Road notes' },
  { key: 'teardown', label: 'Workflow teardown' },
  { key: 'point_of_view', label: 'Point of view' },
  { key: 'other', label: 'Other' },
] as const;

export type PostKind = typeof POST_KINDS[number]['key'];
export const POST_KIND_KEYS = POST_KINDS.map((k) => k.key) as [PostKind, ...PostKind[]];

export interface Choice { key: string; label: string }
export interface TagChoices { post_kinds: Choice[]; pillars: Choice[]; formats: Choice[] }

const words = (s: string): string => s.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());
const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null);

/**
 * The values a tag may take for this brand: the fixed kinds, the program's own pillars, and the formats its grid uses.
 * Pure. A program with no pillars or no grid gives empty lists, so a pillar or format tag is then refused, never guessed.
 */
export function tagChoices(program: Pick<ProgramView, 'fields'>): TagChoices {
  const pillars = (Array.isArray(program.fields.pillars) ? program.fields.pillars : [])
    .map((p) => ({ key: str((p as { key?: unknown }).key), label: str((p as { label?: unknown }).label) }))
    .filter((p): p is { key: string; label: string | null } => p.key !== null)
    .map((p) => ({ key: p.key, label: p.label ?? words(p.key) }));
  const grid = program.fields.slot_grid as { slots?: Array<{ format?: unknown; fallback_format?: unknown }> } | null | undefined;
  const formats = [...new Set((grid?.slots ?? []).flatMap((s) => [str(s.format), str(s.fallback_format)]).filter((f): f is string => f !== null))]
    .sort().map((key) => ({ key, label: words(key) }));
  return { post_kinds: POST_KINDS.map((k) => ({ key: k.key, label: k.label })), pillars, formats };
}

export const postKindLabel = (key: string | null | undefined): string | null => POST_KINDS.find((k) => k.key === key)?.label ?? null;
