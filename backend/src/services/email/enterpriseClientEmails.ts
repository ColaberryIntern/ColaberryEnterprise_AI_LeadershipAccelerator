/**
 * enterpriseClientEmails - the three emails an Enterprise Client's people receive (EP5.1), in the
 * COLABERRY ENTERPRISE brand.
 *
 * Ali, 2026-12-04: "This is Enterprise's entry - which is totally different than Training entry. Their
 * welcome emails should be based on this experience. Enterprise should be welcomed to their platform."
 * And, on the first draft: "You are using the colaberry training branding but this is enterprise
 * branding for this website." So these do NOT use acceleratorEmailKit (the training portal's cherry
 * hero). They follow enterprise.colaberry.ai, measured on the live site 2026-12-04:
 *   - the Enterprise lockup (blue cherry-pair mark, "Colaberry", outlined ENTERPRISE tag), a PNG cut
 *     from the live header: frontend/public/colaberry-enterprise-lockup.png (Gmail drops inline SVG);
 *   - white ground, ink #1A1A1A, body #2B2B2B, berry blue #2E6A86 as the one accent;
 *   - Space Grotesk display headline, tight tracking, the last phrase in the accent ("into AI.");
 *   - Roboto Mono caps eyebrows, numbered "01 · BUILD"; hairline #E4E4E3 rules; 8px-radius blue button.
 * Space Grotesk is requested from Google Fonts (Apple Mail and iOS honour it; Gmail and Outlook fall
 * back to bold Arial). The site's own copy is fingerprinted at build time, so it has no stable URL.
 *
 *   welcome  - the person who booked, when their company account is made at /demo-pilot
 *   invite   - a colleague they add from "Invite your team"
 *   signIn   - the sign-in link anyone in an Enterprise Client company asks for at /portal/login
 *
 * Every line claims only what the client site shows today. Pure: no I/O. The send functions in
 * emailService.ts choose these only for an Enterprise Client and keep the training emails for everyone else.
 */
import { escapeHtml, firstName, portalBase } from './acceleratorEmailKit';

/** Enterprise tokens, as rendered on enterprise.colaberry.ai (computed styles, 2026-12-04). */
export const ENTERPRISE = {
  accent: '#2E6A86',
  ink: '#1A1A1A',
  body: '#2B2B2B',
  muted: '#6B6B6B',
  line: '#E4E4E3',
  page: '#F8F8F7',
  display: "'Space Grotesk','Space Grotesk V2',Arial,Helvetica,sans-serif",
  sans: "Roboto,'Helvetica Neue',Helvetica,Arial,sans-serif",
  mono: "'Roboto Mono',Menlo,Consolas,'Courier New',monospace",
} as const;
const E = ENTERPRISE;

/** What the AI project site holds. One list, so the three emails never describe it differently. */
const SITE_HOLDS = [
  'Where your demo pilot stands, step by step',
  'Your demo, once it is built',
  'Your meeting with Ali',
  'Your team: invite the colleagues who should follow it',
];

/** The pilot, in the order it happens (welcome only). */
const NEXT_STEPS = [
  ['Interview', 'Your AI interview', 'Tell us how the work is done today, so we build around it.'],
  ['Build', 'Your demo', 'We build it from your interview: a presentation of how your finished product will look and work. You see it by signing in to your AI project page.'],
  ['Meet', 'Your meeting with Ali', 'Walk through the demo together and decide what comes next.'],
] as const;

const rule = `<tr><td style="border-top:1px solid ${E.line};font-size:0;line-height:0;">&nbsp;</td></tr>`;

function lockupRow(): string {
  const base = portalBase();
  return `<tr><td style="padding:24px 32px 20px;">
      <a href="${base}" target="_blank" style="text-decoration:none;"><img src="${base}/colaberry-enterprise-lockup.png" width="224" height="32" alt="Colaberry Enterprise" style="display:block;width:224px;height:auto;border:0;font-family:${E.sans};font-size:18px;font-weight:700;color:${E.ink};"></a>
    </td></tr>`;
}

