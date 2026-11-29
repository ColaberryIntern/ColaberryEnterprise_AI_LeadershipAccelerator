/**
 * Per-call meter (found by the first live calls, 2026-11-29: nothing wrote voice_turns or voice_usage,
 * so the latency alarm, the Studio call detail and the spend report all read empty tables).
 *
 * Pure and synchronous: an engine reports what happened, the meter shapes it into turn rows and usage
 * totals, and hands them to a sink (the runtime persists them; tests read them). It never throws and
 * never blocks the call.
 *
 * Turns share one index per call, in the order they happened. A caller turn is written when the caller
 * finishes speaking. An agent turn opens at its first output and is written only when the NEXT caller
 * turn starts or the call ends, because a barge-in usually arrives after the model finished but while
 * the caller is still hearing it.
 *
 * first_audio_latency_ms is from the end of the caller's speech to the agent's first output:
 *   - Engine A: the first text token handed to ConversationRelay. Relay's own speech synthesis adds
 *     time we cannot observe from here.
 *   - Engine B: the first audio chunk from the model.
 * A greeting has no caller turn before it, so its latency is null.
 *
 * Usage is a running total per (provider, unit), written once when the call ends. Quantities only:
 * no price is attached without a dated official rate card (COST_MODEL.md).
 */
export interface TurnRecord {
  turnIndex: number;
  speaker: 'caller' | 'agent';
  startedAt: Date;
  endedAt: Date | null;
  firstAudioLatencyMs: number | null;
  interrupted: boolean;
}
export interface UsageRecord { provider: string; unit: string; quantity: number }
export interface MeterSink { turn(rec: TurnRecord): void; usage(rows: UsageRecord[]): void }

export class CallMeter {
  private index = 0;
  private callerEndedAt: number | null = null;
  private agent: { startedAt: number; endedAt: number | null; latency: number | null; interrupted: boolean } | null = null;
  private readonly totals = new Map<string, UsageRecord>();
  private closed = false;

  constructor(private readonly now: () => number, private readonly sink: MeterSink, private readonly onSinkError: (errorClass: string) => void = () => undefined) {}

  /** The caller finished a turn (speech recognized, or a keypad press). Writes any finished agent turn first. */
  callerTurn(): void {
    if (this.closed) return;
    this.flushAgent();
    const t = this.now();
    this.callerEndedAt = t;
    this.emit({ turnIndex: this.index++, speaker: 'caller', startedAt: new Date(t), endedAt: new Date(t), firstAudioLatencyMs: null, interrupted: false });
  }

  /** The agent produced output. The first call per answer opens the agent turn; later calls do nothing. */
  agentOutput(): void {
    if (this.closed || this.agent) return;
    const t = this.now();
    this.agent = { startedAt: t, endedAt: null, latency: this.callerEndedAt === null ? null : Math.max(0, Math.round(t - this.callerEndedAt)), interrupted: false };
    this.callerEndedAt = null;
  }

  /** The model finished the answer (the caller may still be hearing it). */
  agentDone(): void {
    if (this.closed || !this.agent) return;
    this.agent.endedAt = this.now();
  }

  /** The caller talked over the agent while it was being heard. */
  interrupted(): void {
    if (this.closed || !this.agent) return;
    this.agent.interrupted = true;
    this.agent.endedAt ??= this.now();
  }

  /** Add to the call's usage total. Non-finite or non-positive quantities are ignored. */
  addUsage(provider: string, unit: string, quantity: number | undefined | null): void {
    if (this.closed || typeof quantity !== 'number' || !Number.isFinite(quantity) || quantity <= 0) return;
    const key = `${provider}\u0000${unit}`;
    const row = this.totals.get(key);
    if (row) row.quantity += quantity;
    else this.totals.set(key, { provider, unit, quantity });
  }

  /** The call ended: write the open agent turn and the usage totals, once. */
  close(): void {
    if (this.closed) return;
    this.flushAgent();
    this.closed = true;
    const rows = [...this.totals.values()];
    if (rows.length) this.safe(() => this.sink.usage(rows));
  }

  private flushAgent(): void {
    const a = this.agent;
    if (!a) return;
    this.agent = null;
    this.emit({ turnIndex: this.index++, speaker: 'agent', startedAt: new Date(a.startedAt), endedAt: new Date(a.endedAt ?? this.now()), firstAudioLatencyMs: a.latency, interrupted: a.interrupted });
  }

  private emit(rec: TurnRecord): void { this.safe(() => this.sink.turn(rec)); }

  /** A meter must never end a call: a throwing sink is reported, not propagated. */
  private safe(fn: () => void): void {
    try { fn(); } catch (e) { this.onSinkError((e as { name?: string })?.name || 'MeterSinkError'); }
  }
}

/** A sink that drops everything: tests, the load harness, and engines built without persistence. */
export const NO_METER: MeterSink = { turn: () => undefined, usage: () => undefined };
