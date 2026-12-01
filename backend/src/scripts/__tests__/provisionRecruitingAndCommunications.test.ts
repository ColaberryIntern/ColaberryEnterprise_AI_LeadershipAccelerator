/**
 * AF12.27's prerequisite script, tested for the three things that could go wrong quietly.
 *
 * 1. THE DERIVED ID. `agentDomainRegistry.ts` hard-codes Vivek's `org_members.id` as a literal
 *    because the registry is compile-time data and his row does not exist yet. The script derives
 *    the same id at run time. If those two ever disagree, `recruiting` points at an org member who
 *    does not exist, `resolveOwnerIdentityIds` returns nothing for him, and he silently is not the
 *    manager of his own domain. Nothing would fail. So the agreement is asserted here, and the
 *    derivation itself is checked against TWO ids already live in production.
 *
 * 2. THE ELEVATION GUARD. One UPDATE in this script raises two people from student to staff. The
 *    `WHERE role = 'student' AND mgmt_role IS NULL` clause is what makes it idempotent AND what
 *    stops it overwriting somebody whose access has changed since this was measured. A test that
 *    only checked the SET clause would pass with the guard deleted.
 *
 * 3. THE WRITE SET. The script claims to touch three tables. The SQL is read here and asserted to
 *    touch no other, and to contain no DELETE, TRUNCATE or DROP TABLE at all.
 */
import * as fs from 'fs';
import * as path from 'path';
import { AGENT_DOMAINS } from '../../services/agentDomain/agentDomainRegistry';
import { AGENT_DOMAIN_CHECK_KEYS } from '../../db/ensureAgentDomainProjectSchema';
import { MGMT_ROLE_DEFS, MGMT_ROLES, COMMUNITY_MODERATOR_ROLES, ALL_SECTIONS } from '../../services/access/mgmtRoles';

/* eslint-disable @typescript-eslint/no-var-requires, global-require */
const script = require('../provisionRecruitingAndCommunications.js');
const {
  DECLARED_WRITE_SET, COLABERRY_ORG_ID, CONSTRAINT, NEW_DOMAIN_KEYS, PEOPLE,
  SQL_ORG_MEMBER, SQL_ELEVATE, constraintStatements, orgMemberId, uuid5,
} = script;

const SOURCE = fs.readFileSync(
  path.join(__dirname, '..', 'provisionRecruitingAndCommunications.js'), 'utf8',
);

