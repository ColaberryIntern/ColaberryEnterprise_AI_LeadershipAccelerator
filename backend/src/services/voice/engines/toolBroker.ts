/**
 * Tool broker for voice engines (VS2.3). Every model-requested tool call goes through here:
 *   - Only registered tools run; an unknown name returns an error result to the model, never throws.
 *   - Input is validated (Zod) before the tool runs; the model's JSON is untrusted output.
 *   - Idempotent per tool-call id: a repeated id (e.g. a turn re-issued after an interruption) returns
 *     the first result without running the tool again.
 *   - Every run has a hard timeout; a timeout or failure becomes a short apology result the model can
 *     speak, plus a stable error class for the log.
 *   - Read-only tools report committed=false; a tool that changes the world must say committed=true
 *     (none exist in Phase 2).
 *
 * The one Phase 2 tool, next_open_strategy_slots, wraps calendarService.getAvailableSlots (read-only
 * Google Calendar busy times; fails closed with a 503 when the calendar cannot be read).
 */
import { z } from 'zod';
import type { VoiceToolDef } from './claudeVoiceLlm';

/** control: a session action the ENGINE performs after the answer (VS3.2: hand the call to a person). */
export type ToolControl = 'transfer';
export interface ToolOutcome { content: string; isError: boolean; committed: boolean; errorClass?: string; control?: ToolControl }

export interface RegisteredTool {
  def: VoiceToolDef;
  schema: z.ZodType<unknown>;
  readOnly: boolean;
  /** Reads personal or account data: allowed only on a call whose caller was verified (VS3.6). */
  sensitive?: boolean;
  /** A plain string, or text plus a control the engine acts on (never a world-changing write). */
  run: (input: unknown) => Promise<string | { content: string; control?: ToolControl }>;
}

export interface SlotDay { date: string; slots: Array<{ start: string; end: string }> }
export type SlotSource = () => Promise<{ dates: SlotDay[]; timezone: string }>;

const TOOL_TIMEOUT_MS = 8_000;

/** Up to three well-spaced times from the first day that has any, spoken in Central Time. */
export function formatSlotsForSpeech(dates: SlotDay[], timezone: string): string {
  const day = dates.find((d) => d.slots.length > 0);
  if (!day) return 'No open strategy call times in the next two weeks. Offer to have a teammate follow up.';
  const n = day.slots.length;
  const picks = n <= 3 ? day.slots : [day.slots[0], day.slots[Math.floor(n / 2)], day.slots[n - 1]];
  const fmt = (iso: string) => new Date(iso).toLocaleString('en-US', { timeZone: timezone, weekday: 'long', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  return `Open strategy call times (Central Time): ${picks.map((s) => fmt(s.start)).join('; ')}. Offer these, and do not book.`;
}

export function nextOpenSlotsTool(source: SlotSource): RegisteredTool {
  return {
    def: {
      name: 'next_open_strategy_slots',
      description: 'Look up the next open times for a strategy call with the Colaberry team. Read-only; it does not book anything.',
      input_schema: { type: 'object', properties: {}, additionalProperties: false },
    },
    schema: z.object({}).strict(),
    readOnly: true,
    run: async () => {
      const r = await source();
      return formatSlotsForSpeech(r.dates, r.timezone);
    },
  };
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(Object.assign(new Error(`tool timed out after ${ms} ms`), { name: 'TimeoutError' })), ms);
    p.then((v) => { clearTimeout(t); resolve(v); }, (e) => { clearTimeout(t); reject(e); });
  });
}

/**
 * VS3.1: when set, every tool call (including a refused unknown tool) is recorded through the repo's
 * agent tool recorder (agents/tools/toolInvocationRecorder.ts) under the agent's registry key, with
 * the tools the agent holds so the recorder can flag a call outside its grants. Argument KEYS only.
 */
export interface ToolRecording { agentName: string; surface: string; held: readonly string[] }

