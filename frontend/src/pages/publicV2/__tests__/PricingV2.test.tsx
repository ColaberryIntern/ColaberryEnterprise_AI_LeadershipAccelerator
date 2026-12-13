/**
 * PricingV2.test.tsx
 *
 * Prices are the claims most likely to go stale and most damaging when they do:
 * a retired $4,500 offer survived on a landing page for a month after withdrawal.
 * So the assertions are about provenance, not about specific numbers.
 */
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import PricingV2 from '../PricingV2';
import { PRICING_TIERS, SERVICE_SHAPES, COMPARE_ROWS, BUILD_LADDER } from '../../../config/v2Pricing';
import { publicClaim } from '../../../config/claimsRegistry';

const html = (): string =>
  renderToStaticMarkup(
    <MemoryRouter initialEntries={['/pricing']}>
      <PricingV2 />
    </MemoryRouter>,
  );
const textOf = (h: string): string => h.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();

describe('PricingV2 — every figure comes from the registry', () => {
  it('renders each tier price through its registry claim', () => {
    const text = textOf(html());
    PRICING_TIERS.forEach((t) => {
      const wording = publicClaim(t.priceClaim, '/pricing');
      if (wording) expect(text).toContain(wording);
    });
  });

  it('shows the figures that ARE approved for this route', () => {
    // These are approved for /pricing only, which is why this page exists.
    // RETIRED 2026-08-19: there is no month-to-month plan. The claim is kept in
    // the registry as NEEDS_VERIFICATION with no approved route, so the key
    // cannot be quietly reused for a different number -- and it must now
    // resolve to null everywhere rather than print a price we do not offer.
    expect(publicClaim('pricing.individual.monthly', '/pricing')).toBeNull();
    expect(publicClaim('pricing.team', '/pricing')).not.toBeNull();
    expect(publicClaim('pricing.department', '/pricing')).not.toBeNull();
  });

  it('renders no retired or repo-only price', () => {
    const text = textOf(html());
    expect(text).not.toContain('4,500');
    expect(text).not.toContain('1,788');
  });

  it('states that engagements are scoped rather than listed', () => {
    // Registry wording is "Scoped on a call"; match the claim, not my phrasing.
    expect(textOf(html())).toMatch(/[Ss]coped on a call/);
  });

  it('does not claim to issue the credential itself', () => {
    const text = textOf(html());
    expect(text).toContain('issued by the certifying body');
    expect(text).not.toContain('Certified Anthropic Forward Deployed AI Engineer');
  });
});

describe('PricingV2 — structure', () => {
  it('marks exactly one tier as recommended', () => {
    expect(PRICING_TIERS.filter((t) => t.featured)).toHaveLength(1);
  });

  it('has exactly one h1 and exposes no admin route', () => {
    const h = html();
    expect((h.match(/<h1/g) || []).length).toBe(1);
    expect(h).not.toMatch(/\/admin\b/);
  });

  it('sends every tier somewhere real', () => {
    const h = html();
    PRICING_TIERS.forEach((t) => expect(h).toContain(`href="${t.ctaRoute}"`));
  });
});

