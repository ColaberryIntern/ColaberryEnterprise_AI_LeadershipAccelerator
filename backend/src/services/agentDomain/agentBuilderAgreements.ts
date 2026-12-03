import { QueryTypes } from 'sequelize';
import { sequelize } from '../../config/database';

/**
 * Agent workspace R4 - who builds this agent's domain, and what has been agreed with their manager.
 *
 * ## What this answers, and the two questions it deliberately does NOT
 *
 * The accepted redesign asked the Overview for a three-question strip: is the builder present, is a
 * repo attached, and has anything been agreed. Re-derived against `main`, all three plan claims were
 * wrong, and the first two were wrong in the same way:
 *
 *   "presence is a read of an endpoint that already exists"
 *       `POST /api/board/presence` is board-session authenticated and it MUTATES: it checks the
 *       CALLER in and then answers "who is live" from the caller's seat. An admin page has no board
 *       session, and calling it would check the admin in as a SYNAPSE board.
 *
 *   "linked-repo is a read of an endpoint that already exists"
 *       `GET /api/board/repos` returns the caller's OWN repos and its header says "Never anyone
 *       else's". It cannot be asked about another person.
 *
 *   "the agreed record has nowhere to live, and is the only part needing a schema decision"
 *       It has three homes. `agent_one_on_ones` and `agent_goals` are purpose-built and empty;
 *       `agent_domain_change_requests` holds real rows and is what this module reads.
 *
 * Both of the deferred questions need the same missing thing, and it is not an endpoint: presence
 * and repos are keyed by EMAIL, and a domain's builder is stored as a plain NAME.
 * `agent_domain_projects` carries `manager_identity_id` and has no builder equivalent, and
 * `agentDomainProvisionedReader` says why: the name is "deliberately not a foreign key to an
 * enrollment, so nothing downstream may treat it as an assignment or follow it to a person
 * automatically". Measured in production on 2026-12-03, matching the name to an enrollment resolves
 * 8 of 9 named builders to exactly one email and is already AMBIGUOUS for one. Closing that gap is
 * an assignment decision the platform has explicitly reserved, so R4 ships the half that needs no
 * person key and leaves presence and repos to that decision.
 *
 * ## Why the builder's name is gated separately from the rest of this payload
 *
 * `agentDomainRoutes` states the rule this module obeys: "Intern NAMES are applicant data. They are
 * served only under `requireSection('internship')`. The `program` section sees the same ten projects
 * with `intended_builder_state` - enough to know a domain is waiting on onboarding, without learning
 * who. An earlier draft exposed names under `program`, which is the grant this split exists to
 * prevent."
 *
 * This endpoint is reached through `requireAgentManagerOrAdmin`, which is NOT the internship section,
 * so the name travels only when the caller independently holds that section. The three-way
 * `builderNameVisibility` exists so the page can tell "no builder is assigned" apart from "a builder
 * is assigned and you may not see who", which are different facts and would otherwise both render as
 * a blank.
 *
 * `requested_by_identity` on a change request is the intern's own email (see the model header), so it
 * is never returned here at all. `approved_by_identity` is the deciding manager, which is staff
 * identity rather than applicant data, and it IS returned: an approval that does not name its
 * approver is the half-written governance record the change-request table was built to avoid.
 *
 * ## Read-only and idempotent
 *
 * Three indexed SELECTs, no writes, no side effects. A GET repeated with the same inputs returns the
 * same body, so there is no idempotency key to carry.
 */

/** The closed status enum from `agentChangeRequest.ts`. A new member must be added here too, or it
 *  would be counted nowhere and the totals would silently stop summing to the row count. */
export const AGREEMENT_STATUSES = ['submitted', 'approved', 'declined', 'withdrawn'] as const;
export type AgreementStatus = (typeof AGREEMENT_STATUSES)[number];

export type AgreementCounts = Record<AgreementStatus, number>;

/**
 * `none`     no builder is named on this domain, so there is nothing to withhold.
 * `withheld` a builder is named and the caller does not hold the `internship` section.
 * `shown`    a builder is named and the caller holds it.
 */
export type BuilderNameVisibility = 'none' | 'withheld' | 'shown';

/**
 * `linked`     exactly one domain anchor points at this agent.
 * `not_linked` none does. A real state: nine of the domain agents went unlinked for twelve days.
 * `ambiguous`  more than one does. `uq_agent_domain_key` is on `(tenant_id, domain_key)`, so a second
 *              tenant's anchor could name the same agent. Picking the first would be a guess, and
 *              guessing a tenant is the exact mistake `agentDomainAgentLink`'s header records.
 */
export type DomainLinkState = 'linked' | 'not_linked' | 'ambiguous';

export interface ApprovedAgreement {
  readonly title: string;
  /** The deciding human's email. Never null: `chk_adcr_decided_together` keeps approver and time together. */
  readonly approvedBy: string;
  readonly approvedAt: string;
}

export interface OpenRequest {
  readonly title: string;
  readonly requestedAt: string;
}

export interface AgentBuilderAgreements {
  readonly agentId: string;
  readonly linkState: DomainLinkState;
  /** Null unless `linkState` is `linked`. */
  readonly domainKey: string | null;
  /** The onboarding state of the intended builder, for example `verified_active` or `unassigned`. */
  readonly builderState: string | null;
  /** Null unless `builderNameVisibility` is `shown`. */
  readonly builderName: string | null;
  readonly builderNameVisibility: BuilderNameVisibility;
  readonly counts: AgreementCounts;
  readonly latestApproved: ApprovedAgreement | null;
  /** Submitted and not yet decided, oldest first: what the manager still owes an answer on. */
  readonly openRequests: OpenRequest[];
}

