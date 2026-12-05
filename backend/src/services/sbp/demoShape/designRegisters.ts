import { type DesignToken, type FontStackName } from './designTokens';

/**
 * designRegisters - WHAT TRADE THIS IS, and what the spec has to show to claim one.
 *
 * ## The gap this closes
 *
 * `designArchetypes.ts` dresses a demo by how its people WATCH. That is most of the difference,
 * and it is not all of it: a dental practice and an airline ground crew are both watched from a
 * wallboard, and under archetypes alone the two demos come out identical. The register is the
 * other axis. Six ways of watching times eight trades is forty-eight reachable rooms, which is
 * the point of the ladder: the look follows the business instead of being picked.
 *
 * ## What a register owns, and why only that
 *
 * Seven tokens: both typefaces, the accent family, and the chart series. Type and brand because
 * they are what a reader registers as "what kind of place is this" before reading a word, and the
 * series because a chart line is the one other place a trade shows. Everything else, the
 * surfaces, the text weights and the status tones, stays with the archetype, because those
 * encode how the room BEHAVES and behavior is the archetype's subject, not the trade's.
 *
 * The split is also what keeps the distinctness measurable, though not as tidily as it first
 * reads. Two registers on one archetype differ in three token groups (type, brand, chart), which
 * is the bar D8 will enforce. Two archetypes under one register differ in FOUR, not in the other
 * three: surface, text, status, and chart again. Chart appears on both sides because the group is
 * split down the middle on purpose, the register owning the series and the room keeping the grid,
 * the now-line and the chart text. Brand is split the same way and for a different reason: the
 * register sets the accent family, while `demo` stays with the room, because the "simulated" badge
 * is the platform's mark and a demo that rebrands its own disclaimer per trade is doing the one
 * piece of branding it must never do. So the real partition is one group wholly the trade, three
 * wholly the room, and two shared. Had the register owned one group fewer, a dental wallboard and
 * a freight wallboard would have scored as the same room.
 *
 * ## The evidence, and the one source that does not exist
 *
 * A claimed register is verified against the spec's own content, the same discipline
 * `attentionModel.ts` applies to a claimed way of watching. Four sources were specified for this:
 * entity nouns, guardrail language, the systems it plugs into, and the persona's role. Three of
 * them are in the contract. "The systems it plugs into" is NOT a declared field, so this reads
 * `evidence_refs` and `side_effects`, which is where a system name actually lands today, and says
 * so here rather than silently reading a field the parse already threw away. That mistake has
 * cost this pipeline four times: `kit_version`, `source`, the agent roster, and `app.accent`.
 *
 * ## What this check is, and what it is not
 *
 * It is lexical, and deliberately so: a trade is carried in its nouns, so nouns are the honest
 * evidence. But it VERIFIES a stated claim; it does not pick the best fit. Registers share
 * vocabulary at the edges (a docket is both civic and legal, a work order is both industrial and
 * field), so a spec can sometimes support two. That is not a defect to engineer away, because
 * some businesses genuinely are both, and a tie-break invented here would be the engine guessing
 * again. What the check refuses is the claim nothing in the spec supports.
 *
 * Pure. No I/O. No DOM.
 */

/** The seven tokens a register may set. Everything else belongs to the archetype. */
export const REGISTER_TOKENS: ReadonlyArray<DesignToken> = [
  'display', 'body', 'accent', 'accent-ink', 'rail', 'series', 'series-soft',
];

export const REGISTER_KINDS = [
  'clinical', 'civic', 'industrial', 'financial', 'legal', 'logistics', 'hospitality', 'field',
] as const;
export type RegisterKind = (typeof REGISTER_KINDS)[number];

export interface DesignRegister {
  kind: RegisterKind;
  label: string;
  /** Why this trade looks like this, in a sentence somebody could disagree with. */
  why: string;
  /** Per token group this register owns, the reason, each naming what it rejected. */
  reasons: Readonly<Record<string, string>>;
  /** The closed vocabulary that proves this trade. Nouns, not adjectives. */
  markers: ReadonlyArray<string>;
  tokens: Readonly<Record<string, string>>;
}

