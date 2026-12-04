import {
  normalizeEmails, displayNameFromEmail, registerManager, inviteMembers, getRoster,
} from '../orgService';
import { Organization, OrgMember, Enrollment } from '../../models';
import { createFreeAccount } from '../freeSignupService';
import { sendOrgInviteEmail } from '../emailService';
import { sequelize } from '../../config/database';

// Hermetic: no DB, no real email, no real Sequelize instance.
jest.mock('../../config/env', () => ({ env: { jwtSecret: 'test-secret', frontendUrl: 'http://localhost:3000' } }));
jest.mock('../../config/database', () => ({ sequelize: { query: jest.fn() } }));
jest.mock('../emailService', () => ({ sendOrgInviteEmail: jest.fn() }));
jest.mock('../freeSignupService', () => ({ createFreeAccount: jest.fn() }));
// W46: whether the inviting company is an Enterprise Client (then teammates get no training emails).
const mockIsClient = jest.fn().mockResolvedValue(false);
jest.mock('../portalSettingsService', () => ({ isEnterpriseClientOrg: (...a: unknown[]) => mockIsClient(...a) }));
jest.mock('../../models', () => ({
  Organization: { findOrCreate: jest.fn(), findByPk: jest.fn(), findOne: jest.fn() },
  OrgMember: { findOrCreate: jest.fn(), findAll: jest.fn(), findOne: jest.fn() },
  Enrollment: { findByPk: jest.fn() },
}));

