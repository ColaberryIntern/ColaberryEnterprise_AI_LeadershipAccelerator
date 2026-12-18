/**
 * design_token_drift_scan: the recorded decisions (the approved exception list) (CC-20261218-cd73).
 *
 * WHY THIS EXISTS. Half of the audit is judgment, and the request is explicit that people keep it:
 * which role a literal paints after tracing it across files, whether a string is a preview (D6), a
 * comment (A3), a chart series (A1), a dark palette, and which exception (EX-1a ... EX-11) holds an
 * occurrence open for Aleem. Mihret made those calls one distinct value at a time in L1 (2026-12-12),
 * and Aleem accepted that baseline on 2026-12-15. The tool APPLIES them; it never makes them.
 *
 * HOW A DECISION FINDS ITS OCCURRENCE. Each decision is keyed by file, a fingerprint of the line's
 * text, the normalised value and its index among equal values on that line. A decision follows its
 * line when the line moves; when the line's text changes, it no longer applies, and the occurrence
 * is reported as `no-record` (new or changed since the decision), never guessed.
 *
 * WHAT IS NOT HERE: the outcome (exact, near, gap ...). The classifier computes that from the role
 * and the contract at the scanned commit, so a token change is reflected without a new decision. The
 * outcome Mihret recorded is kept only so the acceptance comparison can show every difference.
 */
import { lineFingerprint, lineKeys } from './fingerprint';
import l1Ledger from '../rules/l1-48fb4906.decisions.json';

/** How an occurrence is reported (L1 `line_kind`). */
export type DecisionKind =
  | 'colour'                // classified, counted on the colour line
  | 'unresolved'            // held open under an exception ID for Aleem
  | 'D6 preview'            // preview string: reported, not ratcheted
  | 'allow-listed'          // A3 comment or documentation
  | 'dataviz'               // A1 chart literal: own line
  | 'dark-only'             // dark palette: own line, not classified
  | 'open'                  // R0 2.2 bridge literal with no D3 role
  | 'inventory-correction'; // not a colour (L1 step 32): kept, never counted

export interface Decision {
  readonly kind: DecisionKind;
  /** Roles it paints, e.g. ['text'] or ['background', 'border']; empty when the decision gives none. */
  readonly roles: readonly string[];
  /** Exception ID when held open (EX-1a ... EX-11, EX-5/EX-9). */
  readonly exception: string | null;
  /** The L1 value ID, e.g. C0001. */
  readonly ref: string;
  /** The outcome recorded in L1, for comparison only. */
  readonly recordedOutcome: string;
  readonly recordedLine: number;
}

export interface LedgerFile {
  readonly id: string;
  readonly commit: string;
  readonly decided_by: string;
  readonly decided_on: string;
  readonly accepted: string;
  readonly source: string;
  readonly kinds: readonly string[];
  readonly files: readonly string[];
  readonly values: readonly string[];
  /** [fileIdx, line, lineKey (fingerprint#k), valueIdx, nth, roles ('a,b'), kindIdx, exception ('' = none), ref, recordedOutcome] */
  readonly rows: ReadonlyArray<readonly [number, number, string, number, number, string, number, string, string, string]>;
}

const ROW_TYPES = ['number', 'number', 'string', 'number', 'number', 'string', 'number', 'string', 'string', 'string'] as const;

/**
 * A ledger JSON checked against LedgerFile. JSON imports type as loose arrays, so the shape is proved
 * here rather than asserted: a malformed ledger throws (ContractViolation) when the module loads, and
 * no scan ever runs on decisions that point at the wrong file, value or kind.
 */
export function asLedger(json: unknown): LedgerFile {
  const l = json as Partial<Record<keyof LedgerFile, unknown>>;
  const strings = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === 'string');
  const fail = (why: string): never => { const e = new Error(`Decision ledger is malformed: ${why}`); e.name = 'ContractViolation'; throw e; };
  if (!l || typeof l.id !== 'string' || typeof l.commit !== 'string') fail('id and commit must be strings');
  if (!strings(l.kinds) || !strings(l.files) || !strings(l.values)) fail('kinds, files and values must be string lists');
  if (!Array.isArray(l.rows)) fail('rows must be a list');
  const [kinds, files, values] = [l.kinds as string[], l.files as string[], l.values as string[]];
  (l.rows as unknown[]).forEach((row, i) => {
    if (!Array.isArray(row) || row.length !== ROW_TYPES.length || row.some((x, j) => typeof x !== ROW_TYPES[j])) fail(`row ${i} is not a ${ROW_TYPES.length}-field row`);
    const r = row as number[];
    if (!files[r[0]] || !values[r[3]] || !kinds[r[6]]) fail(`row ${i} points outside files, values or kinds`);
  });
  return json as LedgerFile;
}

/** Ledgers the tool knows, by the ID a caller names as "the approved exception list". */
const l1 = asLedger(l1Ledger);
export const KNOWN_LEDGERS: Readonly<Record<string, LedgerFile>> = Object.freeze({ [l1.id]: l1 });

export { lineFingerprint, lineKeys };

const keyOf = (file: string, fingerprint: string, value: string, nth: number): string => `${file}\u0000${fingerprint}\u0000${value}\u0000${nth}`;

/** A ledger indexed for lookup during one scan. */
export class DecisionIndex {
  private readonly byKey = new Map<string, Decision>();
  readonly size: number;
  constructor(readonly ledger: LedgerFile) {
    for (const [fi, line, fp, vi, nth, roles, ki, ex, ref, recorded] of ledger.rows) {
      this.byKey.set(keyOf(ledger.files[fi], fp, ledger.values[vi], nth), {
        kind: ledger.kinds[ki] as DecisionKind,
        roles: roles ? roles.split(',') : [],
        exception: ex || null,
        ref,
        recordedOutcome: recorded,
        recordedLine: line,
      });
    }
    this.size = this.byKey.size;
  }

  /** The decision for this occurrence, or null when none was recorded for this line. `lineKey` comes from lineKeys(). */
  find(file: string, lineKey: string, value: string, nth: number): Decision | null {
    return this.byKey.get(keyOf(file, lineKey, value, nth)) ?? null;
  }
}