const CLINICAL: DesignRegister = {
  kind: 'clinical',
  label: 'Clinical',
  why: 'Care work is read by people who are standing up, interrupted, and accountable for a named '
    + 'human being. Nothing on the screen should be the most interesting thing in the room.',
  reasons: {
    type: 'A humanist sans for both, because clinical text is read in fragments between other '
      + 'tasks and a face with open counters survives being glanced at. Rejected: a condensed '
      + 'face, which packs more in and loses legibility at exactly the moment somebody is '
      + 'reading a dose.',
    brand: 'A clinical teal, which is the color of the signage and the scrubs in the building '
      + 'this demo is about, and which no reader mistakes for a warning. Rejected: a red or '
      + 'orange brand, which in a care setting means something and must never mean "us".',
    chart: 'A single calm series, because a clinical chart is usually one measurement against a '
      + 'normal range. Rejected: a high-contrast series, which implies a trend is alarming '
      + 'before anybody has read the axis.',
  },
  markers: [
    'patient', 'chart', 'encounter', 'triage', 'clinician', 'nurse', 'physician', 'provider',
    'intake', 'discharge', 'referral', 'prescription', 'dose', 'consent', 'hipaa', 'phi', 'ehr',
    'emr', 'appointment', 'diagnosis', 'vitals', 'care plan', 'care team',
  ],
  tokens: {
    display: 'corbel' as FontStackName,
    body: 'corbel' as FontStackName,
    accent: '#15707F',
    'accent-ink': '#FFFFFF',
    rail: '#0B4B56',
    series: '#15707F',
    'series-soft': '#D6E9EC',
  },
};

const CIVIC: DesignRegister = {
  kind: 'civic',
  label: 'Civic',
  why: 'Public work is done in public. The reader is often the person the decision is about, and '
    + 'the screen has to look like it belongs to an institution that can be held to account.',
  reasons: {
    type: 'A humanist display over a neutral body, because civic text is read by the whole '
      + 'public and not by trained staff, and it must not look like an internal tool. Rejected: '
      + 'a monospace body, which signals "system output" to a reader who is being told what '
      + 'happened to their application.',
    brand: 'An institutional navy. It is the one color a reader already associates with a public '
      + 'authority, and this is the one register where looking official is the function rather '
      + 'than a style. Rejected: a friendly or fashionable accent, which reads as marketing on a '
      + 'screen that is delivering a determination.',
    chart: 'A navy series on the archetype\'s own grid, because a civic chart is usually a '
      + 'backlog or a wait time and the honest framing is plain. Rejected: a multi-hue series, '
      + 'which in public reporting invites a reader to see a ranking that is not there.',
  },
  markers: [
    'citizen', 'resident', 'permit', 'applicant', 'application', 'filing', 'ordinance', 'agency',
    'department', 'inspection', 'hearing', 'docket', 'benefit', 'eligibility', 'constituent',
    'municipal', 'county', 'public record', 'foia', 'jurisdiction', 'appeal',
  ],
  tokens: {
    display: 'corbel' as FontStackName,
    body: 'inter_body' as FontStackName,
    accent: '#1E3A8A',
    'accent-ink': '#FFFFFF',
    rail: '#13265C',
    series: '#1E3A8A',
    'series-soft': '#D9E0F4',
  },
};

const INDUSTRIAL: DesignRegister = {
  kind: 'industrial',
  label: 'Industrial',
  why: 'A plant floor is loud, lit badly and full of people wearing gloves. The screen competes '
    + 'with the machine, and it loses unless every number is bigger than it needs to be.',
  reasons: {
    type: 'A condensed numeric face over a system body, because the reader is at a distance and '
      + 'what they came for is a count, a rate or a time. Rejected: a serif, which carries a '
      + 'reading posture that nobody on a floor is in.',
    brand: 'Safety amber, the color already painted on everything in the building. Rejected: a '
      + 'cool corporate accent, which is invisible under sodium lighting and belongs to the head '
      + 'office rather than the line.',
    chart: 'An amber series against the archetype\'s grid, so throughput reads as the same object '
      + 'on the screen as on the wall. Rejected: a pastel series, unreadable at range and washed '
      + 'out by the ambient light this room actually has.',
  },
  markers: [
    'plant', 'machine', 'shift', 'operator', 'maintenance', 'downtime', 'throughput', 'batch',
    'yield', 'sensor', 'work order', 'lockout', 'tagout', 'osha', 'technician', 'production',
    'equipment', 'line stop', 'changeover', 'scrap',
  ],
  tokens: {
    display: 'bahnschrift' as FontStackName,
    body: 'system' as FontStackName,
    accent: '#B4530A',
    'accent-ink': '#FFFFFF',
    rail: '#733405',
    series: '#B4530A',
    'series-soft': '#F6DEC6',
  },
};

