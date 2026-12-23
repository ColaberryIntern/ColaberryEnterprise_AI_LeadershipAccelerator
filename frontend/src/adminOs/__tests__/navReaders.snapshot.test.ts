import fs from 'fs';
import path from 'path';
import { buildHq } from '../../components/campus/hq/hqModel';
import { careerPrepFloorNum } from '../../components/careerPrep/careerPrepFloorNum';
import { NAV_GROUPS, PINNED_LINKS } from '../../components/Layout/adminNav';
import type { NavSubCards } from '../../components/Layout/adminSubNav';
import { MGMT_NEXT_ALLOWLIST, MGMT_NEXT_PATTERNS, allowedMgmtNext } from '../../pages/portal/mgmtNext';

/**
 * AN1.4: the LEGACY readers of the admin nav stay frozen while the sidebar moves to the hub registry (M0 Q2 A).
 * hqModel.ts (the Campus HQ tower), careerPrepFloorNum.ts, StaffPop.tsx (desk -> floor label), StudioRail.tsx (the
 * pinned links) and mgmtNext.ts (the Management Portal bridge allowlist) keep reading adminNav.ts unchanged, and this
 * file pins what they produce to `__fixtures__/navReadersSnapshot.json`, recorded on 2026-12-22 while every one of
 * those files and adminNav.ts were byte-identical to the base commit f671453f9 (hqModel.ts differed by one comment).
 *
 * Regenerate only on purpose: `WRITE_NAV_READERS=1 CI=true npx react-scripts test navReaders`. A diff in the
 * fixture is a change to the Campus building, the Career Prep floor or the bridge, which this build must not make.
 */

const FIXTURE = path.join(__dirname, '..', '__fixtures__', 'navReadersSnapshot.json');
const CARDS = {
  gov: [{ key: 'g1', title: 'Sample contract', deliveryProjectId: '11111111-2222-4333-8444-555555555555', hasActiveIntern: true, closeDate: null, assignedInterns: [{ name: 'Intern A' }] }],
  agents: [{ domainKey: 'curriculum', title: 'Curriculum agent', built: false, agentId: null, intendedBuilder: 'Builder A', managerEmail: null }],
} as unknown as NavSubCards;
const VIEWS: ReadonlyArray<readonly [string, string[] | 'all', boolean]> = [
  ['staff with every section', 'all', true],
  ['staff: marketing + agents', ['dashboard', 'campaigns', 'brands', 'agents'], true],
  ['staff: support', ['students'], true],
  ['member (not staff)', [], false],
];

function campus() {
  return Object.fromEntries(VIEWS.map(([name, sections, staff]) => {
    const can = sections === 'all' ? () => true : (s: string) => sections.includes(s);
    const hq = buildHq(can, staff, staff ? 'staff' : 'member', undefined, undefined, undefined, CARDS);
    return [name, hq.floors.map((f) => ({ num: f.num, label: f.label, access: f.access,
      rooms: f.rooms.map((r) => `${r.open ? 'open' : 'shut'} ${r.section} ${r.path} ${r.label}`) }))];
  }));
}

function current() {
  return {
    campus: campus(),
    careerPrepFloorNum: careerPrepFloorNum(),
    staffPopOfficeGroup: Object.fromEntries(NAV_GROUPS.flatMap((g) => g.links.map((l) => [l.path, g.label]))),
    studioRailPinned: PINNED_LINKS.map((l) => `${l.path} ${l.label}`),
    mgmtNextAllowlist: [...MGMT_NEXT_ALLOWLIST],
    mgmtNextPatterns: MGMT_NEXT_PATTERNS.map(String),
  };
}

if (process.env.WRITE_NAV_READERS === '1') fs.writeFileSync(FIXTURE, JSON.stringify(current(), null, 1) + '\n');
const base = JSON.parse(fs.readFileSync(FIXTURE, 'utf8'));
const now = current();

describe('the legacy nav readers produce exactly what they did at the base commit', () => {
  it.each(Object.keys(base.campus))('Campus HQ floors and rooms: %s', (name) => {
    expect(now.campus[name]).toEqual(base.campus[name]);
  });

  it('the Career Prep floor number', () => {
    expect(now.careerPrepFloorNum).toBe(base.careerPrepFloorNum);
    expect(now.careerPrepFloorNum).not.toBeNull();
  });

  it('the desk-to-floor labels StaffPop reads', () => {
    expect(now.staffPopOfficeGroup).toEqual(base.staffPopOfficeGroup);
  });

  it('the pinned links the Live Studio rail reads', () => {
    expect(now.studioRailPinned).toEqual(base.studioRailPinned);
  });

  it('the Management Portal bridge allowlist and detail patterns', () => {
    expect(now.mgmtNextAllowlist).toEqual(base.mgmtNextAllowlist);
    expect(now.mgmtNextPatterns).toEqual(base.mgmtNextPatterns);
    // Still behaves as an allowlist, not only equal as data.
    expect(allowedMgmtNext('?next=' + encodeURIComponent(base.mgmtNextAllowlist[0]))).toBe(base.mgmtNextAllowlist[0]);
    expect(allowedMgmtNext('?next=' + encodeURIComponent('/admin/not-a-page'))).toBeNull();
  });
});