describe('the derivation, checked against production rather than itself', () => {
  /**
   * POSITIVE CONTROL, and the most important test in this file. A derivation that cannot reproduce
   * a row already in the database is wrong, and every id it produces would be wrong with it. Both
   * of these rows were read out of production on 2026-12-01.
   */
  it('reproduces two org_members ids that are already live', () => {
    expect(orgMemberId('dhee@colaberry.com')).toBe('bbf01827-c005-5cb2-8a96-903fe8ddadac');
    expect(orgMemberId('kalkidankin@gmail.com')).toBe('89c33f1f-bfa9-5f5f-8197-0c760a4faf5d');
  });

  it('is uuid5 under the namespace the existing prereq script uses, not the factory one', () => {
    // factoryIds.ts pins its own namespace under "never change it, it would re-id the whole
    // world". Identity rows are not factory records and are derived under the DNS namespace, which
    // is the divergence seedAgentDomainIdentityPrereqs.js already documents.
    expect(script.PREREQ_NAMESPACE).toBe('6ba7b810-9dad-11d1-80b4-00c04fd430c8');
    expect(uuid5('org_member:x:y')).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });

  /**
   * THE REGRESSION THIS FILE NOW EXISTS FOR, more than any other assertion in it.
   *
   * Vivek's `manager_identity_id` was briefly a DERIVED id, written on the strength of a listing
   * truncated at 33 of the org's 38 members. He has a real row, 318f46f8-…, and the derived id
   * existed nowhere. Nothing would have thrown: `resolveOwnerIdentityIds` matches on email and
   * returns the real id, `loadProvisionedDomainsForOwner` compares it against this column, and
   * real-vs-invented is simply no match — so he would not have been the manager of his own
   * domain, silently.
   *
   * So this asserts the registry carries the MEASURED id and, explicitly, NOT the derived one.
   */
  it('carries the recruiting manager MEASURED id, and not the derived one', () => {
    const recruiting = AGENT_DOMAINS.find((d) => d.domain_key === 'recruiting')!;
    expect(recruiting.manager_identity_id).toBe('318f46f8-d380-4563-9f66-a786d2117d20');
    expect(recruiting.manager_identity_id).not.toBe(orgMemberId('vivek@colaberry.com'));
    expect(recruiting.manager_email).toBe('vivek@colaberry.com');
  });

  it('writes no org_members row for anyone who already has one', () => {
    // Vivek is `org_member: false` and carries the id the run must find instead. An insert for him
    // would be a silent ON CONFLICT no-op that left the registry pointing at nothing.
    const byEmail = new Map(PEOPLE.map((p: { email: string }) => [p.email, p]));
    const vivek = byEmail.get('vivek@colaberry.com') as { org_member: boolean; expect_org_member_id: string };
    expect(vivek.org_member).toBe(false);
    expect(vivek.expect_org_member_id).toBe('318f46f8-d380-4563-9f66-a786d2117d20');
    // And the script refuses rather than writing when the live row is not that one.
    expect(SOURCE).toMatch(/do not write a row here/);
    expect(SOURCE).toMatch(/already_exists_asserted/);
    // The two interns genuinely have no row, so their ids ARE derived and the insert still runs.
    for (const email of ['harpreetbadwal6161@gmail.com', 'meganmbenoun17@gmail.com']) {
      expect((byEmail.get(email) as { org_member: boolean }).org_member).toBe(true);
    }
  });

  it('POSITIVE CONTROL: a different email derives a different id', () => {
    // Without this, a derivation that returned a constant would pass every assertion above.
    expect(orgMemberId('vivek@colaberry.com')).not.toBe(orgMemberId('jackie@colaberry.com'));
  });

  it('leaves the communications manager alone, because her row already exists', () => {
    // Jackie Chalk is already in the agent-domain org, so her id is MEASURED rather than derived
    // and must not be replaced with a derived one.
    const comms = AGENT_DOMAINS.find((d) => d.domain_key === 'communications')!;
    expect(comms.manager_identity_id).toBe('a6db5276-2993-4e0b-ace9-0052ba841c80');
    expect(comms.manager_identity_id).not.toBe(orgMemberId('jackie@colaberry.com'));
  });
});

describe('the constraint widening', () => {
  it('drops then adds, so a re-run converges instead of failing', () => {
    const [drop, add] = constraintStatements([...AGENT_DOMAIN_CHECK_KEYS]);
    expect(drop).toContain(`DROP CONSTRAINT IF EXISTS ${CONSTRAINT}`);
    expect(add).toContain(`ADD CONSTRAINT ${CONSTRAINT}`);
    expect(constraintStatements([...AGENT_DOMAIN_CHECK_KEYS])).toHaveLength(2);
  });

  it('carries every key the code declares, including the two new ones', () => {
    const [, add] = constraintStatements([...AGENT_DOMAIN_CHECK_KEYS]);
    for (const k of AGENT_DOMAIN_CHECK_KEYS) expect(add).toContain(`'${k}'`);
    for (const k of NEW_DOMAIN_KEYS) expect(AGENT_DOMAIN_CHECK_KEYS).toContain(k);
  });

  it('builds the list from its argument, never from a literal in the script', () => {
    // The script reads AGENT_DOMAIN_CHECK_KEYS out of the compiled module at run time. If this
    // function hard-coded the keys instead, a thirteenth domain would be silently rejected by a
    // constraint that still said twelve.
    const [, add] = constraintStatements(['only_one']);
    expect(add).toContain("domain_key IN ('only_one')");
    expect(add).not.toContain('recruiting');
  });

  it('refuses to run against an image that predates AF12.27', () => {
    // Widening the constraint from an older image would write the OLD ten keys back, undoing the
    // change while reporting success. The guard is in main(), so its presence is asserted here.
    expect(SOURCE).toMatch(/does not contain/);
    expect(SOURCE).toMatch(/predates AF12\.27/);
  });
});