const FINANCIAL: DesignRegister = {
  kind: 'financial',
  label: 'Financial',
  why: 'Money work is reconciled, not browsed. Two figures that differ by a cent have to look '
    + 'different, and a reader has to be able to add a column with their eyes.',
  reasons: {
    type: 'A serif with text figures over a monospace body, so a column of amounts aligns and a '
      + 'heading still reads like prose. Rejected: a proportional body, which is pleasanter and '
      + 'makes two amounts of different magnitude look the same width.',
    brand: 'A deep ledger green, the oldest convention in this trade and still the one every '
      + 'reader decodes without being told. Rejected: red as an accent, which in a financial '
      + 'context already means a loss and cannot be spent on branding.',
    chart: 'A green series, matching the accent, because a financial chart is usually the same '
      + 'quantity the page is about rather than a second subject. Rejected: an independent series '
      + 'color, which implies the chart is measuring something other than the figures beside it.',
  },
  markers: [
    'account', 'ledger', 'transaction', 'invoice', 'payment', 'settlement', 'reconciliation',
    'balance', 'posting', 'fraud', 'aml', 'kyc', 'chargeback', 'underwriting', 'portfolio',
    'exposure', 'gaap', 'remittance', 'payout', 'journal entry',
  ],
  tokens: {
    display: 'constantia' as FontStackName,
    body: 'consolas' as FontStackName,
    accent: '#14532D',
    'accent-ink': '#FFFFFF',
    rail: '#0B351C',
    series: '#14532D',
    'series-soft': '#D5E6DB',
  },
};

const LEGAL: DesignRegister = {
  kind: 'legal',
  label: 'Legal',
  why: 'Legal work is read slowly, by somebody who will be held to the exact words. The screen '
    + 'should behave like a document, because that is what the reader is treating it as.',
  reasons: {
    type: 'A serif for both, because this is the register whose content is sentences with '
      + 'consequences and a serif is what such sentences have always been set in. Rejected: a '
      + 'sans body, which is correct for an interface and wrong for text somebody will quote.',
    brand: 'A dark oxblood, drawn from binding and seals rather than from a UI palette. The '
      + 'accent appears as a mark on a page, not as a control. Rejected: a bright accent, which '
      + 'turns a document into an app and invites skimming of the one thing nobody should skim.',
    chart: 'An oxblood series used sparingly, because a chart in legal work is usually a deadline '
      + 'count and is supporting evidence rather than the argument. Rejected: a prominent series, '
      + 'which gives a number more weight than the text it is meant to support.',
  },
  markers: [
    'matter', 'counsel', 'contract', 'clause', 'discovery', 'deposition', 'privilege', 'retainer',
    'litigation', 'statute', 'redline', 'nda', 'exhibit', 'plaintiff', 'defendant', 'subpoena',
    'engagement letter', 'conflict check', 'docket', 'filing',
  ],
  tokens: {
    display: 'constantia' as FontStackName,
    body: 'cambria' as FontStackName,
    accent: '#6B2737',
    'accent-ink': '#FFFFFF',
    rail: '#431722',
    series: '#6B2737',
    'series-soft': '#EADCE0',
  },
};

const LOGISTICS: DesignRegister = {
  kind: 'logistics',
  label: 'Logistics',
  why: 'Freight work is a map and a clock arguing with each other. The reader wants to know where '
    + 'a thing is and whether it will be late, and both answers are time-sensitive.',
  reasons: {
    type: 'A condensed display over a monospace body, because the body is mostly identifiers, '
      + 'times and lane codes that have to be compared character by character. Rejected: a '
      + 'proportional body, which makes two similar tracking numbers look identical.',
    brand: 'A magenta, chosen against the obvious options rather than for itself. A logistics '
      + 'screen is read beside a map, and on every map a reader has ever seen blue is water, '
      + 'green is parkland and amber is congestion. Rejected: all three of those, because an '
      + 'accent that collides with the map underneath it costs more than an unusual hue does.',
    chart: 'A magenta series for the same reason, so a route line is never confused with a '
      + 'feature of the map it is drawn over. Rejected: a blue series, the default everywhere '
      + 'and exactly wrong here.',
  },
  markers: [
    'shipment', 'load', 'route', 'driver', 'carrier', 'dock', 'warehouse', 'pallet', 'manifest',
    'eta', 'freight', 'lane', 'delivery', 'inventory', 'sku', 'depot', 'bill of lading',
    'tracking', 'consignment', 'linehaul',
  ],
  tokens: {
    display: 'bahnschrift' as FontStackName,
    body: 'consolas' as FontStackName,
    accent: '#A21CAF',
    'accent-ink': '#FFFFFF',
    rail: '#6B117A',
    series: '#A21CAF',
    'series-soft': '#F0D6F4',
  },
};

