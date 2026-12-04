/**
 * Guards on the LIVE report registry.
 *
 * Why this file exists: there used to be two copies of this list. The one that
 * fired was lib/reportingRegistry.js; the other, an inline copy inside
 * runReportingAuditAndSend.js, was dead but looked authoritative, so editing it
 * to change who receives a report changed nothing. That copy was deleted on
 * 2026-12-03. These tests assert against the real exported list, so a future
 * edit to the wrong place fails here instead of in someone's inbox.
 */
const { REPORTS } = require('../reportingRegistry');

const everyRecipient = () =>
  REPORTS.flatMap((r) => [r.recipients?.to, ...(r.recipients?.cc || [])])
    .filter(Boolean)
    .flatMap((v) => String(v).split(',').map((x) => x.trim().toLowerCase()));

describe('reportingRegistry', () => {
  it('exports a non-empty list, so an empty file cannot pass the guards below', () => {
    expect(Array.isArray(REPORTS)).toBe(true);
    expect(REPORTS.length).toBeGreaterThan(3);
  });

  describe('ShipCES daily client report, retired 2026-12-03', () => {
    it('has no entry named for ShipCES', () => {
      const found = REPORTS.filter((r) => /shipces/i.test(r.name || ''));
      expect(found.map((r) => r.name)).toEqual([]);
    });

    it('never passes --only=ShipCES to the client report script', () => {
      const args = REPORTS.flatMap((r) => r.args || []).map(String);
      expect(args.filter((a) => /shipces/i.test(a))).toEqual([]);
    });

    it('no longer references the ShipCES Basecamp project 47126345', () => {
      const ids = REPORTS.map((r) => String(r.projectId));
      expect(ids).not.toContain('47126345');
    });
  });

  describe('Karun, who asked to stop receiving it', () => {
    it('is not a to or cc recipient on any report', () => {
      expect(everyRecipient()).not.toContain('karun@colaberry.com');
    });

    it('is not added back through a --cc-add argument', () => {
      const ccAdds = REPORTS.flatMap((r) => r.args || [])
        .map(String)
        .filter((a) => a.startsWith('--cc-add='));
      expect(ccAdds.join(' ')).not.toMatch(/karun/i);
    });
  });

  describe('the rest of the registry was not collateral damage', () => {
    it('still fires AI Pathway, which shares the --skip-clients flag', () => {
      const names = REPORTS.map((r) => r.name);
      expect(names).toContain('AI Pathway');
    });

    it('gives every report a send time, or the orchestrator silently drops it', () => {
      const timeless = REPORTS
        .filter((r) => r.sendHourUTC === undefined && !r.sendCT)
        .map((r) => r.name);
      expect(timeless).toEqual([]);
    });
  });
});
