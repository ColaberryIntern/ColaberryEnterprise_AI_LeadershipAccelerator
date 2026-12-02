/**
 * Case Study OS — the public projection.
 *
 * `PublicCaseStudySummary` and `PublicCaseStudyDetail` are the ONLY shapes
 * `/api/public/case-studies*` may return. Everything about them is deliberately
 * narrow.
 *
 * WHY THEY ARE WRITTEN OUT LONGHAND RATHER THAN DERIVED
 * It would be shorter to say `Omit<CaseStudySnapshotContent, 'repositories'>` or
 * `Partial<CaseStudy>`. That is exactly the bug: a derived type inherits every
 * field somebody adds to the internal type LATER. Add `reviewNotes` to the
 * snapshot in six months and a derived public type starts carrying it, silently,
 * with no diff on this file and no test failure. Written longhand, a new internal
 * field reaches the public API only when a human types its name here — and typing
 * its name here is what the forbidden-key test is watching for.
 *
 * WHAT IS STRUCTURALLY IMPOSSIBLE HERE (not merely "filtered out downstream")
 *   · a draft or review note        — no field of any public type accepts one
 *   · an internal id                — no `id`, no `caseStudyId`, no `snapshotId`;
 *                                     `slug` is the only public handle
 *   · a private repo's url or owner — `PublicCaseStudyRepository` has no owner,
 *                                     no name and no visibility discriminant; a
 *                                     private repo is DROPPED, not nulled, and
 *                                     survives only as an opaque count
 *   · a student email / enrollment id / admin id — no field of any type is a
 *                                     person identifier other than a consented
 *                                     `displayName`
 *   · a `pending` metric            — `PublicVerificationClass` has no `pending`
 *                                     member, so a pending figure cannot be
 *                                     represented at all
 *   · an unapproved artifact        — `PublicCaseStudyArtifact` has no `status`
 *                                     field and no `private` access variant
 *
 * LEAF MODULE: type-only import from its sibling contract, nothing else.
 */

import type {
  CaseStudyArtifactType,
  CaseStudyBuiltByType,
  CaseStudyMetricPayload,
  CaseStudyMetricPlain,
  CaseStudyMetricShape,
  CaseStudyRepoRole,
  CaseStudyRoadmapStatus,
  CaseStudySurfaceKey,
  CaseStudyVerificationMethod,
  IsoDate,
  IsoDateTime,
} from './caseStudy';
import type {
  CaseStudyVisualChartKind,
  CaseStudyVisualMotion,
  CaseStudyVisualPresentationVersion,
  CaseStudyVisualSchemaVersion,
  CaseStudyWorkflowLane,
  CaseStudyWorkflowPanelKey,
  CaseStudyWorkflowRole,
  CaseStudyWorkflowStatus,
  CaseStudyWorkflowType,
} from './caseStudyVisual';

/* ─────────────────────────────────────────── public verification classes ──── */

/**
 * The classes a published record may carry.
 *
 * Written out as three literals rather than
 * `Exclude<CaseStudyVerificationClass, 'pending'>` on purpose: `Exclude` would
 * quietly admit any future member of the internal union, so adding
 * `'self_reported'` there would make it publishable here without anyone
 * deciding that. Widening this list has to be a deliberate edit to this line.
 *
 * `illustrative` IS representable — it renders behind an explicit sample label
 * (Claim.tsx's `SampleBadge`) and is hidden from the index by default (spec §14).
 * `pending` is not representable at all.
 */
export type PublicVerificationClass = 'verified' | 'anonymized' | 'illustrative';

export const PUBLIC_VERIFICATION_CLASSES = ['verified', 'anonymized', 'illustrative'] as const;

/* ──────────────────────────────────────────────── public leaf structures ──── */