function eyebrow(text: string, color: string = E.muted): string {
  return `<p style="margin:0 0 10px;font-family:${E.mono};font-size:12px;line-height:16px;letter-spacing:2px;text-transform:uppercase;color:${color};">${escapeHtml(text)}</p>`;
}

interface Hero { eyebrow: string; lead: string; accent: string; lede: string; href: string; cta: string }

/** The site hero: dot + mono eyebrow, big Space Grotesk headline ending in the accent, one lede, one blue button. */
function heroRows(h: Hero): string {
  const cta = escapeHtml(h.cta);
  return `<tr><td class="ce-pad" style="padding:28px 32px 32px;">
      <p style="margin:0 0 14px;font-family:${E.mono};font-size:12px;line-height:16px;letter-spacing:2px;text-transform:uppercase;color:${E.muted};"><span style="color:${E.accent};">&#9679;</span>&nbsp; ${escapeHtml(h.eyebrow)}</p>
      <h1 class="ce-h1" style="margin:0 0 16px;font-family:${E.display};font-size:40px;line-height:44px;font-weight:700;letter-spacing:-1.2px;color:${E.ink};">${escapeHtml(h.lead)} <span style="color:${E.accent};">${escapeHtml(h.accent)}</span></h1>
      <p style="margin:0 0 26px;font-family:${E.sans};font-size:17px;line-height:27px;color:${E.body};">${escapeHtml(h.lede)}</p>
      <table role="presentation" cellpadding="0" cellspacing="0" border="0" style="border-collapse:separate;"><tr><td bgcolor="${E.accent}" style="border-radius:8px;background-color:${E.accent};">
        <!--[if mso]><v:roundrect xmlns:v="urn:schemas-microsoft-com:vml" xmlns:w="urn:schemas-microsoft-com:office:word" href="${h.href}" style="height:50px;v-text-anchor:middle;width:260px;" arcsize="16%" stroke="f" fillcolor="${E.accent}"><w:anchorlock/><center style="color:#ffffff;font-family:Arial,sans-serif;font-size:15px;font-weight:bold;">${cta} &rarr;</center></v:roundrect><![endif]-->
        <!--[if !mso]><!--><a href="${h.href}" target="_blank" style="display:inline-block;padding:15px 26px;font-family:${E.display};font-size:15px;line-height:20px;font-weight:700;color:#ffffff;text-decoration:none;border-radius:8px;">${cta} &rarr;</a><!--<![endif]-->
      </td></tr></table>
    </td></tr>`;
}

/** "01 · INTERVIEW" sections, the site's numbered service rows, between hairlines. */
function stepsRows(steps: ReadonlyArray<readonly [string, string, string]> = NEXT_STEPS): string {
  return steps.map(([k, title, line], i) => `${rule}
    <tr><td class="ce-pad" style="padding:20px 32px;">
      ${eyebrow(`0${i + 1} · ${k}`, E.accent)}
      <p style="margin:0 0 4px;font-family:${E.display};font-size:22px;line-height:28px;font-weight:700;letter-spacing:-0.4px;color:${E.ink};">${escapeHtml(title)}</p>
      <p style="margin:0;font-family:${E.sans};font-size:15px;line-height:23px;color:${E.body};">${escapeHtml(line)}</p>
    </td></tr>`).join('\n');
}

function holdsRow(label: string): string {
  const items = SITE_HOLDS.map((s) => `<tr><td width="18" valign="top" style="padding:3px 0;font-family:${E.sans};font-size:15px;line-height:23px;color:${E.accent};">&#8594;</td><td style="padding:3px 0;font-family:${E.sans};font-size:15px;line-height:23px;color:${E.body};">${escapeHtml(s)}</td></tr>`).join('');
  return `${rule}
    <tr><td class="ce-pad" style="padding:20px 32px 24px;">
      ${eyebrow(label)}
      <table role="presentation" cellpadding="0" cellspacing="0" border="0">${items}</table>
    </td></tr>`;
}