type Recorder = typeof import('../../agents/tools/toolInvocationRecorder');

export class ToolBroker {
  private readonly tools = new Map<string, RegisteredTool>();
  private readonly done = new Map<string, Promise<ToolOutcome>>();
  private static readonly MAX_REMEMBERED = 100;

  constructor(tools: RegisteredTool[], private readonly timeoutMs: number = TOOL_TIMEOUT_MS, private readonly recording?: ToolRecording, private readonly callerVerified = false) {
    for (const t of tools) this.tools.set(t.def.name, t);
  }

  /** Record through the shared recorder; resolved per call so a partial mock elsewhere cannot break import. */
  private record(name: string, input: unknown, run: () => Promise<ToolOutcome>): Promise<ToolOutcome> {
    if (!this.recording) return run();
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const rec = require('../../agents/tools/toolInvocationRecorder') as Partial<Recorder>;
    if (typeof rec.withToolRecording !== 'function') return run();
    const args = input && typeof input === 'object' ? (input as Record<string, unknown>) : undefined;
    return rec.withToolRecording({ agentName: this.recording.agentName, toolName: name, surface: this.recording.surface, args }, run, this.recording.held);
  }

  /**
   * AB2: a per-call limit on tool runs (the agent version's safety_policy.maxToolCallsPerCall). Only NEW calls
   * count; a replay of a tool-call id returns its first result. Past the limit the tool is not run and the
   * model is told to offer a follow-up. Unset = no per-call limit beyond each engine's own guards.
   */
  limitCalls(max: number): this { this.maxCalls = Math.max(0, Math.floor(max)); return this; }
  private maxCalls: number | null = null;
  private calls = 0;

  defs(): VoiceToolDef[] { return [...this.tools.values()].map((t) => t.def); }

  isReadOnly(name: string): boolean { return this.tools.get(name)?.readOnly ?? true; }

  /** Run (or replay) one tool call. Never throws. */
  run(callId: string, name: string, input: unknown): Promise<ToolOutcome> {
    const prior = this.done.get(callId);
    if (prior) return prior;
    if (this.done.size >= ToolBroker.MAX_REMEMBERED) this.done.delete(this.done.keys().next().value as string);
    if (this.maxCalls !== null && this.calls >= this.maxCalls) {
      const limited = Promise.resolve<ToolOutcome>({ content: "I've already looked up as much as I can on this call. Offer to have a teammate follow up.", isError: true, committed: false, errorClass: 'ToolLimitReached' });
      this.done.set(callId, limited);
      return limited;
    }
    this.calls += 1;
    const p = this.record(name, input, () => this.execute(name, input));
    this.done.set(callId, p);
    return p;
  }

  private async execute(name: string, input: unknown): Promise<ToolOutcome> {
    const tool = this.tools.get(name);
    if (!tool) return { content: `Unknown tool ${name}.`, isError: true, committed: false, errorClass: 'UnknownTool' };
    if (tool.sensitive && !this.callerVerified) return { content: 'That needs the caller to be verified first. Offer to have a teammate follow up.', isError: true, committed: false, errorClass: 'CallerNotVerified' };
    const parsed = tool.schema.safeParse(input ?? {});
    if (!parsed.success) return { content: 'The tool input was invalid.', isError: true, committed: false, errorClass: 'ValidationError' };
    try {
      const out = await withTimeout(tool.run(parsed.data), this.timeoutMs);
      const r = typeof out === 'string' ? { content: out } : out;
      return { content: r.content, isError: false, committed: !tool.readOnly, ...(r.control ? { control: r.control } : {}) };
    } catch (e) {
      const errorClass = (e as { name?: string })?.name === 'TimeoutError' ? 'TimeoutError' : 'ToolFailed';
      return { content: 'That could not be looked up right now. Offer to have a teammate follow up.', isError: true, committed: false, errorClass };
    }
  }
}