/** A figure, with the context that makes it readable. No ids, no `pending`. */
export interface PublicCaseStudyMetric {
  readonly label: string;
  readonly valueDisplay: string;
  readonly unit: string | null;
  readonly verificationClass: PublicVerificationClass;
  readonly verificationMethod: CaseStudyVerificationMethod;
  readonly baseline: string | null;
  readonly sample: string | null;
  readonly methodology: string | null;
  readonly limitations: readonly string[];
  /*
   * The SHAPE a reader's card is drawn from, and null on every record written
   * before shapes existed - which is what lets the renderer fall back to the
   * definition list above without asking whether this is a new record.
   */
  readonly shape: CaseStudyMetricShape | null;
  readonly payload: CaseStudyMetricPayload | null;
  readonly plain: CaseStudyMetricPlain | null;
  /*
   * ONLY the reproduce command escapes `collected`, deliberately.
   *
   * `outputHash` and `collectedAt` are how the SYNC decides whether a figure
   * drifted; they say nothing to a reader and would invite treating a hash as
   * provenance. The command is the opposite: it is the whole point of a
   * repository-verified number, because it lets a sceptic re-derive it.
   */
  readonly reproduceCommand: string | null;
}

/** Prose. Paragraphs, not HTML — the renderer decides markup, not the API. */
export interface PublicCaseStudyNarrative {
  readonly heading: string;
  readonly body: readonly string[];
}

/**
 * The situation, plus the two structured lists that qualify it.
 *
 * WHY THESE TWO FIELDS EXIST AND WHY THEY WERE INVISIBLE. `constraints` and
 * `goals` have been on `CaseStudySituationSection` since the snapshot type was
 * written (`types/caseStudy.ts:338-339`), are populated by the sync pipeline
 * (`caseStudyProjectSource.ts` `situationFrom`), and are walked by the publish
 * gate's claim scan (`caseStudyPublishClaimScan.ts:70-71`) — so a sentence in
 * either of them could BLOCK a record from publishing. They were never
 * projected. `projectSituation` returned `{ heading, body }` and
 * `PublicCaseStudyNarrative` had no room for them, so a constraint could veto
 * publication and no reader could ever see it. That is the worst of both worlds
 * and it is why projecting them came before anything else in this pass.
 *
 * A SEPARATE INTERFACE RATHER THAN WIDENING `PublicCaseStudyNarrative`. The
 * narrative shape is prose and nothing else, and it is the right shape for any
 * future band that is only prose. A constraint list is not prose; it is a
 * structured field that happens to contain sentences. Keeping them apart means
 * the next narrative band does not silently inherit two arrays it has no source
 * for.
 *
 * BOTH ARE ARRAYS, NEVER NULL. An absent list is `[]`, so a renderer asks
 * `length` and never has to distinguish "no constraints recorded" from "the
 * field is missing" — a distinction the snapshot does not actually carry.
 */
export interface PublicCaseStudySituation extends PublicCaseStudyNarrative {
  /** Hard requirements the build had to satisfy. Empty when none are recorded. */
  readonly constraints: readonly string[];
  /** What the work was trying to achieve. Empty when none are recorded. */
  readonly goals: readonly string[];
}

/**
 * A dated step. `sourceKind` says what KIND of thing evidenced it; the reference
 * itself (`sourceRef`, a commit sha, a stage id) stays internal, because for a
 * private repo the reference is the leak.
 */
export interface PublicCaseStudyTimelineEntry {
  readonly date: IsoDate;
  readonly endDate: IsoDate | null;
  readonly label: string;
  readonly detail: string | null;
  readonly sourceKind: 'repository' | 'delivery' | 'artifact' | 'milestone';
}