describe('the people, and which of them is elevated', () => {
  it('covers exactly the three it names, each with an enrollment to link', () => {
    expect(PEOPLE.map((p: { email: string }) => p.email)).toEqual([
      'vivek@colaberry.com', 'harpreetbadwal6161@gmail.com', 'meganmbenoun17@gmail.com',
    ]);
    for (const p of PEOPLE) {
      expect(p.enrollment_id).toMatch(/^[0-9a-f-]{36}$/);
      // Two need a row written; the third already has one and is asserted instead.
      expect(typeof p.org_member).toBe('boolean');
    }
    expect(PEOPLE.filter((p: { org_member: boolean }) => p.org_member)).toHaveLength(2);
  });

  it('elevates the two builders and NOT the manager', () => {
    // Vivek is already staff with mgmt_role 'support'. A manager needs the org_members row and
    // nothing more, and re-roling him would take away a surface he uses today.
    const byEmail = new Map(PEOPLE.map((p: { email: string }) => [p.email, p]));
    expect((byEmail.get('vivek@colaberry.com') as { elevate_to: string | null }).elevate_to).toBeNull();
    expect((byEmail.get('harpreetbadwal6161@gmail.com') as { elevate_to: string }).elevate_to).toBe('recruiter');
    expect((byEmail.get('meganmbenoun17@gmail.com') as { elevate_to: string }).elevate_to).toBe('communications');
  });

  it('elevates only to roles that exist, are narrow, and carry no moderation power', () => {
    for (const p of PEOPLE) {
      if (!p.elevate_to) continue;
      expect(MGMT_ROLES).toContain(p.elevate_to);
      const def = MGMT_ROLE_DEFS[p.elevate_to as keyof typeof MGMT_ROLE_DEFS];
      // A strict subset of every section, which is AF2.3's fourth acceptance criterion.
      expect(def.sections.length).toBeLessThan(ALL_SECTIONS.length);
      for (const s of def.sections) expect(ALL_SECTIONS).toContain(s);
      // And not a community moderator: handing Megan `community_organizer` would have carried
      // delete-any-post-or-comment along with the page, invisibly.
      expect(COMMUNITY_MODERATOR_ROLES).not.toContain(p.elevate_to);
    }
  });

  it('names each builder exactly as the registry does, because that string IS the join', () => {
    // loadProvisionedDomainsForBuilder matches community_members.display_name against
    // agent_domain_projects.intended_builder. One character apart grants no domain and says
    // nothing about why, so the two sources are compared here rather than trusted.
    const byBuilder = new Map(
      AGENT_DOMAINS.filter((d) => d.intended_builder).map((d) => [d.intended_builder as string, d]),
    );
    for (const p of PEOPLE) {
      if (!p.elevate_to) continue;
      expect([...byBuilder.keys()]).toContain(p.display_name);
    }
    expect(byBuilder.get('Harpreet Kaur')!.domain_key).toBe('recruiting');
    expect(byBuilder.get('Megan Dimiyo-Mbenoun')!.domain_key).toBe('communications');
  });

  it('writes into the measured organisation of record', () => {
    expect(COLABERRY_ORG_ID).toBe('acdfa378-3613-4e6f-850f-1bbfb9d3e789');
    expect(SQL_ORG_MEMBER).toContain('public.org_members');
  });
});

