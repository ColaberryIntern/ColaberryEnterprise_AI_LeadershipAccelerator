import { Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import {
  registerManager, inviteMembers, getOverview, getRoster, getMemberDetail, getFeed,
} from '../services/orgService';
import { getSponsoredCohorts } from '../services/orgSponsoredCohorts';
import { emailSignInLinkInstead } from '../services/signup/existingAccountSignIn';
import { requiredPhone } from '../schemas/phone';
import { capturePhoneConsent } from '../services/consent/capturePhoneConsent';

// ── Validation schemas (Zod v4 — read .issues, not .errors) ──────────────────

const RegisterSchema = z.object({
  name: z.string().trim().min(1, 'name is required'),
  company: z.string().trim().max(255).optional(),
  email: z.string().trim().toLowerCase().email('a valid email is required'),
  // REQUIRED (PH1, Ali 2026-11-19): every public signup form requires a phone number. Both
  // callers (/try and the publicV2 signup) send it.
  phone: requiredPhone,
  // Permission to call or text that number. OPTIONAL and separate; absent records nothing.
  phone_consent: z.boolean().optional(),
  // Which entry site they came from — this is what decides Training vs Business
  // vs Consulting. Optional, and its absence keeps the old behaviour
  // (management_account), so any existing caller that never sends it is
  // unaffected. Generous length because a referrer URL is legitimately long.
  entrySite: z.string().trim().max(500).optional(),
  // `accountType` is deliberately NOT accepted from a public body. It is an
  // internal override, and honouring it here would let anyone self-assign their
  // account type — a consulting account skips the training enrollment, so this
  // is a privilege boundary rather than a preference.
});

const InvitesSchema = z.object({
  emails: z.array(z.string().trim().email()).min(1, 'at least one email is required'),
  team: z.string().trim().max(120).optional(),
});

// ── Handlers ─────────────────────────────────────────────────────────────────

/** PUBLIC — register a free management account (dual account: manager + org). */
export async function handleOrgRegister(req: Request, res: Response, next: NextFunction) {
  const parsed = RegisterSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid input' });
    return;
  }
  try {
    const { phone_consent, ...registration } = parsed.data;
    const result = await registerManager(registration);
    // Only a tick writes a grant, keyed on the number typed; the required number alone writes
    // nothing. Never throws, so it cannot cost anybody their account.
    await capturePhoneConsent({
      phone: registration.phone,
      email: registration.email,
      phoneConsent: phone_consent,
      source: 'org_register',
      ipAddress: req.ip ?? null,
      userAgent: typeof (req as any).get === 'function' ? req.get('user-agent') ?? null : null,
    });
    // C103: the email already had an account, so no session and no org details for
    // whoever typed it; the owner gets a sign-in link.
    if (result.existing_account) {
      res.status(200).json(await emailSignInLinkInstead(parsed.data.email));
      return;
    }
    res.status(201).json(result);
  } catch (err) { next(err); }
}

/** Manager invites teammates (free member accounts, tagged with a team). */
export async function handleOrgInvites(req: Request, res: Response, next: NextFunction) {
  const parsed = InvitesSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid input' });
    return;
  }
  try {
    const members = await inviteMembers(req.org!.id, req.participant!.sub, parsed.data);
    res.status(201).json({ members });
  } catch (err) { next(err); }
}

export async function handleOrgOverview(req: Request, res: Response, next: NextFunction) {
  try {
    const overview = await getOverview(req.org!.id);
    res.json(overview);
  } catch (err) { next(err); }
}

export async function handleOrgRoster(req: Request, res: Response, next: NextFunction) {
  try {
    const roster = await getRoster(req.org!.id);
    res.json({ members: roster });
  } catch (err) { next(err); }
}

export async function handleOrgMemberDetail(req: Request, res: Response, next: NextFunction) {
  try {
    const detail = await getMemberDetail(req.org!.id, req.params.enrollmentId as string);
    res.json(detail);
  } catch (err: any) {
    if (err?.status === 404) {
      res.status(404).json({ error: 'Member not found in your organization' });
      return;
    }
    next(err);
  }
}

export async function handleOrgFeed(req: Request, res: Response, next: NextFunction) {
  try {
    const feed = await getFeed(req.org!.id);
    res.json({ feed });
  } catch (err) { next(err); }
}

/**
 * W40: the client's own Command Center and demo. The org is the session's (requireOrgMember),
 * so a client can only ever see their own. Links are minted on this read, so never cached.
 */
export async function handleOrgClientDemo(req: Request, res: Response, next: NextFunction) {
  try {
    const { clientDemoForOrg } = await import('../services/enterpriseIntake/enterpriseClientPortalDemo');
    res.set('Cache-Control', 'no-store');
    res.json(await clientDemoForOrg(req.org!.id));
  } catch (err) { next(err); }
}

/**
 * W45: an Enterprise Client's dashboard (their details, steps, meeting, Command Center and demo).
 * Same guard and same rule as above: the org is the session's. `{ overview: null }` for any other
 * account, which the portal reads as "not an Enterprise Client". EP5.2: `canInvite` is true only
 * for the owner or a manager, the people POST /api/portal/org/invites accepts; a colleague sees the
 * page without the invite form.
 */
export async function handleOrgClientOverview(req: Request, res: Response, next: NextFunction) {
  try {
    const { clientOverviewForOrg } = await import('../services/enterpriseIntake/enterpriseClientOverview');
    res.set('Cache-Control', 'no-store');
    res.json({ overview: await clientOverviewForOrg(req.org!.id), canInvite: req.orgManages === true });
  } catch (err) { next(err); }
}

/**
 * C8.9 — what this institution has been sold, and how much of it its own people occupy.
 *
 * The org comes from `req.org`, which `requireOrgManager` derives from the authenticated
 * enrollment. There is deliberately no org id in the path: an institution cannot ask about
 * another institution because there is no parameter to substitute.
 */
export async function handleOrgSponsoredCohorts(req: Request, res: Response, next: NextFunction) {
  try {
    const cohorts = await getSponsoredCohorts(req.org!.id);
    res.json({ cohorts });
  } catch (err) { next(err); }
}