export interface PublicCaseStudyArchitecture {
  readonly narrative: readonly string[];
  readonly stack: readonly string[];
  readonly capabilities: readonly string[];
  readonly integrations: readonly string[];
  /**
   * What the system stores its data in.
   *
   * Assembled from repository evidence at `caseStudySnapshotSections.ts:164`
   * (`repos.flatMap((r) => r.facts.derived.databases)`) and counted by the
   * emptiness check at `:168`, so a record could be considered to HAVE an
   * architecture section on the strength of data stores alone — and then render
   * without them, because `PublicCaseStudyArchitecture` had no field for them.
   * Silently invisible, same class of defect as `situation.constraints`.
   *
   * Empty when the analyser found none, which is the common case for a
   * front-end-only repository.
   */
  readonly dataStores: readonly string[];
  /**
   * Nodes are keyed by `key`, not `id`, deliberately: `id` is on the
   * forbidden-key list because on every other shape in this system it means a
   * database identifier, and a public payload carrying a field called `id`
   * invites exactly the wrong thing to be put in it. This one is a local graph
   * label ("api", "worker") with no meaning outside the diagram.
   */
  readonly diagram: {
    readonly nodes: readonly {
      readonly key: string;
      readonly label: string;
      readonly kind: string;
    }[];
    readonly edges: readonly {
      readonly from: string;
      readonly to: string;
      readonly label: string | null;
    }[];
  } | null;
  /**
   * Mermaid source for the human-authored chart, or null.
   *
   * SEPARATE FROM `diagram` BECAUSE THEY ARE DIFFERENT CLAIMS. `diagram` is what
   * the repository evidenced, rendered as text. This is what a person drew. The
   * renderer shows both, labels this one as the human-authored view, and hides
   * this band entirely when the field is null — which is the normal case.
   */
  readonly diagramSource: string | null;
  /**
   * A pre-rendered image of `diagramSource`, or null.
   *
   * WHY A PICTURE AS WELL AS THE SOURCE. Only the Colaberry Enterprise app can
   * draw mermaid: it loads the library from `cdn.jsdelivr.net` at runtime, which
   * its own CSP allows. The other two surfaces cannot. `training.colaberry.com`
   * serves `script-src 'self' ...` with no CDN in it, so the same dynamic import
   * is refused there, and the AI Flotation shell is dependency-free vanilla
   * JavaScript by design. Both of them ended up rendering the architecture band
   * with no chart at all while the source sat in the payload — present in the
   * data, invisible on the page.
   *
   * An image is the one form all three can show: `img-src` on the training site
   * is `'self' data: blob: https:`, and the shell needs no library to place an
   * `img`. So Enterprise keeps drawing the live chart and the other two render
   * this, rather than a CSP being loosened or mermaid being bundled twice.
   *
   * It is rendered FROM `diagramSource` by `scripts/renderCaseStudyDiagram.js`,
   * which refuses the same input `projectDiagramSource` refuses, so the picture
   * and the record cannot disagree about what is renderable.
   */
  readonly diagramImageUrl: string | null;
}

export interface PublicCaseStudyMeasurement {
  readonly narrative: readonly string[];
  readonly metrics: readonly PublicCaseStudyMetric[];
}

export interface PublicCaseStudyRoadmapItem {
  readonly label: string;
  readonly status: CaseStudyRoadmapStatus;
  readonly detail: string | null;
}

/**
 * A contributor who consented to appear. There is no `anonymous` variant: an
 * anonymous contributor is not projected at all, and survives only in
 * `anonymousContributorCount`, so honest crediting never costs somebody their
 * privacy.
 */
export type PublicCaseStudyContributor =
  | {
      readonly displayMode: 'named';
      readonly displayName: string;
      readonly role: string;
      readonly kind: CaseStudyBuiltByType;
    }
  | {
      readonly displayMode: 'role_only';
      readonly role: string;
      readonly kind: CaseStudyBuiltByType;
    };


/**
 * Meet the builder, as the page shows it. `name`, `intro`, `progression`,
 * `profileUrl` and `photoUrl` are BIOGRAPHY and are null or empty unless the
 * profile's name matched a named, consented contributor at projection time;
 * `roleTitle`, `contribution` and `skills` are project facts and always come
 * through. `provenance` says where the biography came from and when it was
 * confirmed; who confirmed it is internal and never here.
 */
export interface PublicCaseStudyBuilder {
  readonly name: string | null;
  readonly roleTitle: string;
  readonly organization: string | null;
  readonly initials: string | null;
  readonly intro: readonly string[];
  readonly progression: readonly string[];
  readonly contribution: string;
  readonly skills: readonly { readonly label: string; readonly evidence: string }[];
  readonly profileUrl: string | null;
  readonly photoUrl: string | null;
  readonly provenance: { readonly source: 'user_confirmed' | 'approved_profile' | 'repository'; readonly confirmedAt: string };
}

/** One "decision that made the difference": problem, decision, evidence, consequence. */
export interface PublicCaseStudyDecision {
  readonly key: string;
  readonly title: string;
  readonly problem: string;
  readonly decision: string;
  readonly evidence: string;
  readonly consequence: string;
  /** The workflow step the decision lives at ("02 Detect"), or null. */
  readonly stage: string | null;
  /** The figure the card closes on, as displayed, or null; the consequence is its caption. */
  readonly figure: string | null;
}