const HOSPITALITY: DesignRegister = {
  kind: 'hospitality',
  label: 'Hospitality',
  why: 'Somebody is standing in front of the person using this screen. Every second spent reading '
    + 'it is a second of not looking at a guest, and the screen should know that.',
  reasons: {
    type: 'A round, warm sans over a neutral body. This is the only register where the reader is '
      + 'mid-conversation with a stranger, and a warm face is the one that does not make the '
      + 'exchange feel processed. Rejected: a condensed industrial face, which is efficient and '
      + 'makes a welcome desk look like a dispatch terminal.',
    brand: 'A warm walnut, taken from the materials of the room the reader is physically in. '
      + 'Rejected: a saturated brand accent, which on a screen angled toward a guest reads as '
      + 'signage pointed at them rather than a tool the host is using.',
    chart: 'A walnut series kept quiet, because a chart here is occupancy or covers and is '
      + 'glanced at between guests. Rejected: a bright series, which pulls the host\'s attention '
      + 'off the person in front of them.',
  },
  markers: [
    'guest', 'booking', 'reservation', 'stay', 'folio', 'housekeeping', 'concierge', 'venue',
    'cover', 'menu', 'amenity', 'front desk', 'check in', 'check out', 'room block', 'banquet',
    'turndown', 'no show',
  ],
  tokens: {
    display: 'trebuchet' as FontStackName,
    body: 'inter_body' as FontStackName,
    accent: '#6D4C2F',
    'accent-ink': '#FFFFFF',
    rail: '#452D18',
    series: '#6D4C2F',
    'series-soft': '#E9DED2',
  },
};

const FIELD: DesignRegister = {
  kind: 'field',
  label: 'Field',
  why: 'The reader is outdoors, on a phone, in sunlight, wearing something that makes a '
    + 'touchscreen unreliable. Everything here is a compromise with those four facts.',
  reasons: {
    type: 'A round sans over the system face, because the system face is the one the reader\'s '
      + 'own phone renders best at small sizes in bad light. Rejected: a serif, whose thin '
      + 'strokes disappear first on a dim screen outdoors.',
    brand: 'A work olive, the color of the vest and the truck, dark enough to hold its edge '
      + 'against a bright sky. Rejected: a light or pastel accent, which at outdoor brightness '
      + 'is indistinguishable from the white around it.',
    chart: 'An olive series, because a field chart is usually a job count and is read in the same '
      + 'conditions as everything else. Rejected: a fine-lined series, which at arm\'s length in '
      + 'sunlight is simply not there.',
  },
  markers: [
    'crew', 'site', 'job site', 'visit', 'truck', 'install', 'punchlist', 'service call',
    'territory', 'geofence', 'dispatch', 'technician', 'work order', 'route sheet', 'callout',
    'on site', 'field tech', 'estimate',
  ],
  tokens: {
    display: 'trebuchet' as FontStackName,
    body: 'system' as FontStackName,
    accent: '#5B6E1F',
    'accent-ink': '#FFFFFF',
    rail: '#3A4712',
    series: '#5B6E1F',
    'series-soft': '#E2E7CD',
  },
};

export const DESIGN_REGISTERS: ReadonlyArray<DesignRegister> = [
  CLINICAL, CIVIC, INDUSTRIAL, FINANCIAL, LEGAL, LOGISTICS, HOSPITALITY, FIELD,
];

export function registerFor(kind: unknown): DesignRegister | null {
  return DESIGN_REGISTERS.find((r) => r.kind === kind) || null;
}

/** The tokens a proven register contributes, or null when the kind is not one this build knows. */
export function registerTokens(kind: unknown): Readonly<Record<string, string>> | null {
  const found = registerFor(kind);
  return found ? found.tokens : null;
}

/* ------------------------------------------------------------------ the evidence, from the spec */

/** The four places a trade shows itself, named so a refusal can say which one was empty. */
export const EVIDENCE_SOURCES = ['entities', 'guardrails', 'systems', 'role'] as const;
export type EvidenceSource = (typeof EVIDENCE_SOURCES)[number];

