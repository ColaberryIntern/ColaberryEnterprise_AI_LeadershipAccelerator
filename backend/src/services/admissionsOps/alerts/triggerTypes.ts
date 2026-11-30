/**
 * One alert trigger (AO5.1, kit blueprint). `needs` names every system the evaluator reads; the engine checks them
 * before it runs (alertEngine.gate). `evaluate` is deterministic: the same records in, the same candidates out. A
 * trigger whose systems are not connected yet is still registered, with an evaluate that is never reached.
 */
import type { SystemId } from '../sources/sourceTypes';
import type { SectionId } from '../todaySchema';

export interface AlertCandidate {
  subject_kind: 'student' | 'group';
  /** The student's enterprise ref, or a stable key for a group alert (for example "target:2026-12"). */
  subject_ref: string;
  subject_label: string;
  /** Why, from the records, in one sentence. Names the facts, never a guess. */
  reason: string;
}

export interface TriggerDef {
  id: string;
  label: string;
  section: SectionId;
  needs: SystemId[];
  /** Set when the trigger needs data nothing reads yet, even though its systems are connected (reported as needs_system). */
  unavailable?: string;
  evaluate: (now: Date) => Promise<AlertCandidate[]>;
}
