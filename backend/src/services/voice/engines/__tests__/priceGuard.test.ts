import { createPriceGuard, guardText, PRICE_FALLBACK, priceFigures, PriceSources } from '../priceGuard';

const NOTES = 'Reference notes...\n- Prices: Listed prices: oil change from $49; brake pads from $149 per axle; check-engine diagnostic $99.\n- Oil Change Price: Save $20 on any oil change.';

describe('priceFigures: every dollar amount, as cents', () => {
  it('reads $, decimals, thousands, and "dollars"/"bucks"; $49 and $49.00 are the same amount', () => {
    expect(priceFigures('From $49, or $49.00, $1,250 total, 30 dollars, 15 bucks.')).toEqual(['4900', '4900', '125000', '3000', '1500']);
  });
  it('ignores numbers that are not money', () => {
    expect(priceFigures('Over 3,500 locations, every 5,000 miles, 10% off, a 90-day warranty, open 8 AM.')).toEqual([]);
  });
});

describe('guardText: a sentence with an unsourced price is replaced', () => {
  it('keeps a price the lookup returned, in any spelling of the same amount', () => {
    const s = new PriceSources(NOTES);
    expect(guardText('Their listed price for an oil change starts at $49.00. The final price is confirmed once the shop has had a look.', s))
      .toEqual({ text: 'Their listed price for an oil change starts at $49.00. The final price is confirmed once the shop has had a look.', blocked: 0 });
    expect(guardText('You can save $20 on an oil change.', s).blocked).toBe(0);
  });

  it('replaces the made-up price seen on the real model, and keeps the good sentences around it', () => {
    const r = guardText('Thanks for calling Lakeside Auto Care. Their listed price for an oil change starts at $39.99. We also do brakes.', new PriceSources(NOTES));
    expect(r).toEqual({ text: `Thanks for calling Lakeside Auto Care. ${PRICE_FALLBACK} We also do brakes.`, blocked: 1 });
  });

  it('a price with no source at all (nothing looked up) is replaced', () => {
    expect(guardText('An oil change is about 40 dollars.', new PriceSources('SYSTEM')).text).toBe(PRICE_FALLBACK);
  });

  it('says the fallback once per answer, however many sentences are blocked', () => {
    const r = guardText('Oil is $29.99. Brakes are $199. Thanks for calling.', new PriceSources(NOTES));
    expect(r).toEqual({ text: `${PRICE_FALLBACK} Thanks for calling.`, blocked: 2 });
  });

  it('a figure the caller said may be repeated back', () => {
    const s = new PriceSources(NOTES, 'Can you do it for $60?');
    expect(guardText("I can't promise $60, but the shop will confirm the price.", s).blocked).toBe(0);
  });

  it('text with no money passes unchanged, including a last sentence with no full stop', () => {
    expect(guardText('We are open until 6 PM. How can I help', new PriceSources()).text).toBe('We are open until 6 PM. How can I help');
  });
});

describe('createPriceGuard: streaming', () => {
  it('text with no number streams at once; a sentence with a number waits for its end', () => {
    const g = createPriceGuard(new PriceSources(NOTES));
    expect(g.push('Their listed price ')).toBe('Their listed price ');
    expect(g.push('starts at $4')).toBe('');
    expect(g.push('9. The final')).toBe('starts at $49. The final');
    expect(g.flush()).toBe('');
  });

  it('a made-up price split across tokens never reaches the caller; a pause, then the safe line', () => {
    const g = createPriceGuard(new PriceSources(NOTES));
    const out = ['An oil change ', 'is $3', '4.99', '. Anything ', 'else?'].map((d) => g.push(d)).join('') + g.flush();
    expect(out).toBe(`An oil change ... ${PRICE_FALLBACK} Anything else?`);
    expect(out).not.toMatch(/34/);
  });

  it('"$49.99" is one amount, not a sentence end after "$49"', () => {
    const g = createPriceGuard(new PriceSources(NOTES));
    expect(g.push('It is $49.99 today. ')).toBe(`${PRICE_FALLBACK} `); // a whole sentence at once: nothing of it was spoken early
  });

  it('what the agent already said counts as sourced for the rest of the call', () => {
    const s = new PriceSources(NOTES);
    guardText('Their oil change starts at $49.', s);
    expect(guardText('So that is $49, as I said.', s).blocked).toBe(0);
  });
});
