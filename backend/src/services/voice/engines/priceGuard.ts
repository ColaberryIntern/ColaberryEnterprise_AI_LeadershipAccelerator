/**
 * Price guard: an agent never speaks a dollar amount it was not given.
 *
 * Why: measured on the real Engine A model (Dec 31), about 1 answer in 12 quoted an oil-change price that was
 * in no knowledge entry ($29.99, $34.99, $39.99), even with a prompt that says "quote ONLY a listed price".
 * A prompt asks; this checks. Used by the phone engine (conversationRelayEngine.ts) and the practice chat.
 *
 * How: the call keeps the set of dollar amounts it has a source for (PriceSources): the agent's own prompt, what
 * the caller said, every tool result, and what the agent already said (already guarded). Text streams as it comes
 * until the current sentence contains a "$" or a digit; from there that sentence is held until it ends, then checked
 * (createPriceGuard). A sentence with a dollar amount outside the set is replaced, once per answer, by PRICE_FALLBACK
 * (after a pause if its start was already spoken); later blocked sentences in the same answer are dropped. Pure.
 *
 * Handles: "$49", "$49.00" (same amount), "$1,250", "49 dollars", "49 bucks".
 * Does NOT handle: amounts spelled out in words ("forty-nine dollars"), or a sourced amount given the wrong meaning
 * (a "$20 off" coupon quoted as a $20 price). Those stay with the prompt rules and the rehearsal review.
 * Cost: only a sentence with a number waits for its end before it is spoken (a fraction of a second).
 */
export const PRICE_FALLBACK = "I don't have a confirmed price for that, so someone will follow up with an exact quote.";

const FIGURE = /\$\s?(\d[\d,]*(?:\.\d+)?)|\b(\d[\d,]*(?:\.\d+)?)\s?(?:dollars|bucks)\b/gi;
/** The end of a sentence: . ! or ? followed by whitespace, or a line break. */
const BOUNDARY = /[.!?]["')\]]?\s+|\n+/g;

/** Every dollar amount in the text, as cents ("$49" and "$49.00" are both "4900"). */
export function priceFigures(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(FIGURE)) {
    const n = Number((m[1] ?? m[2]).replace(/,/g, ''));
    if (Number.isFinite(n)) out.push(String(Math.round(n * 100)));
  }
  return out;
}

/** The dollar amounts this call has a source for. Grows during the call; never shrinks (history trimming does not matter). */
export class PriceSources {
  private readonly known = new Set<string>();
  constructor(...texts: string[]) { texts.forEach((t) => this.add(t)); }
  add(text: string): void { for (const f of priceFigures(text)) this.known.add(f); }
  /** The figures in this text that have no source. */
  unsupported(text: string): string[] { return priceFigures(text).filter((f) => !this.known.has(f)); }
}

export interface PriceGuard {
  /** Feed streamed text; returns the text that may be spoken now (whole sentences). */
  push(delta: string): string;
  /** The end of a round or answer: returns whatever is left, checked. */
  flush(): string;
  /** Sentences replaced or dropped so far in this answer. */
  blocked(): number;
}

/** One answer's guard. Create a new one per answer. */
export function createPriceGuard(sources: PriceSources): PriceGuard {
  let sent = ''; // the part of the current sentence already spoken (it had no number yet)
  let held = ''; // the part of the current sentence waiting for its end (it has a number)
  let blocked = 0;
  const settle = (sentence: string, alreadySaid: string): string => {
    const whole = alreadySaid + sentence;
    if (!sources.unsupported(whole).length) { sources.add(whole); return sentence; }
    blocked += 1;
    if (blocked > 1) return ''; // one fallback per answer is enough
    const tail = sentence.match(/\s*$/)?.[0] || ' ';
    // the start of the sentence may already be spoken ("An oil change is"): the caller hears a pause, then the safe line
    return (alreadySaid ? '... ' : '') + PRICE_FALLBACK + tail;
  };
  return {
    push(delta) {
      held += delta;
      let out = '';
      let m: RegExpExecArray | null;
      BOUNDARY.lastIndex = 0;
      let from = 0;
      while ((m = BOUNDARY.exec(held))) {
        const end = m.index + m[0].length;
        out += settle(held.slice(from, end), sent);
        sent = '';
        from = end;
      }
      held = held.slice(from);
      // the unfinished sentence: speak it now unless it holds a number, which has to wait for the sentence to end
      if (held && !/[$\d]/.test(sent + held)) { out += held; sent += held; held = ''; }
      return out;
    },
    flush() {
      const rest = held;
      const said = sent;
      held = ''; sent = '';
      return rest ? settle(rest, said) : '';
    },
    blocked: () => blocked,
  };
}

/** Guard a whole text at once (the practice chat, which does not stream). */
export function guardText(text: string, sources: PriceSources): { text: string; blocked: number } {
  const g = createPriceGuard(sources);
  const out = g.push(text) + g.flush();
  return { text: out.trim(), blocked: g.blocked() };
}
