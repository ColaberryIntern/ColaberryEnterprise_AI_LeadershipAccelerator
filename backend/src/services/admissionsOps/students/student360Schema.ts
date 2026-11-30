/**
 * The Student 360 contract (AO4.2, kit SPEC 4.4). Validated at the route boundary. Four status cards, each built ONLY
 * from facts of its own kind, each naming its source and that system's last good sync; one history across systems;
 * what is verified and what is not known, one line per system, built from what each adapter actually returned.
 */
import { z } from 'zod';
import { IsoTime, SystemId } from '../todaySchema';

export const STATUS_KINDS = ['academic', 'contract', 'financial', 'placement'] as const;
export type StatusKind = (typeof STATUS_KINDS)[number];

/** How one system was read for this student. */
export const READ_STATES = ['ok', 'sample', 'down', 'not_connected', 'not_linked'] as const;
export const ReadState = z.enum(READ_STATES);
export type ReadState = z.infer<typeof ReadState>;

export const CardState = z.enum(['known', 'sample', 'down', 'not_connected', 'not_linked', 'not_recorded', 'not_applicable']);
export type CardState = z.infer<typeof CardState>;

export const CardFact = z.object({ system: SystemId, value: z.string().min(1), detail: z.string().nullable(), as_of: IsoTime.nullable() });

export const StatusCard = z.object({
  kind: z.enum(STATUS_KINDS),
  state: CardState,
  facts: z.array(CardFact),
  /** The system this card speaks for: the one that stated it, or the one that should have and could not. */
  source: SystemId.nullable(),
  /** That system's last good sync (Setup's freshness); null when never, or not connected. */
  synced_at: IsoTime.nullable(),
  note: z.string().nullable(),
});
export type StatusCard = z.infer<typeof StatusCard>;

/** AO10.1 (M4 D6): the lead stage as GHL states it, beside (never inside) the four cards. changed_at is when GHL
 *  recorded the stage; pulled_at is when this page read it. Same states as a card, so a failed read is never blank. */
export const LeadLine = z.object({
  state: CardState, system: SystemId, value: z.string().nullable(), detail: z.string().nullable(),
  changed_at: IsoTime.nullable(), pulled_at: IsoTime.nullable(), note: z.string().nullable(),
});
export type LeadLine = z.infer<typeof LeadLine>;

export const SystemReadOut = z.object({
  system: SystemId, name: z.string(), state: ReadState, error_class: z.string().nullable(),
  record_ids: z.array(z.string()), synced_at: IsoTime.nullable(),
});

export const IdentityLinkOut = z.object({
  /** The link row id (null for a sample person), used to confirm or reject a queued match. */
  id: z.string().nullable(),
  system: SystemId, system_id: z.string(), match_method: z.string(), confidence: z.string(),
  status: z.enum(['linked', 'needs_review', 'rejected']), reason: z.string().nullable(),
});

export const Student360Payload = z.object({
  sample: z.boolean(),
  generated_at: IsoTime,
  identity: z.object({
    enterprise_ref: z.string().min(1), name: z.string().min(1), email: z.string().nullable(), phone: z.string().nullable(),
    program: z.string().nullable(), links: z.array(IdentityLinkOut),
  }),
  cards: z.object({ academic: StatusCard, contract: StatusCard, financial: StatusCard, placement: StatusCard }),
  lead: LeadLine,
  systems: z.array(SystemReadOut),
  history: z.array(z.object({ system: SystemId, at: IsoTime, kind: z.string(), summary: z.string() })),
  verified: z.array(z.object({ system: SystemId, text: z.string().min(1) })),
  not_known: z.array(z.object({ system: SystemId, state: ReadState, text: z.string().min(1) })),
  open_items: z.array(z.object({ kind: z.enum(['identity_review', 'source_down', 'attention']), system: SystemId.nullable(), text: z.string().min(1) })),
});
export type Student360Payload = z.infer<typeof Student360Payload>;

/** A student ref in a URL: a platform enrollment id or a sample ref. Letters, digits and dashes only. */
export const Student360Params = z.object({ ref: z.string().min(1).max(64).regex(/^[A-Za-z0-9-]+$/) }).strict();
