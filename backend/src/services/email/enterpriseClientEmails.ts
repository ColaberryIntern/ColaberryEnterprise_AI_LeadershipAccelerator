/**
 * enterpriseClientEmails - the three emails an Enterprise Client's people receive (EP5.1).
 *
 * Ali, 2026-12-04: "This is Enterprise's entry - which is totally different than Training entry.
 * Their welcome emails should be based on this experience. Enterprise should be welcomed to their
 * platform." Before this, a company that booked a demo pilot got the TRAINING business-account copy
 * ("builder account, $0 to start", "skills, evidence and readiness", "your personal Builder learning
 * track", "Session schedule and materials"). The client came for their own AI project, so these three
 * welcome them to that: the AI project site at /ai-project (/portal/client forwards there).
 *
 *   welcome  - the person who booked, when their company account is made at /demo-pilot
 *   invite   - a colleague they add from "Invite your team"
 *   signIn   - the sign-in link anyone in an Enterprise Client company asks for at /portal/login
 *
 * Every line claims only what the client site shows today: where the pilot stands, the AI interview,
 * the Command Center and demo once built, the meeting with Ali, inviting the team. No price, no
 * durations, no training promises (the training is one card on their site, not the reason they came).
 *
 * Pure: no I/O, no env branching beyond the logo/base URL the kit already reads. The send functions in
 * emailService.ts choose these only for an Enterprise Client and keep the training emails for everyone else.
 */
import {
  TOKENS,
  card,
  cardEyebrow,
  emailShell,
  escapeHtml,
  firstName,
  footerRow,
  heroRow,
  logoRow,
  spacerRow,
  splitRow,
  statTile,
} from './acceleratorEmailKit';

const T = TOKENS;
const FOOTER: [string, string] = ['Colaberry Enterprise AI Division', 'AI Leadership &middot; Architecture &middot; Implementation &middot; Advisory'];

/** What the AI project site holds. One list, so the three emails never describe it differently. */
const SITE_HOLDS = [
  'Where your demo pilot stands, step by step',
  'Your Command Center and demo, once they are built',
  'Your meeting with Ali',
  'Your team: invite the colleagues who should follow it',
];

/** The pilot, in the order it happens (welcome only). */
const NEXT_STEPS = [
  ['Your AI interview', 'Tell us how the work is done today, so we build around it.'],
  ['Your Command Center and demo', 'We build both from your interview and put them on your AI project page.'],
  ['Your meeting with Ali', 'Walk through the demo together and decide what comes next.'],
] as const;

function para(text: string, color: string = T.ink, size = 15): string {
  return `<p style="margin:0 0 6px;font-family:${T.sans};font-size:${size}px;line-height:${size + 9}px;mso-line-height-rule:exactly;color:${color};">${text}</p>`;
}

function holdsCard(eyebrow: string): string {
  return card(`
              ${cardEyebrow(eyebrow)}
              ${SITE_HOLDS.map((s) => para(escapeHtml(s))).join('\n              ')}
            `);
}

function stepsCard(): string {
  const rows = NEXT_STEPS.map(([title, line], i) => `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
            <td width="36" valign="top" style="padding:12px 0;font-family:${T.sans};font-size:20px;line-height:24px;font-weight:900;color:${T.brand};">${i + 1}</td>
            <td valign="top" style="padding:12px 0;border-top:${i ? `1px solid ${T.borderInner}` : '0'};">
              <p style="margin:0;font-family:${T.sans};font-size:15px;line-height:22px;font-weight:700;color:${T.ink};">${escapeHtml(title)}</p>
              <p style="margin:2px 0 0;font-family:${T.sans};font-size:14px;line-height:20px;color:${T.inkSubtle};">${escapeHtml(line)}</p>
            </td></tr></table>`).join('\n          ');
  return `  <tr>
    <td>
      ${card(`${cardEyebrow('What happens next')}\n          ${rows}`)}
    </td>
  </tr>`;
}

/** The printed link (a shortened URL cannot be pasted) and the "signs in as you" notice. */
function fallbackRow(link: string, ignoreLine: string): string {
  const href = escapeHtml(link);
  return `  <tr>
    <td style="padding:16px 0 0;">
      <p style="margin:0 0 8px;font-family:${T.sans};font-size:13px;line-height:20px;mso-line-height-rule:exactly;color:${T.inkSubtle};">Button not working? Paste this link into your browser:<br><a href="${href}" target="_blank" style="color:${T.link};text-decoration:underline;word-break:break-all;font-family:${T.mono};">${href}</a></p>
      <p style="margin:0;font-family:${T.sans};font-size:13px;line-height:20px;mso-line-height-rule:exactly;color:${T.inkSubtle};">This link signs in as you, so please do not forward it. ${escapeHtml(ignoreLine)}</p>
    </td>
  </tr>`;
}

