/**
 * GP5.2 (CC-20261205-sch1): the Needs summary page. Grouping and order, the age text, the empty page, no pricing and no
 * script / event attributes (it is pasted into an email).
 */
import { ageText, groupNeeds, needsSummary, NOTHING_READ, NOTHING_WAITING } from '../govNeedsSummary';
import type { SectionNeed } from '../../factory/govSharathSection';

const A = 'aaaaaaaa-0000-4000-8000-00000000000a', B = 'bbbbbbbb-0000-4000-8000-00000000000b';
const need = (projectId: string, contract: string, key: string, blocking: 'fatal' | 'score', days: number | null, ask = key): SectionNeed => ({
  projectId, contract, key, ask, why: '', kind: 'fact', format: 'text', blocking, options: [], recordFields: [], example: null,
  waitingSince: days == null ? null : new Date(Date.UTC(2026, 11, 8) - days * 86400e3).toISOString(), waitingSinceCt: null, daysWaiting: days,
});

describe('groupNeeds', () => {
  it('groups by contract; blocking first then oldest inside; contracts with a blocking need first', () => {
    const groups = groupNeeds([
      need(A, 'Alpha', 'a-old-score', 'score', 9), need(B, 'Beta', 'b-new-fatal', 'fatal', 1),
      need(A, 'Alpha', 'a-new-fatal', 'fatal', 2), need(A, 'Alpha', 'a-older-fatal', 'fatal', 5), need(B, 'Beta', 'b-unknown', 'score', null),
    ]);
    expect(groups.map((g) => g.contract)).toEqual(['Alpha', 'Beta']);
    expect(groups[0].needs.map((n) => n.key)).toEqual(['a-older-fatal', 'a-new-fatal', 'a-old-score']);
    expect(groups[1].needs.map((n) => n.key)).toEqual(['b-new-fatal', 'b-unknown']);
  });
  it('a contract with only score needs sorts after one with a blocking need, even if older', () => {
    const groups = groupNeeds([need(A, 'Alpha', 'old', 'score', 30), need(B, 'Beta', 'f', 'fatal', 0)]);
    expect(groups.map((g) => g.contract)).toEqual(['Beta', 'Alpha']);
  });
});

describe('ageText', () => {
  it.each([[3, 'waiting 3 days'], [1, 'waiting 1 day'], [0, 'waiting since today'], [null, 'waiting (age unknown)']])('%p → %p', (d, t) => {
    expect(ageText(need(A, 'A', 'k', 'score', d as number | null))).toBe(t);
  });
});

describe('needsSummary', () => {
  const page = needsSummary([need(A, 'Alpha', 'k1', 'fatal', 3, 'Upload the signed W-9'), need(B, 'Beta', 'k2', 'score', 1, 'Confirm the staffing plan')], 'Dec 8, 9:00 AM CT');
  it('email-ready: one column, inline styles, no script, no event handlers, no <style>/<link>/class', () => {
    expect(page.html).not.toMatch(/<script|<style|<link|\sclass=|\son[a-z]+=/i);
    expect(page.html).toContain('BLOCKING');
    expect(page.html).toContain('waiting 3 days');
    expect(page.html.indexOf('Alpha')).toBeLessThan(page.html.indexOf('Beta'));
    expect(page).toMatchObject({ contracts: 2, needs: 2 });
  });
  it('the text twin carries the same needs, grouped', () => {
    expect(page.text).toContain('Alpha\n- [BLOCKING] Upload the signed W-9 (waiting 3 days)');
    expect(page.text).toContain('Beta\n- [open] Confirm the staffing plan (waiting 1 day)');
  });
  it('0 needs → "Nothing is waiting on anyone."', () => {
    const empty = needsSummary([], 'x');
    expect(empty.html).toContain(NOTHING_WAITING);
    expect(empty.text).toContain(NOTHING_WAITING);
    expect(empty).toMatchObject({ contracts: 0, needs: 0 });
  });
  it('no pricing: a money amount in an ask or why is hidden, and no "$" reaches the page', () => {
    const p = needsSummary([{ ...need(A, 'Alpha', 'k', 'fatal', 1, 'Confirm the $48,000 ceiling'), why: 'Budget is USD 250,000' }], 'x');
    expect(p.html).not.toContain('$');
    expect(p.text).not.toContain('$');
    expect(p.text).not.toMatch(/250,000/);
    expect(p.html).toContain('[pricing hidden]');
  });
  it('escapes HTML in asks', () => {
    const p = needsSummary([need(A, '<b>X</b>', 'k', 'score', 1, '<img src=x onerror=alert(1)>')], 'x');
    expect(p.html).not.toMatch(/<img/i);
    expect(p.html).toContain('&lt;img');
  });
  it('idempotent: the same needs give the same page', () => {
    const n = [need(A, 'Alpha', 'k1', 'fatal', 3)];
    expect(needsSummary(n, 'x')).toEqual(needsSummary(n, 'x'));
  });
});

describe('GP5b: contracts whose needs could not be read', () => {
  it('each gets a "Could not be read" line in the page and the text; an empty list does not claim nothing is waiting', () => {
    const out = needsSummary([], 'Dec 8, 9:00 AM CT', ['State Data Portal', '<b>Bad</b> $40,000 bid']);
    expect(out.text).toContain('Could not be read: State Data Portal');
    expect(out.html).toContain('<b>Could not be read:</b> State Data Portal');
    expect(out.text).not.toContain(NOTHING_WAITING);
    expect(out.text).toContain(NOTHING_READ);
    expect(out.html).not.toContain('<b>Bad</b>');
    expect(out.text).toContain('Could not be read: [pricing hidden]');
    expect(out).toMatchObject({ contracts: 0, needs: 0 });
  });
  it('alongside open needs: the line comes first and the needs still list', () => {
    const out = needsSummary([need(A, 'County LMS', 'w9', 'fatal', 3)], 'x', ['State Data Portal']);
    expect(out.text.indexOf('Could not be read: State Data Portal')).toBeLessThan(out.text.indexOf('County LMS'));
    expect(out.text).toContain('1 open need on 1 contract');
  });
  it('no unreadable contracts → no such line, and the empty page still says nothing is waiting', () => {
    const out = needsSummary([], 'x');
    expect(out.text).not.toContain('Could not be read');
    expect(out.text).toContain(NOTHING_WAITING);
  });
});
