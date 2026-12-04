import { applyEdits, applyLocks, checkGraphic, differingFields, editedBlueprint, EditError, locksFor } from '../blueprintEdits';
import { renderDeck } from '../deckRender';
import { validateBlueprint } from '../validateBlueprint';
import { sampleBlueprint } from './sampleBlueprint';

/** WL9.6: reviewed edits are checked like a written plan, locked, and put back on a new plan where the slide matches. */
const SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10" fill="#123"/></svg>';
const render = (bp = sampleBlueprint()) => renderDeck({ blueprint: bp, title: 'Stop Doing It Nightly', episode: 'Week 8', dateLabel: 'Monday, December 7', siteUrl: 'https://site.test' });

describe('editing a plan', () => {
  it('changes one field and passes every rule', () => {
    const bp = editedBlueprint(sampleBlueprint(), [{ path: 'slides.3.headline', value: '  The note nobody reads.  ' }]);
    expect(bp.slides[3].headline).toBe('The note nobody reads.');
    expect(validateBlueprint(bp)).toEqual([]);
  });

  it('refuses a path that does not exist, a type change, and the fixed keys', () => {
    expect(() => applyEdits(sampleBlueprint(), [{ path: 'slides.3.nope', value: 'x' }])).toThrow(EditError);
    expect(() => applyEdits(sampleBlueprint(), [{ path: 'slides.99.title', value: 'x' }])).toThrow(EditError);
    expect(() => applyEdits(sampleBlueprint(), [{ path: 'slides.3.min', value: '5' }])).toThrow(/needs a number/);
    expect(() => applyEdits(sampleBlueprint(), [{ path: 'slides.3.kind', value: 'poll' }])).toThrow(/cannot be edited/);
    expect(() => applyEdits(sampleBlueprint(), [{ path: 'slides.3.follow', value: 'x' }])).toThrow(EditError);
    // A list's length is not a field: editing it would cut the list (verifier finding, 2026-12-03).
    expect(() => applyEdits(sampleBlueprint(), [{ path: 'slides.3.bullets.length', value: 1 }])).toThrow(/not a field/);
    expect(() => applyEdits(sampleBlueprint(), [{ path: 'slides.length', value: 8 }])).toThrow(/not a field/);
    expect(() => applyEdits(sampleBlueprint(), [{ path: 'slides.3.title.length', value: 1 }])).toThrow(/not a field/);
  });

  it('an edit that breaks a deck rule is refused with the rule', () => {
    try { editedBlueprint(sampleBlueprint(), [{ path: 'slides.3.min', value: 20 }]); throw new Error('accepted'); } catch (e) {
      expect(e).toBeInstanceOf(EditError);
      expect((e as EditError).problems.join('\n')).toMatch(/run time is \d+ minutes/);
    }
    expect(() => editedBlueprint(sampleBlueprint(), [{ path: 'slides.3.headline', value: 'Join us, $0 to attend' }])).toThrow(EditError);
  });

  it('the same edit twice gives the same plan (idempotent)', () => {
    const e = [{ path: 'promise', value: 'Leave with one job that runs while you sleep.' }];
    const once = editedBlueprint(sampleBlueprint(), e);
    expect(editedBlueprint(once, e)).toEqual(once);
  });
});