/**
 * WHAT AN IMAGE ON THIS PAGE IS ALLOWED TO MEAN.
 *
 * `evidence` is a picture of the delivered work — a screenshot, an architecture
 * image. `atmosphere` is a photograph, which shows a room or a working session
 * and evidences nothing about the system. The distinction is the whole reason
 * `photo` exists as an artifact type, and it is DERIVED FROM THE TYPE by
 * `artifactPresentation()`, never supplied by whoever uploaded the file — an
 * author-set flag would make "is this evidence?" an editorial field, which is
 * exactly the decision that must not be editable.
 */
export type PublicArtifactPresentation = 'evidence' | 'atmosphere';

/**
 * An approved artifact. No `status` field exists, so a `candidate` or `rejected`
 * artifact has no shape to occupy; and `private` is not an `access` variant, so a
 * private artifact is dropped rather than rendered as a dead control. Spec §23:
 * do not create fake request/download controls.
 */
export type PublicCaseStudyArtifact =
  | {
      readonly access: 'open';
      readonly artifactType: CaseStudyArtifactType;
      readonly presentation: PublicArtifactPresentation;
      readonly title: string;
      readonly description: string | null;
      readonly url: string;
      readonly previewUrl: string | null;
    }
  | {
      readonly access: 'request';
      readonly artifactType: CaseStudyArtifactType;
      readonly presentation: PublicArtifactPresentation;
      readonly title: string;
      readonly description: string | null;
    };

/**
 * A repository the reader may actually open.
 *
 * Only exists for a repo that is public AND has `allow_public_repo_link` AND is
 * approved by the published snapshot — spec §16's three independent gates. There
 * is no owner, no name, no visibility field: a private repo cannot be rendered
 * "without its url", because it cannot be rendered.
 */
export interface PublicCaseStudyRepository {
  readonly label: string;
  readonly role: CaseStudyRepoRole;
  readonly url: string;
  readonly lastCommitDate: IsoDate | null;
}

/* ─────────────────────────────────────────────────── the visual story ────── */

/**
 * The public face of `CaseStudyVisualStorySection` (`caseStudyVisual.ts`).
 * Same graph, minus anything that names a database row: node `evidenceId`s are
 * dropped (the prose `evidence` line stays), provenance is reduced to its
 * state, and every chart part arrives with its VALUE RESOLVED from a verified
 * metric on this record, so a renderer never has to know where a number came
 * from. Null when the section is absent, disabled, or not enabled for the
 * surface being served.
 */
export interface PublicCaseStudyWorkflowNode {
  readonly key: string;
  readonly label: string;
  readonly sublabel: string | null;
  readonly detail: string | null;
  readonly kicker: string | null;
  readonly role: CaseStudyWorkflowRole;
  readonly status: CaseStudyWorkflowStatus;
  readonly lane: CaseStudyWorkflowLane;
  readonly evidence: string | null;
  /** The tally the detail panel prints: a resolved metric, or null. */
  readonly tally: PublicCaseStudyMetric | null;
}

export interface PublicCaseStudyWorkflowEdge {
  readonly from: string;
  readonly to: string;
  readonly label: string | null;
  readonly status: CaseStudyWorkflowStatus;
  readonly condition: string | null;
  readonly motion: boolean;
}

export interface PublicCaseStudyWorkflowPanel {
  readonly key: CaseStudyWorkflowPanelKey;
  readonly label: string;
  readonly summary: string | null;
  readonly laneLabels: Readonly<Record<CaseStudyWorkflowLane, string>>;
  readonly nodes: readonly PublicCaseStudyWorkflowNode[];
  readonly edges: readonly PublicCaseStudyWorkflowEdge[];
  readonly initialNodeKey: string;
}

export interface PublicCaseStudyWorkflow {
  readonly key: string;
  readonly type: CaseStudyWorkflowType;
  readonly title: string;
  readonly caption: string | null;
  readonly description: string;
  readonly panels: readonly PublicCaseStudyWorkflowPanel[];
  readonly motionNote: string;
}