describe('orgService', () => {
  // In-memory stand-ins so findOrCreate enforces the same (key) idempotency the
  // DB unique indexes give us in prod.
  let orgs: Map<string, any>;
  let members: Map<string, any>;

  beforeEach(() => {
    jest.clearAllMocks();
    orgs = new Map();
    members = new Map();

    // Mirrors the real service since C103: a session only for the call that created the account.
    const seen = new Set<string>();
    (createFreeAccount as jest.Mock).mockImplementation(async ({ full_name, email }: any) => {
      const key = String(email).toLowerCase();
      const created = !seen.has(key);
      seen.add(key);
      return {
        jwt: created ? 'jwt-' + key : null,
        created,
        enrollment: { id: 'enr-' + key, full_name, email: key, tier: 'guest' },
      };
    });

    (Organization.findOrCreate as jest.Mock).mockImplementation(async ({ where, defaults }: any) => {
      const key = where.owner_enrollment_id;
      if (orgs.has(key)) return [orgs.get(key), false];
      const row = { id: 'org-' + (orgs.size + 1), ...defaults };
      orgs.set(key, row);
      return [row, true];
    });
    (Organization.findByPk as jest.Mock).mockResolvedValue({ id: 'org-1', name: 'Acme' });

    (OrgMember.findOrCreate as jest.Mock).mockImplementation(async ({ where, defaults }: any) => {
      const key = where.org_id + '|' + where.email;
      if (members.has(key)) return [members.get(key), false];
      const row = { id: 'm-' + (members.size + 1), ...defaults, update: jest.fn() };
      members.set(key, row);
      return [row, true];
    });

    (Enrollment.findByPk as jest.Mock).mockImplementation(async (id: string) => ({
      id, full_name: 'Teammate', update: jest.fn(),
    }));
  });

  describe('normalizeEmails (pure)', () => {
    it('lowercases, trims, de-dupes, drops invalid', () => {
      expect(normalizeEmails(['A@x.com', ' a@x.com ', 'B@x.com', 'nope', '']))
        .toEqual(['a@x.com', 'b@x.com']);
    });
    it('returns [] for non-arrays', () => {
      expect(normalizeEmails(undefined)).toEqual([]);
      expect(normalizeEmails('a@x.com')).toEqual([]);
    });
  });

  describe('displayNameFromEmail (pure)', () => {
    it('title-cases the local-part', () => {
      expect(displayNameFromEmail('jane.doe@acme.com')).toBe('Jane Doe');
      expect(displayNameFromEmail('bob@acme.com')).toBe('Bob');
    });
  });

  describe('registerManager idempotency', () => {
    it('re-registering the same email yields ONE org + ONE manager member', async () => {
      const r1 = await registerManager({ name: 'Ali', company: 'Acme', email: 'Ali@Acme.com' });
      const r2 = await registerManager({ name: 'Ali', company: 'Acme', email: 'ali@acme.com' });

      expect(r1.organization.id).toBe(r2.organization.id);
      expect(orgs.size).toBe(1);          // one org for the owner enrollment
      expect(members.size).toBe(1);       // one manager roster row
      // The manager row is active with role manager.
      const managerRow = Array.from(members.values())[0];
      expect(managerRow.role).toBe('manager');
      expect(managerRow.invite_status).toBe('active');
      // C103: only the registration that created the account signs anyone in. The
      // repeat is flagged so the route emails a link instead of returning a session.
      expect(r1.jwt).toBe('jwt-ali@acme.com');
      expect(r1.existing_account).toBe(false);
      expect(r2.jwt).toBeNull();
      expect(r2.existing_account).toBe(true);
    });

    it('rejects missing name or email', async () => {
      await expect(registerManager({ name: '', email: 'a@x.com' })).rejects.toThrow();
      await expect(registerManager({ name: 'Ali', email: '' })).rejects.toThrow();
    });
  });

  describe('inviteMembers idempotency', () => {
    it('inviting the same email twice yields ONE member and ONE invite email', async () => {
      await inviteMembers('org-1', 'enr-mgr', { emails: ['bob@x.com'], team: 'Data' });
      // Second call includes a case-variant dup of the same address.
      const out = await inviteMembers('org-1', 'enr-mgr', { emails: ['bob@x.com', 'BOB@x.com'], team: 'Data' });

      expect(members.size).toBe(1);                       // one roster row for bob
      expect(out).toHaveLength(1);
      expect(out[0].role).toBe('member');
      expect(out[0].team).toBe('Data');
      // Invite email fires only on first creation — no re-send storm on re-invite.
      expect(sendOrgInviteEmail as jest.Mock).toHaveBeenCalledTimes(1);
    });

    it('W46: a teammate of an Enterprise Client is made quietly (no training emails); others are not', async () => {
      mockIsClient.mockResolvedValueOnce(true);
      await inviteMembers('org-client', 'enr-mgr', { emails: ['q@a.com'], team: null });
      expect(mockIsClient).toHaveBeenCalledWith('org-client');
      expect((createFreeAccount as jest.Mock).mock.calls.at(-1)[0]).toEqual(expect.objectContaining({ quiet: true }));
      mockIsClient.mockResolvedValueOnce(false);
      await inviteMembers('org-try', 'enr-mgr', { emails: ['r@a.com'], team: null });
      expect((createFreeAccount as jest.Mock).mock.calls.at(-1)[0].quiet).toBeUndefined();
    });

    it('EP5.1: an Enterprise Client colleague gets the AI project invite, by the inviter\'s name; others the training invite', async () => {
      (Enrollment.findByPk as jest.Mock).mockImplementation(async (id: string) => ({
        id, full_name: id === 'enr-mgr' ? 'Dana Reyes' : 'Teammate', update: jest.fn(),
      }));
      mockIsClient.mockResolvedValueOnce(true);
      await inviteMembers('org-client', 'enr-mgr', { emails: ['q@a.com'], team: null });
      expect((sendOrgInviteEmail as jest.Mock).mock.calls.at(-1)[0]).toEqual(expect.objectContaining({ enterprise: true, inviterName: 'Dana Reyes' }));
      mockIsClient.mockResolvedValueOnce(false);
      await inviteMembers('org-try', 'enr-mgr', { emails: ['r@a.com'], team: null });
      const trainingCall = (sendOrgInviteEmail as jest.Mock).mock.calls.at(-1)[0];
      expect(trainingCall.enterprise).toBeUndefined();
      expect(trainingCall.inviterName).toBeUndefined();
    });

    it('EP5.1: an unreadable inviter still sends the invite ("A colleague"), never fails it', async () => {
      (Enrollment.findByPk as jest.Mock).mockImplementation(async (id: string) => {
        if (id === 'enr-mgr') throw new TypeError('db down');
        return { id, full_name: 'Teammate', update: jest.fn() };
      });
      mockIsClient.mockResolvedValueOnce(true);
      await inviteMembers('org-client', 'enr-mgr', { emails: ['s@a.com'], team: null });
      expect((sendOrgInviteEmail as jest.Mock).mock.calls.at(-1)[0]).toEqual(expect.objectContaining({ enterprise: true, inviterName: null }));
    });

    it('de-dupes a batch and never sends real email inline', async () => {
      const out = await inviteMembers('org-1', 'enr-mgr', { emails: ['x@a.com', 'X@a.com', 'y@a.com'], team: null });
      expect(out).toHaveLength(2);                        // x@a.com + y@a.com
      expect(sendOrgInviteEmail as jest.Mock).toHaveBeenCalledTimes(2);
    });
  });

  describe('getRoster', () => {
    it('attaches each member\'s canonical total points alongside readiness and builder XP', async () => {
      (OrgMember.findAll as jest.Mock).mockResolvedValue([
        { enrollment_id: 'enr-1', email: 'jordan@acme.com', team: 'Finance', enrollment: { full_name: 'Jordan Park' } },
      ]);
      (sequelize.query as jest.Mock).mockImplementation(async (sql: string) => {
        // 0..1, because that is the only thing `computeReadiness` can produce:
        // it returns `Math.min(1, Math.max(0, weighted / totalWeight))`, and all 431
        // production rows sit between 0 and 0.583 with none above 1. The previous
        // fixture used 44, a value the writer cannot emit, and so asserted
        // pass-through of an impossible number instead of the percent conversion.
        if (sql.includes('student_level')) return [{ enrollment_id: 'enr-1', level_slug: 'developer', rank: 3, architect_readiness: 0.44 }];
        if (sql.includes("stream='builder'")) return [{ enrollment_id: 'enr-1', xp: 160 }];
        if (sql.includes("event_type='daily_streak'")) return [{ enrollment_id: 'enr-1', streak: 6 }];
        if (sql.includes('student_points_events')) return [{ enrollment_id: 'enr-1', total: 530 }];
        return [];
      });

      const roster = await getRoster('org-1');

      expect(roster).toEqual([{
        enrollment_id: 'enr-1',
        name: 'Jordan Park',
        team: 'Finance',
        level: 'developer',
        rank: 3,
        // The rung the student's own HUD shows for rank 3 — never the raw slug.
        band_rung: 'AI Builder III',
        readiness: 44,
        builder_xp_week: 160,
        streak: 6,
        total_points: 530,
      }]);
    });

    // The 2026-08-25 incident, pinned to its real number. A student measured at
    // 0.5828096086919616 read "1% readiness" off /portal/company, because this
    // rounded the fraction instead of scaling it: Math.round(0.58) === 1.
    it('scales the 0..1 readiness fraction to a percentage rather than rounding it', async () => {
      (OrgMember.findAll as jest.Mock).mockResolvedValue([
        { enrollment_id: 'enr-9', email: 'f@acme.com', team: 'Customer Support', enrollment: { full_name: 'Real Student' } },
      ]);
      (sequelize.query as jest.Mock).mockImplementation(async (sql: string) => {
        if (sql.includes('student_level')) return [{ enrollment_id: 'enr-9', level_slug: 'junior_builder', rank: 1, architect_readiness: 0.5828096086919616 }];
        return [];
      });

      const roster = await getRoster('org-1');

      expect(roster[0].readiness).toBe(58);   // not 1
    });

    // Managers read "Junior Builder · rank 1/8" off /portal/company until
    // 2026-09-16 — the internal competency slug, a vocabulary no student surface
    // uses. The roster now carries the same rung name the student sees.
    it('names each member by the canonical band rung, from points when unpromoted', async () => {
      (OrgMember.findAll as jest.Mock).mockResolvedValue([
        { enrollment_id: 'enr-a', email: 'a@acme.com', team: null, enrollment: { full_name: 'Unpromoted, 948 pts' } },
        { enrollment_id: 'enr-b', email: 'b@acme.com', team: null, enrollment: { full_name: 'Rank 1' } },
      ]);
      (sequelize.query as jest.Mock).mockImplementation(async (sql: string) => {
        if (sql.includes('student_level')) return [
          { enrollment_id: 'enr-a', level_slug: 'builder', rank: 0, architect_readiness: 0 },
          { enrollment_id: 'enr-b', level_slug: 'junior_builder', rank: 1, architect_readiness: 0.2 },
        ];
        if (sql.includes('student_points_events')) return [{ enrollment_id: 'enr-a', total: 948 }, { enrollment_id: 'enr-b', total: 40 }];
        return [];
      });

      const roster = await getRoster('org-1');

      expect(roster.map((r) => r.band_rung)).toEqual(['AI Enabled II', 'AI Builder I']);
    });

    it('defaults total_points to 0 for members with no enrollment yet', async () => {
      (OrgMember.findAll as jest.Mock).mockResolvedValue([
        { enrollment_id: null, email: 'pending@acme.com', team: null, enrollment: null },
      ]);

      const roster = await getRoster('org-1');

      expect(roster).toEqual([{
        enrollment_id: '',
        name: 'pending@acme.com',
        team: null,
        level: 'builder',
        rank: 0,
        band_rung: 'AI Aware I',
        readiness: 0,
        builder_xp_week: 0,
        streak: 0,
        total_points: 0,
      }]);
    });
  });
});
