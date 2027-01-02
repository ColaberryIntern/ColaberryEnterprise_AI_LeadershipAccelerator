import type { DropVerdict, Point } from './flyerDropRules';

/** Row and store contracts for flyer jobs (FJ1). The SQL store and the in-memory test store both implement FlyerStore. */
export type FlyerJobStatus = 'open' | 'complete' | 'paid';
export type DropOutcome = 'verified' | 'rejected' | 'skipped';

export interface Pickup {
  /** Who picks up the print order (FJ2). Third-party personal data: cleared with the job's photos. */
  name: string | null;
  store: string | null;
  address: string | null;
  order_ref: string | null;
  notes: string | null;
}

export interface JobRow {
  id: string;
  name: string;
  status: FlyerJobStatus;
  paid_at: string | null;
  created_at: string;
  /** The town the tasker starts from and the budget, on jobs made by the one-click form (FJ2). */
  area: string | null;
  budget_cents: number | null;
  pickup: Pickup;
}

export interface JobSummary extends JobRow {
  total: number;
  verified: number;
  skipped: number;
}

/** FJ4: where a flyer is meant to go. A plan, not proof: the drop's GPS point says where it went. */
export interface PlannedStop { name: string; address: string }

export interface CardRow {
  card_id: string;
  source_id: string;
  source_name: string;
  code: string;
  position: number;
  stop: PlannedStop | null;
}

export interface DropRow {
  id: string;
  job_id: string;
  card_id: string;
  source_id: string;
  outcome: DropOutcome;
  lat: number | null;
  lng: number | null;
  accuracy_m: number | null;
  place_type: string | null;
  photo_ref: string | null;
  reject_reason: string | null;
  skip_reason: string | null;
  created_at: string;
}

export interface SourceLite { id: string; slug: string; name: string; code: string }

/** What a new drop carries. The verdict is decided inside the store's transaction, from the points it read there. */
export type DropRequest =
  | { kind: 'placed'; lat: number; lng: number; accuracy_m: number | null; place_type: string; photo_ref: string; correlation_id: string }
  | { kind: 'skipped'; reason: string | null; correlation_id: string };

export type Decide = (otherVerified: Point[]) => DropVerdict;

export type RecordResult =
  | { kind: 'recorded'; drop: DropRow; created: boolean }
  | { kind: 'no_card' }
  | { kind: 'paid' };

export interface PhotoCandidate { drop_id: string; photo_ref: string; paid_at: string | null }

export interface NewJob {
  name: string;
  tokenHash: string;
  pickup: Pickup;
  createdBy: string | null;
  sourceIds: string[];
  area?: string | null;
  budgetCents?: number | null;
  /** One-click idempotency key: a second insert with the same id throws DuplicateRequestError. */
  requestId?: string | null;
  /** FJ4: stops in card order. Cards past the end of the list have no planned stop. */
  stops?: PlannedStop[];
}

export type SetStopsResult = 'saved' | 'paid' | 'too_many' | 'no_job';

export class DuplicateRequestError extends Error {
  readonly errorClass = 'DuplicateRequest';
}

export interface FlyerStore {
  findSources(ids: string[]): Promise<SourceLite[]>;
  findSourcesBySlugPrefix(prefix: string, limit: number): Promise<SourceLite[]>;
  createJob(input: NewJob): Promise<JobRow>;
  findJobByRequestId(requestId: string): Promise<JobRow | null>;
  /** Replaces the link token of a job that is not paid (the old link stops working). Null: unknown or paid. */
  rotateToken(id: string, tokenHash: string): Promise<JobRow | null>;
  findJobByTokenHash(hash: string): Promise<JobRow | null>;
  getJob(id: string): Promise<JobRow | null>;
  listJobs(limit: number): Promise<JobSummary[]>;
  cards(jobId: string): Promise<CardRow[]>;
  /** Replaces the whole plan, in card order, in one transaction under the job row lock. An empty list clears it. */
  setStops(jobId: string, stops: PlannedStop[]): Promise<SetStopsResult>;
  drops(jobId: string): Promise<DropRow[]>;
  updatePickup(id: string, pickup: Pickup): Promise<JobRow | null>;
  /** Sets status paid and paid_at once; a repeat returns the row as it is. */
  markPaid(id: string): Promise<JobRow | null>;
  /**
   * One transaction holding the job row lock: a card that already has a counted drop returns it (created false);
   * otherwise `decide` gets the job's verified points and the drop is inserted. A verified drop writes the source's area
   * (`area`); the job turns complete when every card is resolved.
   */
  recordDrop(jobId: string, cardId: string, req: DropRequest, decide: Decide, area: (p: Point) => string): Promise<RecordResult>;
  findDrop(jobId: string, dropId: string): Promise<DropRow | null>;
  photoCandidates(): Promise<PhotoCandidate[]>;
  /** Clears the drop's photo and GPS point, and the pickup name on its job. */
  markPhotoPurged(dropId: string): Promise<void>;
}