export interface PublicCaseStudyVisualChartPart {
  readonly label: string;
  readonly value: number;
  readonly denominator: number;
  readonly status: CaseStudyWorkflowStatus;
  readonly caveat: string | null;
}

export interface PublicCaseStudyVisualChart {
  readonly key: string;
  readonly kind: CaseStudyVisualChartKind;
  readonly title: string;
  readonly caption: string | null;
  /** The anchoring metric, for its evidence class and plain-language answers. */
  readonly metric: PublicCaseStudyMetric;
  readonly denominator: number;
  readonly parts: readonly PublicCaseStudyVisualChartPart[];
  readonly unit: string | null;
  readonly axisMax: number | null;
  readonly caveat: string | null;
  readonly limitations: readonly string[];
}

export interface PublicCaseStudyVisualStory {
  readonly schemaVersion: CaseStudyVisualSchemaVersion;
  readonly presentationVersion: CaseStudyVisualPresentationVersion;
  readonly motion: CaseStudyVisualMotion;
  readonly workflow: PublicCaseStudyWorkflow | null;
  /** Resolved metrics, at most three; the emphasised one first. */
  readonly outcomeCards: readonly PublicCaseStudyMetric[];
  readonly charts: readonly PublicCaseStudyVisualChart[];
}

export interface PublicCaseStudyCta {
  readonly eyebrow: string;
  readonly heading: string;
  readonly buttonLabel: string;
  readonly href: string;
}

export interface PublicCaseStudySeo {
  readonly title: string;
  readonly description: string;
  readonly canonicalUrl: string;
  /** Only ever an approved media asset. Null is the normal case. */
  readonly ogImageUrl: string | null;
  readonly ogType: 'article';
}

/* ─────────────────────────────────────────────────── public projections ──── */

/** One card on `/stories`. */
export interface PublicCaseStudySummary {
  readonly slug: string;
  readonly title: string;
  readonly standfirst: string | null;
  /** Already consent-resolved: a real name, an anonymised descriptor, or null. */
  readonly organizationLabel: string | null;
  readonly industry: string | null;
  readonly primaryCapability: string | null;
  readonly capabilities: readonly string[];
  readonly stack: readonly string[];
  readonly programLabel: string | null;
  /** A category ("colaberry_team"), never a person. The renderer supplies the label. */
  readonly builtBy: CaseStudyBuiltByType | null;
  readonly verificationClass: PublicVerificationClass;
  readonly verificationMethod: CaseStudyVerificationMethod;
  /** Null when nothing is verified — the card shows a proof point, not a number. */
  readonly headlineMetric: PublicCaseStudyMetric | null;
  readonly deliverables: readonly string[];
  readonly featured: boolean;
  readonly publishedAt: IsoDateTime;
  readonly updatedAt: IsoDateTime;
  readonly heroImageUrl: string | null;
}

/** One beat of the story in brief. */
export interface PublicCaseStudyStoryBeat {
  readonly label: string;
  readonly text: string;
}