/** How long the link works, the printed link (a shortened URL cannot be pasted), and the "signs in as you" notice. */
function linkNoteRow(link: string, lasts: string, ignoreLine: string): string {
  const href = escapeHtml(link);
  return `${rule}
    <tr><td class="ce-pad" style="padding:20px 32px 26px;">
      <p style="margin:0 0 8px;font-family:${E.sans};font-size:13px;line-height:20px;color:${E.muted};">${escapeHtml(lasts)} It signs in as you, so please do not forward it. ${escapeHtml(ignoreLine)}</p>
      <p style="margin:0;font-family:${E.sans};font-size:13px;line-height:20px;color:${E.muted};">Button not working? Paste this link into your browser:<br><a href="${href}" target="_blank" style="color:${E.accent};text-decoration:underline;word-break:break-all;font-family:${E.mono};font-size:12px;">${href}</a></p>
    </td></tr>`;
}

function footerRow(): string {
  const base = portalBase();
  return `<tr><td style="padding:18px 8px 0;font-family:${E.sans};font-size:12px;line-height:18px;color:${E.muted};">
      <strong style="color:${E.ink};">Colaberry Enterprise AI</strong> &middot; We build, guide and train your company into AI.<br>
      <a href="${base}" target="_blank" style="color:${E.accent};text-decoration:none;">${escapeHtml(base.replace(/^https?:\/\//, ''))}</a>
    </td></tr>`;
}

function shell(title: string, preheader: string, rows: string): string {
  return `<!DOCTYPE html>
<html lang="en" xmlns="http://www.w3.org/1999/xhtml" xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office">
<head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta http-equiv="X-UA-Compatible" content="IE=edge">
<meta name="x-apple-disable-message-reformatting"><meta name="color-scheme" content="light"><meta name="supported-color-schemes" content="light">
<title>${escapeHtml(title)}</title>
<link href="https://fonts.googleapis.com/css2?family=Space+Grotesk:wght@700&family=Roboto:wght@400;700&family=Roboto+Mono&display=swap" rel="stylesheet">
<!--[if mso]><noscript><xml><o:OfficeDocumentSettings><o:AllowPNG/><o:PixelsPerInch>96</o:PixelsPerInch></o:OfficeDocumentSettings></xml></noscript><![endif]-->
<style>
html,body{margin:0!important;padding:0!important;width:100%!important}
table,td{mso-table-lspace:0pt!important;mso-table-rspace:0pt!important}
img{-ms-interpolation-mode:bicubic;border:0;outline:none;text-decoration:none}
a[x-apple-data-detectors]{color:inherit!important;text-decoration:none!important}
@media screen and (max-width:600px){.ce-outer{padding:12px 8px 28px!important}.ce-pad{padding-left:20px!important;padding-right:20px!important}.ce-h1{font-size:32px!important;line-height:36px!important}}
</style>
</head>
<body style="margin:0;padding:0;background-color:${E.page};">
<div style="display:none;max-height:0;overflow:hidden;mso-hide:all;">${escapeHtml(preheader)}${'&#847;&zwnj;&nbsp;'.repeat(20)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${E.page}" style="background-color:${E.page};"><tr><td class="ce-outer" align="center" style="padding:28px 16px 40px;">
<!--[if mso]><table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0"><tr><td><![endif]-->
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:600px;">
  <tr><td>
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#FFFFFF" style="background-color:#FFFFFF;border:1px solid ${E.line};border-radius:8px;border-collapse:separate;">
${rows}
    </table>
  </td></tr>
${footerRow()}
</table>
<!--[if mso]></td></tr></table><![endif]-->
</td></tr></table>
</body>
</html>`;
}