/** Lowercase, strip punctuation, pad: so a marker matches a whole word and never half of one. */
function normalize(parts: unknown[]): string {
  const text = parts
    .filter((p): p is string => typeof p === 'string')
    .join(' ')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
  return ` ${text} `;
}

interface SpecEvidenceEvent {
  policy_refs?: unknown;
  evidence_refs?: unknown;
  side_effects?: unknown;
  action?: unknown;
}

interface SpecEvidenceView {
  app?: { descriptor?: unknown; persona?: { role?: unknown } };
  entities?: Record<string, unknown>;
  screens?: Record<string, unknown>;
  events?: SpecEvidenceEvent[];
}

/**
 * The spec's own words, grouped by where they came from.
 *
 * Entity and screen KEYS rather than their values: a key is the noun the business chose, while a
 * value is free text that could say anything. `action` joins the guardrail bucket because an
 * action name is the verb half of the same vocabulary the policy refs carry.
 */
export function evidenceText(spec: unknown): Record<EvidenceSource, string> {
  const s = (spec || {}) as SpecEvidenceView;
  const events = Array.isArray(s.events) ? s.events : [];
  const flat = (pick: (e: SpecEvidenceEvent) => unknown): unknown[] =>
    events.flatMap((e) => (Array.isArray(pick(e)) ? (pick(e) as unknown[]) : [pick(e)]));

  return {
    entities: normalize([
      ...Object.keys(s.entities || {}),
      ...Object.keys(s.screens || {}),
    ]),
    guardrails: normalize([...flat((e) => e.policy_refs), ...flat((e) => e.action)]),
    systems: normalize([...flat((e) => e.evidence_refs), ...flat((e) => e.side_effects)]),
    role: normalize([s.app?.persona?.role, s.app?.descriptor]),
  };
}

export interface RegisterProof {
  kind: RegisterKind;
  /** Distinct markers found anywhere, so a refusal can show what WAS there. */
  markers: string[];
  /** Which of the four sources carried at least one marker. */
  sources: EvidenceSource[];
  proven: boolean;
}

/**
 * Two distinct markers, in two distinct sources.
 *
 * One word in one place is a coincidence: "account" appears in half the specs ever written. Two
 * different words in two different parts of the spec is a business. The bar is deliberately a
 * pair rather than a count, because a spec that names `invoice` on nine events would otherwise
 * clear any threshold on the strength of one noun repeated.
 */
export const MIN_MARKERS = 2;
export const MIN_SOURCES = 2;

export function proveRegister(kind: unknown, spec: unknown): RegisterProof | null {
  const reg = registerFor(kind);
  if (!reg) return null;
  const text = evidenceText(spec);
  const markers = new Set<string>();
  const sources = new Set<EvidenceSource>();
  for (const marker of reg.markers) {
    for (const source of EVIDENCE_SOURCES) {
      if (text[source].includes(` ${marker} `)) {
        markers.add(marker);
        sources.add(source);
      }
    }
  }
  return {
    kind: reg.kind,
    markers: [...markers].sort(),
    sources: [...sources].sort(),
    proven: markers.size >= MIN_MARKERS && sources.size >= MIN_SOURCES,
  };
}

export interface RegisterProblem {
  path: string;
  message: string;
}

/**
 * Refuse a register the spec does not support.
 *
 * Returns problems rather than throwing, like its siblings, and names what it DID find, because a
 * refusal that only says no sends the reader to guess which noun was missing.
 */
export function validateRegister(spec: unknown): RegisterProblem[] {
  const claim = (spec as { app?: { register?: { kind?: unknown } } })?.app?.register;
  if (!claim) return [];
  const proof = proveRegister(claim.kind, spec);
  if (!proof) {
    return [{
      path: 'app.register.kind',
      message: `"${String(claim.kind)}" is not a register this engine knows; `
        + `it must be one of ${REGISTER_KINDS.join(', ')}`,
    }];
  }
  if (proof.proven) return [];
  return [{
    path: 'app.register.kind',
    message: `"${proof.kind}" is claimed but this spec does not show it: found `
      + `${proof.markers.length} of the ${MIN_MARKERS} markers needed `
      + `(${proof.markers.join(', ') || 'none'}) across ${proof.sources.length} of the `
      + `${MIN_SOURCES} evidence sources needed (${proof.sources.join(', ') || 'none'}). `
      + 'A register is read off the business\'s own nouns, guardrails, systems and role',
  }];
}