/** One page at `/stories/:slug`. Empty arrays and nulls mean "hide the section". */
export interface PublicCaseStudyDetail {
  readonly surfaceKey: CaseStudySurfaceKey;
  readonly slug: string;
  readonly title: string;
  readonly standfirst: string | null;
  /**
   * The story in brief: 3 to 5 labeled beats drawn as a band at the top of the page.
   * Empty means the record carries none (or an unusable one) and no band is drawn.
   */
  readonly storyInBrief: readonly PublicCaseStudyStoryBeat[];
  readonly organizationLabel: string | null;
  readonly industry: string | null;
  readonly primaryCapability: string | null;
  readonly capabilities: readonly string[];
  readonly stack: readonly string[];
  readonly programLabel: string | null;
  readonly builtBy: CaseStudyBuiltByType | null;
  readonly verificationClass: PublicVerificationClass;
  readonly verificationMethod: CaseStudyVerificationMethod;
  readonly publishedAt: IsoDateTime;
  readonly updatedAt: IsoDateTime;
  readonly heroImageUrl: string | null;
  /** Renders only when verified, hence a plain label rather than raw dates. */
  readonly engagementDuration: string | null;
  readonly productionStatus: CaseStudyRoadmapStatus | null;
  readonly heroMetrics: readonly PublicCaseStudyMetric[];
  readonly situation: PublicCaseStudySituation | null;
  readonly timeline: readonly PublicCaseStudyTimelineEntry[];
  /**
   * The narrated walkthrough, rendered at the top of the record, or null.
   *
   * A DEMONSTRATION, NEVER EVIDENCE. It is deliberately not an artifact: an artifact of
   * type `demo` would sit in the artifacts carousel at a screenshot's aspect ratio and
   * could win the cover through `HERO_IMAGE_PRIORITY`, and a video that can stand in for a
   * screenshot of the running system is the substitution the publish rules exist to stop.
   * Nothing reads this when resolving the hero, and it carries no verification class —
   * every claim it narrates is a metric, a roadmap line or an evidence row on the same
   * record, checked there.
   */
  readonly walkthroughVideo: {
    /** Null when the hero is a provider embed rather than a platform-hosted file. */
    readonly url: string | null;
    readonly title: string;
    readonly captionsUrl: string | null;
    readonly posterUrl: string | null;
    readonly durationSeconds: number | null;
    readonly narrationSource: string | null;
    /** Set when the operator chose their own video; renderers frame this instead. */
    readonly embedUrl: string | null;
    readonly provider: 'youtube' | 'vimeo' | null;
    readonly watchUrl: string | null;
  } | null;
  /**
   * A live, navigable embed of the running demo, or null. The interactive counterpart to the
   * walkthrough video: enterprise frames `embedUrl` inline (same-origin), the hire site opens it
   * full-screen. A demonstration, not evidence - nothing reads it when resolving the hero.
   */
  readonly liveDemo: {
    readonly embedUrl: string;
    readonly title: string;
    readonly posterUrl: string | null;
    readonly caption: string | null;
  } | null;
  /** Null unless the record carries a visual story enabled for this surface. */
  readonly visualStory: PublicCaseStudyVisualStory | null;
  /** Meet the builder, or null; the biography inside is consent-gated. */
  readonly builder: PublicCaseStudyBuilder | null;
  /** Decisions that made the difference; empty means no cards. */
  readonly decisions: readonly PublicCaseStudyDecision[];
  /** The closing paragraph, or null when the record has none for this surface. */
  readonly closing: string | null;
  readonly architecture: PublicCaseStudyArchitecture | null;
  readonly measurement: PublicCaseStudyMeasurement | null;
  readonly roadmap: readonly PublicCaseStudyRoadmapItem[];
  readonly contributors: readonly PublicCaseStudyContributor[];
  readonly artifacts: readonly PublicCaseStudyArtifact[];
  readonly repositories: readonly PublicCaseStudyRepository[];
  /** An opaque count. Honest about provenance without naming anything. */
  readonly privateRepositoryCount: number;
  readonly anonymousContributorCount: number;
  readonly cta: PublicCaseStudyCta;
  readonly seo: PublicCaseStudySeo;
}

/* ──────────────────────────────────────────── runtime key allow-lists ────── */

/**
 * `Record<keyof T, true>` is what keeps these honest. Add a field to the public
 * type and this object stops compiling until the key is added here; add a key
 * here that is not on the type and the excess-property check rejects it. So the
 * runtime allow-list cannot drift from the shape it claims to mirror — which is
 * the whole reason a runtime list exists for a compile-time type.
 */
const PUBLIC_SUMMARY_KEY_MAP: Record<keyof PublicCaseStudySummary, true> = {
  slug: true,
  title: true,
  standfirst: true,
  organizationLabel: true,
  industry: true,
  primaryCapability: true,
  capabilities: true,
  stack: true,
  programLabel: true,
  builtBy: true,
  verificationClass: true,
  verificationMethod: true,
  headlineMetric: true,
  deliverables: true,
  featured: true,
  publishedAt: true,
  updatedAt: true,
  heroImageUrl: true,
};

