import * as fs from 'fs';
import * as path from 'path';
import { wrapEmailHtml } from '../campaignEmailWrapper';

/**
 * Maya signs as the brand's own role, on the brand's own site (Ali, 2026-12-05: "make sure this
 * is in Colaberry training brand and I need to be able to control her role ... so I need her to
 * be dynamic across all brands").
 *
 * ─── THE TWO PROPERTIES THAT MATTER, IN ORDER ───────────────────────────────
 *
 * 1. A CALLER THAT PASSES NO IDENTITY GETS THE OLD BYTES. This function is on the send path
 *    for every campaign email in the product, and the scheduler calls it at send time with no
 *    brand in hand. "No behaviour change until asked" is asserted first, because if it fails
 *    the feature is a regression in every other email Colaberry sends.
 * 2. AN OPERATOR-TYPED TITLE IS ESCAPED. The title now comes from a stored field an admin
 *    edits, and this is where it becomes HTML. `stripRoleText` already removes markup at the
 *    write boundary, so this is the second layer; it is tested because the first layer living
 *    in another file is exactly how a consumer ends up assuming someone else remembered.
 */

const BASE = { senderName: 'Maya at Colaberry', senderEmail: 'maya@colaberry.com', unsubscribeUrl: 'https://u/x' };
const TRAINING_SITE = 'https://training.colaberry.com';

describe('a caller that passes no identity is unchanged', () => {
  it('still prints the from-address title and the enterprise site', () => {
    const html = wrapEmailHtml('<p>Hi Dana</p>', BASE);
    expect(html).toContain('Director of Admissions');
    expect(html).toContain('href="https://enterprise.colaberry.ai"');
    expect(html).toContain('>enterprise.colaberry.ai<');
  });

  it('is byte-identical to passing an identity of two nulls', () => {
    // `resolveExplorerSenderIdentity` returns exactly this when the brand cannot be resolved,
    // so an unresolvable brand must degrade to the signature that shipped for months rather
    // than to a blank title. Byte-identical, not merely "contains the same strings".
    const without = wrapEmailHtml('<p>Hi Dana</p>', BASE);
    const withNulls = wrapEmailHtml('<p>Hi Dana</p>', { ...BASE, identity: { title: null, siteUrl: null } });
    expect(withNulls).toBe(without);
  });

  it('keeps Ali his own title', () => {
    const html = wrapEmailHtml('<p>Hi</p>', { ...BASE, senderEmail: 'ali@colaberry.com' });
    expect(html).toContain('Managing Director / Forward Deployed AI Engineer');
  });
});

describe('the brand identity, when the caller knows it', () => {
  it('prints the brand role instead of the from-address title', () => {
    const html = wrapEmailHtml('<p>Hi Dana</p>', {
      ...BASE,
      identity: { title: 'Enrollment Specialist', siteUrl: TRAINING_SITE },
    });
    expect(html).toContain('Enrollment Specialist');
    expect(html).not.toContain('Director of Admissions');
  });

  it('links the brand site and labels it without the scheme', () => {
    const html = wrapEmailHtml('<p>Hi</p>', { ...BASE, identity: { siteUrl: TRAINING_SITE } });
    expect(html).toContain(`href="${TRAINING_SITE}"`);
    expect(html).toContain('>training.colaberry.com<');
    // The defect being fixed: a Colaberry Training learner was sent to the Enterprise site.
    expect(html).not.toContain('>enterprise.colaberry.ai<');
  });

  it('carries each of the three roles Ali named', () => {
    // His words, 2026-12-05. Any title the role panel stores reaches the signature; these are
    // named so the three he asked about are proven rather than assumed.
    for (const title of ['Business Development Manager', 'Recruiter', 'Enrollment Specialist']) {
      expect(wrapEmailHtml('<p>Hi</p>', { ...BASE, identity: { title } })).toContain(title);
    }
  });

  it('drops a trailing slash from the label but not from the link', () => {
    const html = wrapEmailHtml('<p>Hi</p>', { ...BASE, identity: { siteUrl: 'https://cpn.org/' } });
    expect(html).toContain('href="https://cpn.org/"');
    expect(html).toContain('>cpn.org<');
  });

  it('falls back to the enterprise site when the title is set but the site is not', () => {
    // The brands with no `default_public_url` would land here. A title without a site must not
    // produce an empty href.
    const html = wrapEmailHtml('<p>Hi</p>', { ...BASE, identity: { title: 'Recruiter', siteUrl: null } });
    expect(html).toContain('Recruiter');
    expect(html).toContain('href="https://enterprise.colaberry.ai"');
  });
});