/**
 * The company as a label, never a possessive ("Acme Builders's" reads wrong for names ending in s):
 * "the Acme Builders AI project" / "the Acme Builders demo pilot". With no company (the account was
 * named after the person) it falls back to "your" so the email never calls a person's name a company.
 */
function the(orgName: string, hasRealCompanyName = true): string {
  const c = String(orgName || '').trim();
  return hasRealCompanyName && c ? `the ${c}` : 'your';
}

// ── Welcome ──────────────────────────────────────────────────────────────────

export interface EnterpriseWelcomeData { fullName: string; orgName: string; hasRealCompanyName: boolean }

export function enterpriseWelcomeSubject(d: EnterpriseWelcomeData): string {
  const c = String(d.orgName || '').trim();
  return d.hasRealCompanyName && c ? `${c}: welcome to your AI project` : 'Welcome to your AI project';
}

export function buildEnterpriseWelcomeHtml(d: EnterpriseWelcomeData, link: string): string {
  const name = firstName(d.fullName);
  const pilot = `${the(d.orgName, d.hasRealCompanyName)} demo pilot`;
  const rows = [
    logoRow(),
    heroRow({
      eyebrow: 'Your AI project',
      headline: `${name}, welcome to your AI project.`,
      subhead: `One place for ${pilot} with Colaberry: where it stands, what we are building, and your meeting with Ali.`,
      ctaHref: link,
      ctaLabel: 'Open your AI project',
    }),
    spacerRow,
    stepsCard(),
    spacerRow,
    splitRow(holdsCard('On your AI project page'), statTile('30', 'days this sign-in link works', 32), 66),
    fallbackRow(link, 'If you did not book a demo pilot with Colaberry, reply to this email and we will remove the account.'),
    footerRow(...FOOTER),
  ].join('\n');
  return emailShell(enterpriseWelcomeSubject(d), `One place for ${pilot} with Colaberry.`, rows);
}

// ── Invite ───────────────────────────────────────────────────────────────────

export interface EnterpriseInviteData { fullName: string; orgName: string; inviterName?: string | null }

export function enterpriseInviteSubject(d: EnterpriseInviteData): string {
  return `You're invited to ${the(d.orgName)} AI project`;
}

export function buildEnterpriseInviteHtml(d: EnterpriseInviteData, link: string): string {
  const inviter = String(d.inviterName || '').trim() || 'A colleague';
  const project = `${the(d.orgName)} AI project`;
  const rows = [
    logoRow(),
    heroRow({
      eyebrow: 'Your AI project',
      headline: `You're invited to ${project}.`,
      subhead: `${inviter} added you so you can follow ${the(d.orgName)} demo pilot with Colaberry.`,
      ctaHref: link,
      ctaLabel: 'Open the AI project',
    }),
    spacerRow,
    splitRow(holdsCard('What you will find'), statTile('30', 'days this invite link works', 32), 66),
    fallbackRow(link, 'Not expecting this? You can safely ignore this email.'),
    footerRow(...FOOTER),
  ].join('\n');
  return emailShell(enterpriseInviteSubject(d), `${inviter} invited you to ${project} with Colaberry.`, rows);
}

// ── Sign-in link ─────────────────────────────────────────────────────────────

export interface EnterpriseSignInData { fullName: string; orgName: string }

export function enterpriseSignInSubject(d: EnterpriseSignInData): string {
  return `Your sign-in link for ${the(d.orgName)} AI project`;
}

export function buildEnterpriseSignInHtml(d: EnterpriseSignInData, link: string): string {
  const name = firstName(d.fullName);
  const project = `${the(d.orgName)} AI project`;
  const rows = [
    logoRow(),
    heroRow({
      eyebrow: 'Your AI project',
      headline: `${name}, here is your sign-in link.`,
      subhead: `It opens ${project} with Colaberry.`,
      ctaHref: link,
      ctaLabel: 'Open your AI project',
    }),
    spacerRow,
    splitRow(statTile('24h', 'until the link expires', 32), holdsCard('On your AI project page'), 34),
    fallbackRow(link, 'Did not ask for it? You can safely ignore this email.'),
    footerRow(...FOOTER),
  ].join('\n');
  return emailShell(enterpriseSignInSubject(d), `Your sign-in link for ${project}.`, rows);
}