describe('the topic graphic', () => {
  it('accepts an SVG with a description and refuses scripts, other files and a missing description', () => {
    expect(checkGraphic({ svg: SVG, alt: 'A wall of sticky notes' })).toEqual({ svg: SVG, alt: 'A wall of sticky notes' });
    expect(checkGraphic(null)).toBeNull();
    expect(() => checkGraphic({ svg: '<svg><script>alert(1)</script></svg>', alt: 'x' })).toThrow(/scripts/);
    expect(() => checkGraphic({ svg: '<svg onload="x()"></svg>', alt: 'x' })).toThrow(/scripts/);
    expect(() => checkGraphic({ svg: '<html></html>', alt: 'x' })).toThrow(/SVG/);
    expect(() => checkGraphic({ svg: SVG, alt: '' })).toThrow(/Describe/);
  });

  it('replaces Ali\'s photo on slide 1, and a rebuild without it keeps the photo', () => {
    const bp = editedBlueprint(sampleBlueprint(), [{ path: 'graphic', value: { svg: SVG, alt: 'A wall of sticky notes' } }]);
    const html = render(bp).html;
    expect(html).toContain(`<img src="data:image/svg+xml;base64,${Buffer.from(SVG).toString('base64')}" alt="A wall of sticky notes">`);
    expect(html).not.toContain('/ali-muwwakkil.png');
    expect(render().html).toContain('/ali-muwwakkil.png');
  });

  it('the drawing\'s markup is not linted as copy; its description is', () => {
    const bp = { ...sampleBlueprint(), graphic: { svg: '<svg><text>Saves 40% — every night</text></svg>', alt: 'A wall of sticky notes' } };
    expect(validateBlueprint(bp)).toEqual([]);
    expect(validateBlueprint({ ...bp, graphic: { svg: SVG, alt: 'Join for $0' } }).join('\n')).toMatch(/graphic/);
  });
});

describe('locking hand edits made before WL9.6 (differingFields)', () => {
  it('finds exactly the changed text and numbers, never the fixed keys, and nothing when equal', () => {
    const before = sampleBlueprint(); const after = sampleBlueprint();
    after.slides[3].headline = 'The note nobody reads.'; after.slides[4].bullets[0] = 'Changed'; after.promise = 'A new promise for the class.';
    after.slides[5].poll!.key = 'other-key';
    expect(differingFields(before, after)).toEqual([
      { path: 'promise', value: 'A new promise for the class.' },
      { path: 'slides.3.headline', value: 'The note nobody reads.' },
      { path: 'slides.4.bullets.0', value: 'Changed' },
    ]);
    expect(differingFields(before, sampleBlueprint())).toEqual([]);
  });

  it('the found edits re-applied to the old plan give the new one', () => {
    const before = sampleBlueprint(); const after = sampleBlueprint();
    after.slides[3].headline = 'The note nobody reads.'; after.slides[7].min = after.slides[7].min + 1; after.slides[8].min = after.slides[8].min - 1;
    expect(editedBlueprint(before, differingFields(before, after))).toEqual(editedBlueprint(after, []));
  });
});

describe('locks on a new plan', () => {
  const old = sampleBlueprint();
  const edits = [{ path: 'slides.3.headline', value: 'The note nobody reads.' }, { path: 'graphic', value: { svg: SVG, alt: 'Sticky notes' } }];
  const locks = locksFor(old, edits);

  it('stores each value with its slide kind', () => {
    expect(locks['slides.3.headline']).toEqual({ value: 'The note nobody reads.', slideKind: old.slides[3].kind });
    expect(locks.graphic).toEqual({ value: { svg: SVG, alt: 'Sticky notes' } });
  });

  it('a new plan with the same slide gets the edit back', () => {
    const fresh = sampleBlueprint(); fresh.slides[3].headline = 'Something the writer wrote.';
    const r = applyLocks(fresh, locks);
    expect(r.blueprint.slides[3].headline).toBe('The note nobody reads.');
    expect(r.blueprint.graphic?.alt).toBe('Sticky notes');
    expect(r.notPlaced).toEqual([]);
  });

  it('a lock whose slide changed kind is reported, not forced', () => {
    // The lock was saved on a different kind of slide than slide 3 of this (valid) new plan.
    const moved = { ...locks, 'slides.3.headline': { ...locks['slides.3.headline'], slideKind: 'not-' + old.slides[3].kind } };
    const r = applyLocks(sampleBlueprint(), moved);
    expect(r.blueprint.slides[3].headline).toBe(old.slides[3].headline);
    expect(r.notPlaced).toEqual(['slides.3.headline']);
    expect(r.placed).toEqual(['graphic']);
  });

  it('putting the locks back twice changes nothing (a second rebuild is the same deck)', () => {
    const once = applyLocks(sampleBlueprint(), locks).blueprint;
    expect(applyLocks(once, locks).blueprint).toEqual(once);
    expect(render(once).html).toBe(render(applyLocks(once, locks).blueprint).html);
  });
});
