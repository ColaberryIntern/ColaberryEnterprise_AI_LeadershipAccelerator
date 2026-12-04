/**
 * What this pins is that an UNLINKABLE recipient gets NO link.
 *
 * `recipient_ref` carries six shapes and only three of them have a 360 page. The failure
 * that matters is not a missing link, it is a confident one: a reviewer mid-decision on a
 * real send clicks "who is this" and lands on a 404, or worse on somebody else. So the
 * cases below are mostly about the refs that must return null.
 */
import { recipientPersonPath } from '../recipientRef';

describe('recipientPersonPath', () => {
  it('links a lead to the 360, defaulting to communications', () => {
    // Defaulting to the communications tab follows personLink's own rule: a name clicked
    // from a campaign context wants the messages, not the generic timeline.
    expect(recipientPersonPath('lead:25256')).toBe('/admin/people/lead%3A25256?tab=communications');
  });

  it('honours an explicit tab', () => {
    expect(recipientPersonPath('lead:25256', 'explorer')).toBe('/admin/people/lead%3A25256?tab=explorer');
  });

  it('links an enrollment ref', () => {
    const id = 'ee0f02b7-49f8-41ab-a30a-49e0229a7a83';
    expect(recipientPersonPath(`enrollment:${id}`)).toBe(
      `/admin/people/enrollment%3A${id}?tab=communications`,
    );
  });

  it('links an email ref, lowercased', () => {
    expect(recipientPersonPath('email:Someone@Example.com')).toBe(
      '/admin/people/someone%40example.com?tab=communications',
    );
  });

  it.each([
    ['org_member:7c0f', 'org_member has no 360 page'],
    ['visitor:abc123', 'visitor has no 360 page'],
    ['owner-ali', 'a literal that is not a ref at all - selfHealingBrief writes this'],
    ['lead:', 'a prefix with no id'],
    ['lead:not-a-number', 'a lead id that is not numeric'],
    ['', 'empty'],
    [':25256', 'no kind'],
  ])('returns null for %s (%s)', (ref) => {
    expect(recipientPersonPath(ref)).toBeNull();
  });

  it('returns null rather than throwing on a missing ref', () => {
    expect(recipientPersonPath(null)).toBeNull();
    expect(recipientPersonPath(undefined)).toBeNull();
  });
});