describe('an operator-typed value cannot inject', () => {
  it('escapes a title carrying markup', () => {
    const html = wrapEmailHtml('<p>Hi</p>', {
      ...BASE,
      identity: { title: '<script>alert(1)</script>Recruiter' },
    });
    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;script&gt;');
  });

  it('escapes a quote, so a title cannot break out of an attribute or a tag', () => {
    const html = wrapEmailHtml('<p>Hi</p>', { ...BASE, identity: { title: 'He said "go" & left' } });
    expect(html).toContain('&quot;go&quot;');
    expect(html).toContain('&amp; left');
  });

  it('refuses a non-http scheme in the site and uses the safe default', () => {
    for (const bad of ['javascript:alert(1)', 'data:text/html,x', 'training.colaberry.com', '  ', 'https://a b']) {
      const html = wrapEmailHtml('<p>Hi</p>', { ...BASE, identity: { siteUrl: bad } });
      expect(html).toContain('href="https://enterprise.colaberry.ai"');
      expect(html).not.toContain('javascript:');
      expect(html).not.toContain('data:text/html');
    }
  });

  it('treats a whitespace-only title as no title, not as a blank line', () => {
    const html = wrapEmailHtml('<p>Hi</p>', { ...BASE, identity: { title: '   ' } });
    // Falls through to the from-address title rather than printing an empty styled div.
    expect(html).toContain('Director of Admissions');
  });
});

describe('the role still never reaches a prompt', () => {
  /**
   * `brandRoleNoPromptLeak.test.ts` asserts nothing on the Maya or agent surface imports
   * `brandRoleService`. It stays green and unedited, and its own header names the hole it
   * leaves open: a third module that re-exports the role is invisible to it.
   *
   * `explorerSenderIdentity` IS such a module. It reads the role deliberately, for the
   * signature, which is system-rendered chrome and not anything a model is told. So the same
   * protection is extended to this new hop by name, here, rather than left to the comment.
   */
  const SERVICES = path.join(__dirname, '..', '..');

  function tsFilesUnder(abs: string): string[] {
    if (!fs.existsSync(abs)) return [];
    const out: string[] = [];
    for (const entry of fs.readdirSync(abs, { withFileTypes: true })) {
      const full = path.join(abs, entry.name);
      if (entry.isDirectory()) {
        if (entry.name !== '__tests__' && entry.name !== 'node_modules') out.push(...tsFilesUnder(full));
      } else if (entry.name.endsWith('.ts') && !entry.name.endsWith('.d.ts')) out.push(full);
    }
    return out;
  }

  const IMPORTS_IDENTITY =
    /(?:from\s+['"][^'"]*explorerSenderIdentity['"]|(?:require|import)\s*\(\s*['"][^'"]*explorerSenderIdentity['"])/;

  it('proves the pattern catches every spelling before trusting it', () => {
    for (const line of [
      "import { resolveExplorerSenderIdentity } from './explorerSenderIdentity';",
      "import type { ExplorerSenderIdentity } from '../drafts/explorerSenderIdentity';",
      "const m = require('./explorerSenderIdentity');",
      "const m = await import('./explorerSenderIdentity');",
    ]) {
      expect(IMPORTS_IDENTITY.test(line)).toBe(true);
    }
    expect(IMPORTS_IDENTITY.test("from './explorerSenderIdentityDocs'")).toBe(false);
  });

  it('is imported by nothing that builds a prompt, a persona or a voice', () => {
    const prompts = tsFilesUnder(SERVICES).filter((p) =>
      /prompt|persona|voice|charter/i.test(path.relative(SERVICES, p))
    );
    expect(prompts.length).toBeGreaterThan(0);
    const offenders = prompts
      .filter((p) => IMPORTS_IDENTITY.test(fs.readFileSync(p, 'utf8')))
      .map((p) => path.relative(SERVICES, p).replace(/\\/g, '/'));
    expect(offenders).toEqual([]);
  });

  it('is imported only by the one place that wraps an email', () => {
    const importers = tsFilesUnder(SERVICES)
      .filter((p) => IMPORTS_IDENTITY.test(fs.readFileSync(p, 'utf8')))
      .map((p) => path.relative(SERVICES, p).replace(/\\/g, '/'));
    expect(importers).toEqual(['explorerGrowth/drafts/explorerApproval.ts']);
  });
});