/**
 * The company as a label, never a possessive ("Acme Builders's" reads wrong for names ending in s):
 * "the Acme Builders AI project". With no company (the account was named after the person) it falls
 * back to "your", so the email never calls a person's name a company.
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
  const pilot = `${the(d.orgName, d.hasRealCompanyName)} demo pilot`;
  const rows = [
    lockupRow(),
    rule,
    heroRows({
      eyebrow: 'Your AI project · Colaberry Enterprise AI',
      lead: `${firstName(d.fullName)}, welcome to your`,
      accent: 'AI project.',
      lede: `One place for ${pilot} with Colaberry: where it stands, what we are building, and your meeting with Ali.`,
      href: link,
      cta: 'Open your AI project',
    }),
    stepsRows(),
    holdsRow('On your AI project page'),
    linkNoteRow(link, 'This link works for 30 days.', 'If you did not book a demo pilot with Colaberry, reply to this email and we will remove the account.'),
  ].join('\n');
  return shell(enterpriseWelcomeSubject(d), `One place for ${pilot} with Colaberry.`, rows);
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
    lockupRow(),
    rule,
    heroRows({
      eyebrow: 'Your AI project · Colaberry Enterprise AI',
      lead: `You're invited to ${the(d.orgName)}`,
      accent: 'AI project.',
      lede: `${inviter} added you so you can follow ${the(d.orgName)} demo pilot with Colaberry.`,
      href: link,
      cta: 'Open the AI project',
    }),
    holdsRow('What you will find'),
    linkNoteRow(link, 'This invite link works for 30 days.', 'Not expecting this? You can safely ignore this email.'),
  ].join('\n');
  return shell(enterpriseInviteSubject(d), `${inviter} invited you to ${project} with Colaberry.`, rows);
}

// ── Sign-in link ─────────────────────────────────────────────────────────────

/** `lifetimeMs`: how long the link works, when it is not the usual 24 hours (SC8.3: 15 minutes). */
export interface EnterpriseSignInData { fullName: string; orgName: string; lifetimeMs?: number }

/** "This link works for 15 minutes." / "... for 24 hours." Whole minutes under an hour, whole hours otherwise. */
export function linkLifetimeNote(lifetimeMs?: number): string {
  const ms = typeof lifetimeMs === 'number' && lifetimeMs > 0 ? lifetimeMs : 24 * 60 * 60 * 1000;
  const minutes = Math.round(ms / 60000);
  if (minutes < 60) return `This link works for ${minutes} ${minutes === 1 ? 'minute' : 'minutes'}.`;
  const hours = Math.round(minutes / 60);
  return `This link works for ${hours} ${hours === 1 ? 'hour' : 'hours'}.`;
}

export function enterpriseSignInSubject(d: EnterpriseSignInData): string {
  return `Your sign-in link for ${the(d.orgName)} AI project`;
}

export function buildEnterpriseSignInHtml(d: EnterpriseSignInData, link: string): string {
  const project = `${the(d.orgName)} AI project`;
  const rows = [
    lockupRow(),
    rule,
    heroRows({
      eyebrow: 'Sign in · Colaberry Enterprise AI',
      lead: `${firstName(d.fullName)}, here is your`,
      accent: 'sign-in link.',
      lede: `It opens ${project} with Colaberry.`,
      href: link,
      cta: 'Open your AI project',
    }),
    holdsRow('On your AI project page'),
    linkNoteRow(link, linkLifetimeNote(d.lifetimeMs), 'Did not ask for it? You can safely ignore this email.'),
  ].join('\n');
  return shell(enterpriseSignInSubject(d), `Your sign-in link for ${project}.`, rows);
}

// ── The two intake emails (sent by enterpriseIntake/enterpriseIntakeEmails.ts) ─────────────────
// Ali, 2026-12-10: the "ready" email still looked like a plain training-style note with a red
// button. Same words as before, now in this brand. Subjects stay where they are.