describe('PricingV2 — Build, Guide and Train', () => {
  it('renders all three services with their verb, promise and commercial shape', () => {
    const text = textOf(html());
    expect(SERVICE_SHAPES).toHaveLength(3);
    SERVICE_SHAPES.forEach((svc) => {
      expect(text).toContain(svc.verb);
      expect(text).toContain(svc.promise);
      expect(text).toContain(svc.terms);
    });
  });

  it('recommends exactly one service, and marks it by more than colour', () => {
    const featured = SERVICE_SHAPES.filter((s) => s.featured);
    expect(featured).toHaveLength(1);
    // The recommended card (the model's `.pr--hl`) carries its own border and a lit
    // top, so the recommendation survives greyscale. Colour alone would not.
    expect((html().match(/class="cbv2-pr5 cbv2-pr5--hl"/g) || []).length).toBe(1);
  });

  it('carries NO figure inside a service card: shapes are shapes, prices live in the ladder', () => {
    // The whole point of the shape cards is that they commit to a structure
    // without asserting a number the registry has not approved for this route.
    SERVICE_SHAPES.forEach((svc) => {
      const copy = [svc.verb, svc.promise, svc.blurb, svc.terms, ...svc.includes].join(' ');
      expect(copy).not.toMatch(/\$\s?\d/);
      expect(copy).not.toMatch(/\d[\d,]*\s*(?:dollars|USD)/i);
    });
  });

  // 2026-12-13 (Ali: "Pilot price only"): the one figure on a card is Build's Pilot, and it
  // comes from the claims registry, never typed into the card.
  it('shows only the Pilot price, read from the registry, and nothing for the other steps', () => {
    const withPrice = SERVICE_SHAPES.filter((s) => s.pilotPrice);
    expect(withPrice.map((s) => s.key)).toEqual(['build']);
    expect(withPrice[0].pilotPrice).toBe(publicClaim('pricing.enterprisePilot', '/pricing'));
    expect(BUILD_LADDER[0].price).toBe('From $499/mo');
    BUILD_LADDER.slice(1).forEach((s) => {
      expect(s.price).toBe('Priced from your business case');
      expect(s.price).not.toMatch(/\$/);
    });
    // The ladder section shows one figure, $499, and nothing else.
    const ladder = textOf(html().split('id="cbv2-ladder-title"')[1]?.split('aria-labelledby="cbv2-compare-title"')[0] || '');
    expect(ladder).toContain('Priced from your business case');
    expect(ladder.match(/\$[\d,]+/g)).toEqual(['$499']);
  });

  it('says Guide is a 6-month cohort, never a 12-month engagement', () => {
    const text = textOf(html());
    expect(text).toContain('A 6-month cohort');
    expect(text).not.toMatch(/12-month/);
  });

  it('keeps the comparison table in step with the cards', () => {
    // A row that forgets a column, or a fourth service added without a column,
    // is the failure this guards. The table is authored by hand beside the
    // cards, so nothing but a test keeps the two from drifting.
    // 10 since 2026-12-13: value measured, and whether value can fund the next step.
    expect(COMPARE_ROWS).toHaveLength(10);
    COMPARE_ROWS.forEach((row) => {
      expect(row.label.length).toBeGreaterThan(0);
      [row.build, row.guide, row.train].forEach((cell) => {
        expect(typeof cell).toBe('string');
        expect(cell.length).toBeGreaterThan(0);
      });
    });
  });

  it('renders every comparison row and one column header per service', () => {
    const text = textOf(html());
    COMPARE_ROWS.forEach((row) => expect(text).toContain(row.label));
    // The comparison table only: the funding picture carries its own screen-reader table.
    const h = html().split('id="cbv2-compare-title"')[1]?.split('aria-labelledby="cbv2-fund-title"')[0] || '';
    // scope="col" headers: the leading "Compare" cell plus one per service.
    expect((h.match(/scope="col"/g) || []).length).toBe(SERVICE_SHAPES.length + 1);
    expect((h.match(/scope="row"/g) || []).length).toBe(COMPARE_ROWS.length);
  });

  it('sends every service somewhere real', () => {
    const h = html();
    SERVICE_SHAPES.forEach((svc) => expect(h).toContain(`href="${svc.ctaRoute}"`));
  });

  it('still leads to the demo pilot, which is what every engagement starts with', () => {
    expect(textOf(html())).toMatch(/demo pilot/i);
  });

  // 2026-12-11 (website #3 and #4): a buyer asks what the monthly fee pays for, and a
  // Guide pilot is a plan for their team, not an app we build or run for them.
  it('says what the Build monthly fee is for, and what a Guide pilot is', () => {
    const text = textOf(html());
    expect(text).toMatch(/monthly fee keeps your application running/i);
    expect(text).toMatch(/AI interview that plans your team/i);
  });

  it('books the pilot on the pilot form, and never describes it as already running', () => {
    const h = html();
    SERVICE_SHAPES.filter((s) => /demo pilot/i.test(s.ctaLabel)).forEach((s) => expect(s.ctaRoute).toBe('/demo-pilot'));
    expect(textOf(h)).not.toMatch(/automated and running|automated with Claude Code and running/i);
  });
});