export interface AnchorRow {
  readonly domain_key: string;
  readonly intended_builder: string | null;
  readonly intended_builder_state: string | null;
}

export interface AgreementsDeps {
  anchorsForAgent(agentId: string): Promise<AnchorRow[]>;
  countsByStatus(domainKey: string): Promise<Array<{ status: string; n: number }>>;
  latestApproved(domainKey: string): Promise<ApprovedAgreement | null>;
  openRequests(domainKey: string, limit: number): Promise<OpenRequest[]>;
}

export const OPEN_REQUEST_LIMIT = 5;

/** Zero for every status, so a domain with no requests reports four zeros rather than an empty map. */
export function emptyCounts(): AgreementCounts {
  return { submitted: 0, approved: 0, declined: 0, withdrawn: 0 };
}

/**
 * PURE, so the enum can be pinned without a database. A status the enum does not know is dropped
 * rather than coerced into a neighbour: a miscount that still looks like a total is worse than a
 * total that visibly does not add up.
 */
export function tallyStatuses(rows: Array<{ status: string; n: number }>): AgreementCounts {
  const counts = emptyCounts();
  for (const row of rows) {
    const status = row.status as AgreementStatus;
    if (AGREEMENT_STATUSES.includes(status)) counts[status] += Number(row.n) || 0;
  }
  return counts;
}

/** PURE. The name is applicant data; the fact that a builder exists is not. */
export function nameVisibility(builderName: string | null, maySeeBuilderName: boolean): BuilderNameVisibility {
  if (!builderName || !builderName.trim()) return 'none';
  return maySeeBuilderName ? 'shown' : 'withheld';
}

const iso = (value: Date | string | null): string | null => {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
};

export const sqlAgreementsDeps: AgreementsDeps = {
  async anchorsForAgent(agentId) {
    return sequelize.query<AnchorRow>(
      `SELECT domain_key, intended_builder, intended_builder_state
         FROM agent_domain_projects
        WHERE agent_id = :agentId`,
      { replacements: { agentId }, type: QueryTypes.SELECT },
    );
  },
  async countsByStatus(domainKey) {
    return sequelize.query<{ status: string; n: number }>(
      `SELECT status, count(*)::int AS n
         FROM agent_domain_change_requests
        WHERE domain_key = :domainKey
        GROUP BY status`,
      { replacements: { domainKey }, type: QueryTypes.SELECT },
    );
  },
  async latestApproved(domainKey) {
    const rows = await sequelize.query<{ title: string; approved_by_identity: string; approved_at: Date }>(
      `SELECT title, approved_by_identity, approved_at
         FROM agent_domain_change_requests
        WHERE domain_key = :domainKey AND status = 'approved'
          AND approved_by_identity IS NOT NULL AND approved_at IS NOT NULL
        ORDER BY approved_at DESC
        LIMIT 1`,
      { replacements: { domainKey }, type: QueryTypes.SELECT },
    );
    const row = rows[0];
    const at = row ? iso(row.approved_at) : null;
    return row && at ? { title: row.title, approvedBy: row.approved_by_identity, approvedAt: at } : null;
  },
  async openRequests(domainKey, limit) {
    const rows = await sequelize.query<{ title: string; requested_at: Date }>(
      `SELECT title, requested_at
         FROM agent_domain_change_requests
        WHERE domain_key = :domainKey AND status = 'submitted'
        ORDER BY requested_at ASC
        LIMIT :limit`,
      { replacements: { domainKey, limit }, type: QueryTypes.SELECT },
    );
    return rows
      .map((r) => ({ title: r.title, requestedAt: iso(r.requested_at) }))
      .filter((r): r is OpenRequest => r.requestedAt !== null);
  },
};

/** The empty answer for an agent with no domain anchor, or with more than one. */
function unlinked(agentId: string, linkState: DomainLinkState): AgentBuilderAgreements {
  return {
    agentId,
    linkState,
    domainKey: null,
    builderState: null,
    builderName: null,
    builderNameVisibility: 'none',
    counts: emptyCounts(),
    latestApproved: null,
    openRequests: [],
  };
}

export async function loadBuilderAgreements(
  agentId: string,
  opts: { maySeeBuilderName: boolean },
  deps: AgreementsDeps = sqlAgreementsDeps,
): Promise<AgentBuilderAgreements> {
  const anchors = await deps.anchorsForAgent(agentId);
  if (anchors.length === 0) return unlinked(agentId, 'not_linked');
  if (anchors.length > 1) return unlinked(agentId, 'ambiguous');

  const anchor = anchors[0];
  const [countRows, latestApproved, openRequests] = await Promise.all([
    deps.countsByStatus(anchor.domain_key),
    deps.latestApproved(anchor.domain_key),
    deps.openRequests(anchor.domain_key, OPEN_REQUEST_LIMIT),
  ]);

  const visibility = nameVisibility(anchor.intended_builder, opts.maySeeBuilderName);
  return {
    agentId,
    linkState: 'linked',
    domainKey: anchor.domain_key,
    builderState: anchor.intended_builder_state,
    builderName: visibility === 'shown' ? anchor.intended_builder : null,
    builderNameVisibility: visibility,
    counts: tallyStatuses(countRows),
    latestApproved,
    openRequests,
  };
}