/** A plain note under a hairline, with the link printed for when the button does not work. */
function noteRow(text: string, link: string): string {
  const href = escapeHtml(link);
  return `${rule}
    <tr><td class="ce-pad" style="padding:20px 32px 26px;">
      <p style="margin:0 0 8px;font-family:${E.sans};font-size:13px;line-height:20px;color:${E.muted};">${escapeHtml(text)}</p>
      <p style="margin:0;font-family:${E.sans};font-size:13px;line-height:20px;color:${E.muted};">Button not working? Paste this link into your browser:<br><a href="${href}" target="_blank" style="color:${E.accent};text-decoration:underline;word-break:break-all;font-family:${E.mono};font-size:12px;">${href}</a></p>
    </td></tr>`;
}

export interface EnterpriseDemoReadyData { fullName: string; company: string }

export const ENTERPRISE_DEMO_READY_SUBJECT = 'Your demo is ready';

/**
 * "Your demo is ready": the link is a SIGN-IN link to their account (W50.2).
 * Ali, 2026-12-10: client emails talk about the DEMO only, never the Command Center. The demo is a
 * presentation (PDF/slides) shown only inside their signed-in account, opened in presentation view.
 * Never call it a working app they can try.
 */
export function buildEnterpriseDemoReadyHtml(d: EnterpriseDemoReadyData, signInLink: string): string {
  const company = String(d.company || '').trim() || 'your company';
  const steps: Array<[string, string, string]> = [
    ['Demo', 'How it will look', 'A presentation of the finished product and how it will work, built around the process you described. Click it on your AI project page and it opens in presentation view.'],
    ['Your team', 'Look at it together', 'From your AI project page you can invite colleagues to look at it with you.'],
  ];
  const rows = [
    lockupRow(),
    rule,
    heroRows({
      eyebrow: 'Your AI project · Colaberry Enterprise AI',
      lead: `${firstName(d.fullName)}, your demo is`,
      accent: 'ready.',
      lede: `Your demo for ${company} is ready, built from your AI interview. Sign in to see it: it is shown only inside your account.`,
      href: signInLink,
      cta: 'Open my demo',
    }),
    stepsRows(steps),
    linkNoteRow(signInLink, 'This sign-in link works for at least 7 days. After that, request a new one at enterprise.colaberry.ai/portal/login.', ''),
  ].join('\n');
  return shell(ENTERPRISE_DEMO_READY_SUBJECT, `Built from your AI interview about ${company}.`, rows);
}

export interface EnterpriseReminderData { fullName: string; company: string; meetingWhen: string | null }

/** The interview reminder, at the time the client picked. The link is their intake link, not a sign-in. */
export function buildEnterpriseInterviewReminderHtml(d: EnterpriseReminderData, link: string): string {
  const company = String(d.company || '').trim() || 'your pilot';
  const next: [string, string, string] = d.meetingWhen
    ? ['Your meeting', d.meetingWhen, 'Your meeting with our Business Development team. We use your interview to research your company and draft your pilot options before then.']
    : ['What happens next', 'We do the research', 'We use your interview to research your company and draft your pilot options before we meet.'];
  const rows = [
    lockupRow(),
    rule,
    heroRows({
      eyebrow: 'AI interview · Colaberry Enterprise AI',
      lead: `${firstName(d.fullName)}, it is time for your`,
      accent: 'AI interview.',
      lede: `This is the time you picked for your AI interview about ${company}. It takes about 10 minutes, and it replaces the discovery call: one person with the answers, instead of everyone in a meeting.`,
      href: link,
      cta: 'Start my interview',
    }),
    stepsRows([next]),
    noteRow('You can also add research of your own on the same page.', link),
  ].join('\n');
  return shell('Your 10-minute AI interview with Colaberry', `About 10 minutes, about ${company}.`, rows);
}