describe('the writes, and what they refuse to do', () => {
  it('inserts an org member idempotently, on the real unique index', () => {
    expect(SQL_ORG_MEMBER).toMatch(/ON CONFLICT \(org_id, email\) DO NOTHING/);
    expect(SQL_ORG_MEMBER).toMatch(/'member'/);          // the lower of the two roles
    expect(SQL_ORG_MEMBER).not.toMatch(/'manager'/);     // never the higher one
  });

  /**
   * THE GUARD, asserted on its own. This is the clause that makes a second run a no-op and that
   * refuses a row somebody else has changed. Deleting it would leave a script that silently
   * overwrites a person's access every time it runs, and the SET clause would still look right.
   */
  it('elevates only a row that is still exactly what was measured', () => {
    expect(SQL_ELEVATE).toMatch(/SET role = 'staff', mgmt_role = \$2/);
    expect(SQL_ELEVATE).toMatch(/AND cm\.role = 'student'/);
    expect(SQL_ELEVATE).toMatch(/AND cm\.mgmt_role IS NULL/);
    expect(SQL_ELEVATE).toMatch(/WHERE cm\.id = \$1/);
    expect(SQL_ELEVATE).toMatch(/RETURNING/);            // so a 0 is observable, not assumed
  });

  it('touches only the three tables it declares', () => {
    expect([...DECLARED_WRITE_SET].sort())
      .toEqual(['agent_domain_projects', 'community_members', 'org_members']);
    // Scanned over the SQL this module exports, NOT over the whole file. The first version of this
    // test read the file and matched the word UPDATE inside a prose comment, which "found" a table
    // called `here`. A check that reads comments is a check that fails for the wrong reasons.
    const sql = [SQL_ORG_MEMBER, SQL_ELEVATE, ...constraintStatements([...AGENT_DOMAIN_CHECK_KEYS])].join('\n');
    const written = [...sql.matchAll(/(?:INSERT INTO|UPDATE|ALTER TABLE)\s+(?:public\.)?([a-z_]+)/g)]
      .map((m) => m[1]);
    expect(written.length).toBeGreaterThan(0);          // the regex really matched something
    expect(new Set(written)).toEqual(new Set(DECLARED_WRITE_SET));
  });

  it('executes no DELETE, TRUNCATE or DROP TABLE anywhere', () => {
    // DROP CONSTRAINT is expected and is not a DROP TABLE. DELETE appears only inside the printed
    // rollback strings, which a human runs, so the check is on what could be passed to the driver.
    expect(SOURCE).not.toMatch(/\bTRUNCATE\b/);
    expect(SOURCE).not.toMatch(/DROP\s+TABLE/i);
    const executed = [...SOURCE.matchAll(/client\.query\(\s*[`'"]([^`'"]*)/g)].map((m) => m[1]);
    for (const q of executed) expect(q).not.toMatch(/^\s*DELETE/i);
  });

  it('is dry-run by default and writes in one transaction', () => {
    expect(SOURCE).toMatch(/--apply/);
    expect(SOURCE).toMatch(/if \(!apply\)/);
    expect(SOURCE).toMatch(/client\.query\('BEGIN'\)/);
    expect(SOURCE).toMatch(/client\.query\('ROLLBACK'\)/);
    expect(SOURCE).toMatch(/client\.query\('COMMIT'\)/);
  });

  it('reads the result back rather than trusting the write', () => {
    expect(SOURCE).toMatch(/constraint still rejects/);
    expect(SOURCE).toMatch(/event: 'after'/);
  });

  it('refuses when a builder email does not resolve to exactly one display name', () => {
    // 0 or 2+ rows makes loadProvisionedDomainsForBuilder return nothing, with no error anywhere.
    expect(SOURCE).toMatch(/need exactly 1/);
    expect(SOURCE).toMatch(/cm\.count !== 1/);
  });

  it('grants nobody approver rights and writes no admin login', () => {
    // TOOL_GRANT_APPROVERS and admin_users both APPEAR in the script, in the docblock that
    // promises it touches neither. So the assertion is about the writes, not about the strings:
    // neither table nor the env var is in the declared write set, and the executed SQL never
    // names them. The first version of this test asserted the strings were absent and failed on
    // the script's own promise not to use them.
    const sql = [SQL_ORG_MEMBER, SQL_ELEVATE, ...constraintStatements([...AGENT_DOMAIN_CHECK_KEYS])].join('\n');
    expect(sql).not.toMatch(/admin_users/);
    expect(sql).not.toMatch(/TOOL_GRANT_APPROVERS/i);
    expect(DECLARED_WRITE_SET).not.toContain('admin_users');
    // And it never assigns the env var either, which would be a grant by another route.
    expect(SOURCE).not.toMatch(/TOOL_GRANT_APPROVERS\s*=/);
    expect(SOURCE).not.toMatch(/process\.env\.TOOL_GRANT_APPROVERS/);
  });
});