const PUBLIC_DETAIL_KEY_MAP: Record<keyof PublicCaseStudyDetail, true> = {
  surfaceKey: true,
  slug: true,
  title: true,
  standfirst: true,
  storyInBrief: true,
  organizationLabel: true,
  industry: true,
  primaryCapability: true,
  capabilities: true,
  stack: true,
  programLabel: true,
  builtBy: true,
  verificationClass: true,
  verificationMethod: true,
  publishedAt: true,
  updatedAt: true,
  heroImageUrl: true,
  engagementDuration: true,
  productionStatus: true,
  heroMetrics: true,
  walkthroughVideo: true,
  liveDemo: true,
  visualStory: true,
  builder: true,
  decisions: true,
  closing: true,
  situation: true,
  timeline: true,
  architecture: true,
  measurement: true,
  roadmap: true,
  contributors: true,
  artifacts: true,
  repositories: true,
  privateRepositoryCount: true,
  anonymousContributorCount: true,
  cta: true,
  seo: true,
};

export const PUBLIC_SUMMARY_KEYS: readonly string[] = Object.freeze(
  Object.keys(PUBLIC_SUMMARY_KEY_MAP),
);

export const PUBLIC_DETAIL_KEYS: readonly string[] = Object.freeze(
  Object.keys(PUBLIC_DETAIL_KEY_MAP),
);

/**
 * Names that must never appear on a public payload, in either casing, at any
 * depth. Kept as data rather than prose so `caseStudyContracts.test.ts` can
 * assert it is disjoint from both allow-lists: the moment somebody adds one of
 * these to a public type, the suite fails by name.
 */
export const FORBIDDEN_PUBLIC_KEYS = [
  // drafting and review
  'review_notes', 'reviewNotes', 'internal_notes', 'internalNotes',
  'draft_notes', 'draftNotes', 'notes',
  // who touched it
  'created_by', 'createdBy', 'approved_by', 'approvedBy',
  'published_by', 'publishedBy', 'verified_by', 'verifiedBy',
  'reviewed_by', 'reviewedBy',
  // people
  'student_email', 'studentEmail', 'email', 'user_id', 'userId',
  'enrollment_id', 'enrollmentId', 'lead_id', 'leadId',
  'admin_id', 'adminId', 'participant_id', 'participantId',
  // repository identity (a private repo leaks through any one of these)
  'repo_url', 'repoUrl', 'repo_owner', 'repoOwner', 'repo_name', 'repoName',
  'default_branch', 'defaultBranch', 'last_seen_sha', 'lastSeenSha',
  'github_connection_id', 'githubConnectionId',
  // secrets
  'access_token', 'accessToken', 'github_token', 'githubToken',
  'installation_id', 'installationId', 'webhook_secret', 'webhookSecret',
  // internal machinery
  'file_tree_json', 'fileTreeJson', 'project_variables', 'projectVariables',
  'provenance', 'content_hash', 'contentHash', 'source_commit_map', 'sourceCommitMap',
  'source_ref', 'sourceRef', 'metadata',
  // internal identifiers — `slug` is the only public handle
  'id', 'case_study_id', 'caseStudyId', 'snapshot_id', 'snapshotId',
  'published_snapshot_id', 'publishedSnapshotId', 'project_id', 'projectId',
  'evidence_id', 'evidenceId', 'portfolio_artifact_id', 'portfolioArtifactId',
  'tenant_id', 'tenantId', 'brand_id', 'brandId',
] as const;

/* ────────────────────────────────────────────────────── taxonomy facets ──── */

/**
 * `GET /api/public/case-study-taxonomy`. Counts only — the facet list is derived
 * from what is actually published, so an empty database yields empty arrays and
 * the index renders its truthful zero-data state rather than a hardcoded menu of
 * filters that match nothing.
 */
export interface PublicCaseStudyTaxonomyFacets {
  readonly capabilities: readonly PublicCaseStudyFacet[];
  readonly industries: readonly PublicCaseStudyFacet[];
  /** W10: counted from published records only, like industries. Optional for older fixtures; the builder always sets it. */
  readonly departments?: readonly PublicCaseStudyFacet[];
  readonly stack: readonly PublicCaseStudyFacet[];
  readonly programs: readonly PublicCaseStudyFacet[];
  readonly builtBy: readonly { readonly slug: CaseStudyBuiltByType; readonly count: number }[];
  readonly verificationClasses: readonly {
    readonly slug: PublicVerificationClass;
    readonly count: number;
  }[];
}

export interface PublicCaseStudyFacet {
  readonly slug: string;
  readonly label: string;
  readonly count: number;
}

