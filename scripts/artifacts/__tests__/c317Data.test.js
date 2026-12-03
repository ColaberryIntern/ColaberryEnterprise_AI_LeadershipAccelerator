// C3.17: the Knimbus internship unit-economics model.
// Run: node --test scripts/artifacts/__tests__/
const test = require('node:test');
const assert = require('node:assert/strict');
const D = require('../tickets/c317Data');

test('happy path: 300 students, lean mentoring, hand-computed total', () => {
  // trainers 3 x 2,00,000 x 1.5 = 9,00,000; mentors 12 x 1,00,000 x 1.25 = 15,00,000;
  // liaison 2 x 1,20,000 x 2.5 = 6,00,000; coordinator 2 x 80,000 x 2.5 = 4,00,000;
  // curriculum 5,00,000; platform 3,00,000; certificate 1,20,000  => 43,20,000
  assert.equal(D.deliveryCost(300).total, 4320000);
});

test('the split decides the sign: 30% to us with hands-on mentoring loses money, 70% does not', () => {
  const lose = D.scenario({ students: 300, share: 0.3, discount: 0, overrides: D.STRESS_OVERRIDES });
  const win = D.scenario({ students: 300, share: 0.7, discount: 0, overrides: D.STRESS_OVERRIDES });
  assert.ok(lose.margin < 0);
  assert.ok(win.margin > 0);
});

test('break-even share recovers zero margin', () => {
  const s = D.breakEvenShare(500, 0.15, D.STRESS_OVERRIDES);
  const r = D.scenario({ students: 500, share: s, discount: 0.15, overrides: D.STRESS_OVERRIDES });
  assert.ok(Math.abs(r.margin) < 1);
});

test('boundary: ratios round headcount up, so one extra student adds a whole mentor', () => {
  const at = D.deliveryCost(300).rows.find((r) => r.key === 'mentors').heads;
  const over = D.deliveryCost(301).rows.find((r) => r.key === 'mentors').heads;
  assert.equal(at, 12);
  assert.equal(over, 13);
});

test('failure path: shares and discounts outside 0..1 are refused', () => {
  assert.throws(() => D.scenario({ students: 300, share: 0, discount: 0 }), /share/);
  assert.throws(() => D.scenario({ students: 300, share: 1.2, discount: 0 }), /share/);
  assert.throws(() => D.scenario({ students: 300, share: 0.5, discount: 1 }), /discount/);
});

test('every cost line says what kind of number it is', () => {
  assert.equal(D.assertEveryRateIsLabeled(), D.COST_LINES.length);
});

test('idempotent: the same scenario twice is identical', () => {
  const a = D.scenario({ students: 500, share: 0.5, discount: 0.25 });
  const b = D.scenario({ students: 500, share: 0.5, discount: 0.25 });
  assert.deepEqual(a, b);
});

test('Indian digit grouping', () => {
  assert.equal(D.inr(4320000), 'Rs 43,20,000');
  assert.equal(D.inr(60000), 'Rs 60,000');
  assert.equal(D.inr(-270000), '-Rs 2,70,000');
});
