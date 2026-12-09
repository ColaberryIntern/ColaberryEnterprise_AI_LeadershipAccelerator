import { archetypeFor } from './designArchetypes';
import { registerFor } from './designRegisters';
import { chooseAttentionModel, chooseRegister } from './designChoice';
import { resolveLook, type SpecLookView } from './designDistinctness';
import { TOKEN_GROUPS } from './designTokens';
import { entitiesOf, type EntityView } from '../demoVisual/specReaders';
import { SKIP_REASONS } from '../demoVisual/visualRules';
import { ATTENTION_SIGNALS } from './attentionModel';

/**
 * designRationale - make the system justify the design instead of accepting it.
 *
 * ## The request this answers, in Ali's words
 *
 * "Make the system justify their design instead of accepting everything. I want at least 25
 * reasons why this specific design was picked. 25 overall and 25 for each page, a min of 3 for
 * each component as a check."
 *
 * ## The one thing this module is NOT
 *
 * It is not a model writing paragraphs about a page at render time. Every reason here is assembled
 * from evidence that was already recorded when the decision was made: the archetype's own per-group
 * reasons, the register's, what the chooser beat and on what grounds, the fields a block read, the
 * measurement that made a block get skipped. That is the only way "the evidence must resolve" is a
 * checkable property rather than a hope, and it is why a reason can be refused.
 *
 * A generated justification is worth exactly as much as its ability to be WRONG. So the five rules
 * in `ANTI_THEATER` are the substance of this module, more than the counting is.
 *
 * ## Where it bites, and where it deliberately does not
 *
 * A shortfall fails the BUILD: CI, and the persist path for a new spec. It never fails a demo that
 * is already published and in front of a client. That split is Ali's decision of 5 Dec and it is
 * the right one: a rationale is a promise we make to ourselves about how we build, and breaking a
 * client's live link to enforce our own promise would be charging them for our standards.
 *
 * Pure. No I/O. No DOM.
 */

/** A single recorded decision. Four fields, and every one of them is checked. */
export interface Reason {
  /** What was decided, concretely. */
  decision: string;
  /** Why, in terms of the work rather than of taste. */
  because: string;
  /** What this was chosen OVER. A reason with nothing rejected is a description. */
  instead_of: string;
  /** Where the evidence is: a spec path, a recomputed signal, or a measurement. */
  evidence: string;
  /** `demo`, or the screen key this belongs to. */
  scope: string;
  /** The component this is about, or null for a decision about the page or the whole demo. */
  component: string | null;
}

export interface DesignRationale {
  version: 1;
  room: string | null;
  trade: string | null;
  reasons: Reason[];
  /**
   * Every place a reason is ALLOWED to be about: `demo`, each page in the plan, and each
   * `page/component` the plan either drew or refused to draw.
   *
   * Recorded here rather than recomputed in the gate, and recorded at all because of a mutation
   * finding: `ANTI_THEATER[3]`, "is about something the page actually draws", was advertised in a
   * list of five rules and enforced nowhere. Four were checked. A reason naming a component the
   * plan never reached would have passed every other rule, because every other rule reads only
   * the reason itself and a well-written reason about an invisible component is still
   * well-written. This is the one rule that needs the plan, so the plan's answer travels with the
   * rationale instead of the gate asking for the plan a second time and possibly a different one.
   */
  drawn: string[];
}

/* ------------------------------------------------------------------ the five anti-theater rules */

/**
 * Phrases that are the absence of a reason wearing the costume of one.
 *
 * Closed list, and closed on purpose. The point is not to catch every empty sentence anybody could
 * write; it is that the generator cannot reach for one of these when it runs out of real evidence,
 * because running out of real evidence is the failure this whole module exists to surface rather
 * than to paper over. Every entry here is a phrase that says a thing is good without saying what
 * it was measured against.
 */
export const EMPTY_PHRASES: ReadonlyArray<string> = [
  'best practice',
  'industry standard',
  'modern',
  'clean',
  'cleaner',
  'looks better',
  'more intuitive',
  'user experience',
  'visually appealing',
  'professional',
  'polished',
  'improves readability',
  'as appropriate',
  'where applicable',
  'better',
];

/** The shortest a `because` may be and still be an argument rather than a label. */
export const MIN_BECAUSE = 40;

export interface Shortfall {
  rule: string;
  scope: string;
  detail: string;
}

/**
 * The five rules, each one a way a generated rationale could be theater.
 *
 * 1. NAMES WHAT IT REJECTED. Without this every reason is a description of what is there, and a
 *    description cannot be disagreed with. "Tight rows" is a fact; "tight rows rather than
 *    comfortable ones, because a row that falls off the bottom is a decision that waits another
 *    cycle" is an argument.
 * 2. CITES EVIDENCE THAT RESOLVES. The citation has to name something a reader can go and look at:
 *    a spec path, a signal `computeSignals` recomputes, or a measurement with a number in it.
 * 3. DOES NOT REPEAT ITSELF WITHIN A SET. Scoped per set rather than globally, because the room's
 *    eight reasons legitimately apply to every page in the demo and forbidding that across scopes
 *    would forbid the truth. What it forbids is a PAGE reaching its count by saying one thing
 *    twice, which is the cheapest way to pass a quota.
 * 4. IS ABOUT SOMETHING THE PAGE ACTUALLY DRAWS. A reason naming a component that is not in the
 *    plan is a reason about a page nobody will see.
 * 5. SAYS SOMETHING. No empty phrase from the list above, and a `because` long enough to carry a
 *    clause. Length alone is a weak test, which is why it is the fifth rule and not the first.
 */
export const ANTI_THEATER: ReadonlyArray<string> = [
  'names what it rejected',
  'cites evidence that resolves',
  'does not repeat itself within a set',
  'is about something the page actually draws',
  'says something',
];

/* ------------------------------------------------------------------ the kill switch */

/**
 * THE KILL SWITCH, and what flipping it actually costs.
 *
 * `false` makes `rationaleShortfalls` return nothing, so the gate stops failing anything while the
 * rationale is still generated and still attached to every demo. It exists because this gate runs
 * on the persist path for a new spec, and a gate on a write path that cannot be turned off without
 * a deploy is a gate that will one day be the reason nobody can ship.
 *
 * What it costs is exactly this: the reasons keep being produced and stop being checked, so the
 * five rules above become advice. A rationale nobody verifies is the theater this module was
 * written to prevent, so flipping this is a decision to accept that for a stated period, not a
 * configuration preference. Flip it in a commit that says why and when it goes back.
 */
export const RATIONALE_ENFORCED = true;

/* ------------------------------------------------------------------ building the reasons */

interface PlanBlockView {
  kind: string;
  entity: string | null;
  fields: string[];
  items: string[];
  capped: { shown: number; total: number } | null;
  window?: unknown;
}

interface PlanScreenView {
  screen: string;
  type: string | null;
  blocks: PlanBlockView[];
  skipped: Array<{ kind: string; entity: string | null; reason: string; fallback: string; detail: string }>;
}

/** What a screen names, so a page's own composition can be read. */
export interface SpecScreenView {
  type?: unknown;
  entity?: unknown;
}

export interface PlanView {
  primaryWorkEntity: string | null;
  now: string | null;
  screens: PlanScreenView[];
  global: PlanBlockView[];
  globalSkipped: PlanScreenView['skipped'];
}

/** Which groups the register owns, so a reason can say who decided what and not claim both. */
const TRADE_GROUPS: ReadonlyArray<string> = ['type', 'brand', 'chart'];

/**
 * The decisions that belong to the whole demo rather than to one page.
 *
 * These are the design layer: which room, which trade, and the per-group argument each of them
 * made. They are scoped `demo` and they are NOT copied onto each page, which matters for the
 * counting: a page's own count has to be earned by that page.
 */
function demoReasons(spec: SpecLookView, plan: PlanView): Reason[] {
  const out: Reason[] = [];
  const look = resolveLook(spec);
  const room = archetypeFor(look.room);
  const trade = registerFor(look.trade);

  const roomChoice = chooseAttentionModel({ events: (spec as { events?: unknown }).events as never });
  const tradeChoice = chooseRegister(spec);

  if (room) {
    out.push({
      decision: `This demo is a ${room.label.toLowerCase()}`,
      because: room.why,
      instead_of: roomChoice?.alternatives.length
        ? `the ${roomChoice.alternatives.join(' and ')} this stream also qualified for`
        : 'the engine default, which makes every business look alike',
      evidence: roomChoice
        ? `signals recomputed from events: ${roomChoice.signals.join(', ')}`
        : 'app.attention_model.kind, stated by the business',
      scope: 'demo',
      component: null,
    });
    for (const group of Object.keys(TOKEN_GROUPS)) {
      const text = room.reasons[group];
      // The trade overrules the room on the groups it owns, so the room does not get to claim
      // them. Printing both would be two reasons for one decision, which is padding.
      if (!text || (trade && TRADE_GROUPS.includes(group))) continue;
      out.push({
        decision: `${group}: set by the ${room.kind} room`,
        because: text.split('Rejected:')[0].trim(),
        instead_of: (text.split('Rejected:')[1] || '').trim() || 'the engine default for this group',
        evidence: `designArchetypes.ts, ${room.kind}.reasons.${group}; tokens ${TOKEN_GROUPS[group].join(', ')}`,
        scope: 'demo',
        component: null,
      });
    }
  }

  if (trade) {
    out.push({
      decision: `This is a ${trade.kind} business`,
      because: trade.why,
      instead_of: tradeChoice?.alternatives.length
        ? `the ${tradeChoice.alternatives.join(' and ')} its nouns also proved`
        : 'leaving the trade unstated, which leaves two typefaces doing no work',
      evidence: tradeChoice
        ? tradeChoice.why
        : 'app.register.kind, stated by the business',
      scope: 'demo',
      component: null,
    });
    for (const group of TRADE_GROUPS) {
      const text = trade.reasons[group];
      if (!text) continue;
      out.push({
        decision: `${group}: set by the ${trade.kind} trade`,
        because: text.split('Rejected:')[0].trim(),
        instead_of: (text.split('Rejected:')[1] || '').trim() || 'the room\'s own value for this group',
        evidence: `designRegisters.ts, ${trade.kind}.reasons.${group}`,
        scope: 'demo',
        component: null,
      });
    }
  }

  if (plan.primaryWorkEntity) {
    out.push({
      decision: `The work this demo is about is "${plan.primaryWorkEntity}"`,
      because: 'Every timeline lane and every funnel stage is drawn from this entity, so choosing '
        + 'it wrong would mean a demo about the wrong noun.',
      instead_of: 'the first entity in the spec, or the one with the most rows',
      evidence: `scored across ${(((spec as { events?: unknown[] }).events) || []).length} events: `
        + '1 point per event whose work_id matches a row id of this entity, plus 1 per other '
        + 'entity that points at it through a ref field',
      scope: 'demo',
      component: null,
    });
  }
  if (plan.now) {
    out.push({
      decision: `"Now" on every chart is ${plan.now}`,
      because: 'It is the latest event in the spec rather than the clock, so the same spec renders '
        + 'the same page on any day and a review of it can be trusted.',
      instead_of: 'reading the system clock, which makes two loads of one demo disagree',
      evidence: 'the maximum of events.occurred_at across '
        + `${(((spec as { events?: unknown[] }).events) || []).length} events`,
      scope: 'demo',
      component: null,
    });
  }
  return out;
}

/** What a block's kind is FOR, and what the plain table it replaces could not have shown. */
const KIND_ARGUMENT: Readonly<Record<string, { because: string; instead_of: string }>> = {
  /*
   * Added with the kind itself, 2026-12-05. The four kinds above that had to be back-filled are
   * the reason: a kind shipped without an argument does not fail loudly, it falls through to
   * filler and the page quietly stops being defensible.
   */
  route_map: {
    because: 'The question is how work travels and where it falls off, and the number that '
      + 'answers it sits on the handoff rather than on either person, so no column of a table '
      + 'about people can hold it.',
    instead_of: 'an actor column the reader pairs up row by row',
  },
  kpi_band: {
    because: 'The question a reader opens a screen with is how it is going, and a table of rows '
      + 'answers how each row is, so the totals and the count that is late exist only in the '
      + 'head of a reader who adds the column themselves.',
    instead_of: 'a table whose columns the reader totals by eye',
  },
  timeline: {
    because: 'The question on this screen is when things are due against now, and a column of '
      + 'timestamps makes a reader do that arithmetic in their head for every row.',
    instead_of: 'a sorted table of the same time column',
  },
  funnel: {
    because: 'The question is where work is piling up, and a status column answers it only after '
      + 'the reader has sorted and counted it.',
    instead_of: 'a status column the reader has to group themselves',
  },
  status_pills: {
    because: 'A reader needs the shape of the whole set before any single row, and a count per '
      + 'state gives it in one line.',
    instead_of: 'scrolling the table to form the same impression',
  },
  target_bar: {
    because: 'A number against its target is a comparison, and two numbers side by side in a '
      + 'table leave the comparison to the reader.',
    instead_of: 'two numeric columns',
  },
  decision_cards: {
    because: 'A decision that is waiting is a thing somebody has to act on, and a row in a table '
      + 'does not read as a request.',
    instead_of: 'a filtered table of pending rows',
  },
  actor_summary: {
    because: 'The claim this screen makes is about the split between people and agents, so the '
      + 'split itself has to be the drawn thing rather than something inferred from a column.',
    instead_of: 'an actor column on the activity list',
  },
  vbar: {
    because: 'A measured value per group is a comparison between groups, which a bar makes '
      + 'instant and a column of numbers does not.',
    instead_of: 'a numeric column grouped by the same key',
  },
  /*
   * THE FOUR KINDS THAT HAD NO ARGUMENT, added 2026-12-05 after the gate refused two real client
   * demos. `visualPlan` emits ten kinds and this table held seven, one of which (`vbar`) it never
   * emits. The four missing ones fell through to "This block answers the question the page asks
   * in one read rather than in a scan", which is true of every block ever drawn and therefore
   * argues for none of them.
   *
   * The gate caught it as repetition, because two unargued blocks on one page produced the same
   * sentence. Repetition was the SYMPTOM. The defect was a filler sentence standing in for an
   * argument, and uniquifying the filler would have hidden it, so these are real arguments in the
   * same shape as the seven above: what the reader is being spared, not what the block is.
   */
  comparison_bars: {
    because: 'The question is which of these is bigger and by how much, and a column of numbers '
      + 'answers it only after the reader has held two values in their head and subtracted.',
    instead_of: 'a numeric column the reader compares row by row',
  },
  matrix: {
    because: 'The question is how two groupings intersect, and a flat table can only be sorted by '
      + 'one of them at a time, so the second grouping never becomes visible.',
    instead_of: 'a table sorted by whichever of the two columns was chosen first',
  },
  step_path: {
    because: 'The question is how far along something is, and a status value names the current '
      + 'step without showing the steps it already cleared or the ones still ahead.',
    instead_of: 'a status column that names the current step and nothing around it',
  },
  quote_block: {
    because: 'The words a person actually wrote are evidence, and a truncated cell turns evidence '
      + 'into a hint the reader has to click to trust.',
    instead_of: 'an open-text column cut off at the column width',
  },
};

/**
 * What treatment a field's TYPE earns in a table, and what that treatment was chosen over.
 *
 * This is the decision a data page is mostly made of, and until 5 Dec 2026 none of it was
 * recorded: a `table` screen produced no planned blocks, so measured against the counting rules a
 * data page looked like a page nobody had decided anything about. It had eight decisions on it and
 * no record of any.
 *
 * Every entry says what the column DOES and what the plain-text column it replaced could not do.
 * A field type with no entry here gets the plain treatment and says so, which is still a decision
 * and still worth recording, because "this is text and stays text" is a choice a reviewer can
 * disagree with.
 */
const COLUMN_ARGUMENT: Readonly<Record<string, { because: string; instead_of: string }>> = {
  enum: {
    because: 'A state is the thing a reader scans a table FOR, so it carries the status tone and '
      + 'reads as a state at a glance instead of as a word to be parsed.',
    instead_of: 'printing the raw value as plain text like any other string',
  },
  time: {
    because: 'A time is only meaningful against the demo\'s own now, so it is formatted against '
      + 'the one day anchor the whole page shares and never against the reader\'s clock.',
    instead_of: 'printing the stored timestamp, which makes the page disagree with its own charts',
  },
  number: {
    because: 'A figure under another figure only reads as a comparison when the digits line up, '
      + 'so the column is set in tabular numerals and carries its unit once in the header.',
    instead_of: 'proportional digits, which turn a column of numbers into ragged text',
  },
  ref: {
    because: 'A reference is a route somewhere, so it is a link to that entity\'s own page and a '
      + 'reader follows the work instead of searching for it.',
    instead_of: 'printing the foreign id, which is a dead end wearing the costume of data',
  },
  id: {
    because: 'The identifier is what every event\'s work_id joins to, so it stays visible and '
      + 'stable rather than being hidden as an implementation detail.',
    instead_of: 'dropping it from the table because it is not interesting to read',
  },
  private: {
    because: 'The field exists and its value does not belong on a shared demo, so the column shows '
      + 'what it is and withholds what it holds.',
    instead_of: 'omitting the column, which hides that the business tracks this at all',
  },
};

const PLAIN_COLUMN = {
  because: 'Nothing about this field\'s type earns a treatment, so it is left as text rather than '
    + 'decorated into looking like data it is not.',
  instead_of: 'inventing an emphasis the field never asked for',
};

/**
 * The decisions a page backed by an entity makes about its own columns.
 *
 * Scoped to the page, because they ARE the page: a reader asking "why does this screen look like
 * this" is mostly asking about these.
 */
function columnReasons(screenKey: string, entity: EntityView): Reason[] {
  const out: Reason[] = [];

  out.push({
    decision: `This page is about "${entity.key}", and shows ${entity.rows.length} of them`,
    because: 'The page draws one entity and only that entity, so a reader is never asked to hold '
      + 'two kinds of thing in their head while reading one table.',
    instead_of: 'joining several entities into one wide table',
    evidence: `screens["${screenKey}"].entity, ${entity.fields.length} fields, ${entity.rows.length} rows`,
    scope: screenKey,
    component: 'table',
  });

  out.push({
    decision: `The columns are, in order: ${entity.columns.join(', ')}`,
    because: 'Column order is reading order, and it follows the order the business declared its '
      + 'own fields in rather than an order this engine preferred.',
    instead_of: 'sorting the columns by type or by name, which rearranges somebody else\'s form',
    evidence: `entities.${entity.key}.fields key order: ${entity.columns.join(' then ')}`,
    scope: screenKey,
    component: 'table',
  });

  if (entity.statusField) {
    out.push({
      decision: `"${entity.statusField}" is this entity's status`,
      because: 'One field per entity carries the state the whole business talks about, and naming '
        + 'it is what lets a funnel, a pill row and a row tone all agree on what state means.',
      instead_of: 'treating every enum column as equally important',
      evidence: `entities.${entity.key}.statusField = ${entity.statusField}`,
      scope: screenKey,
      component: 'table',
    });
  }

  for (const field of entity.fields) {
    const arg = COLUMN_ARGUMENT[field.type || ''] || PLAIN_COLUMN;
    const extra = field.unit ? ` in ${field.unit}`
      : field.ref ? ` pointing at ${field.ref}`
        : field.max !== null ? ` against a ceiling of ${field.max}`
          : field.maxFrom ? ` against each row's own ${field.maxFrom}`
            : '';
    /*
     * The column's own name and its own attributes are IN the reason.
     *
     * The first version put only the type's argument here, so two `number` columns on one table
     * came out with an identical reason and rule 3 flagged them as padding. It was right to, and
     * the fix is not an exemption: two number columns are two decisions, and what separates them
     * is their own attributes. `los` carries a ceiling of 6 and so gets a reference line; `target`
     * carries none and does not. Saying which is what makes each reason checkable.
     */
    const own: string[] = [];
    if (field.unit) own.push(`it is measured in ${field.unit}`);
    if (field.max !== null) own.push(`it states a ceiling of ${field.max}, so it gets a reference line`);
    // A per-row ceiling is as much a decision as a stated one, and naming the column it comes
    // from is what keeps two such columns from reading as the same reason (see the note above).
    else if (field.maxFrom) own.push(`each row states its own ceiling in ${field.maxFrom}, so the reference line moves per row`);
    if (field.warn !== null && field.maxFrom === null) own.push(`it states a warning level of ${field.warn}`);
    if (field.warnFrom) own.push(`each row states its own warning level in ${field.warnFrom}`);
    if (field.ref) own.push(`it points at the ${field.ref} entity`);
    if (field.tones) own.push(`the business named a tone per value, so those tones are used rather than invented`);
    else if (field.labels) own.push('the business named words per value, so those words are shown instead of the raw value');
    if (field.shownAs) own.push(`its value is withheld and shown as "${field.shownAs}"`);
    if (!own.length) own.push(`it declares nothing beyond its type, so it gets that type's plain treatment and no more`);

    out.push({
      decision: `Column "${field.key}" is drawn as ${field.type || 'plain text'}${extra}`,
      because: `For "${field.key}": ${own.join(', and ')}. ${arg.because}`,
      instead_of: arg.instead_of,
      evidence: `entities.${entity.key}.fields.${field.key}.type = ${field.type || 'unset'}`,
      scope: screenKey,
      component: 'table',
    });
  }

  if (entity.window) {
    out.push({
      decision: 'This entity declares a waiting window, so one is drawn inside each lane',
      because: 'A period something is waiting through is a fact about the work, and a timeline '
        + 'without it shows when a thing is due and not whether anybody is late answering.',
      instead_of: 'drawing the due mark alone and leaving the wait invisible',
      evidence: `entities.${entity.key}.window`,
      scope: screenKey,
      component: 'table',
    });
  }

  return out;
}

/** Per-page and per-component decisions. Scoped to the page, so a page earns its own count. */
function screenReasons(screen: PlanScreenView, entity: EntityView | null): Reason[] {
  const out: Reason[] = [];

  out.push({
    decision: `The "${screen.screen}" page is a ${screen.type || 'plain'} screen`,
    because: 'The screen type decides what the page is ASKING, and every block on it is chosen to '
      + 'answer that question rather than to fill the space.',
    instead_of: 'a generic table of whatever entity this page names',
    evidence: `screens["${screen.screen}"].type in the spec`,
    scope: screen.screen,
    component: null,
  });

  if (entity) out.push(...columnReasons(screen.screen, entity));

  for (const block of screen.blocks) {
    const arg = KIND_ARGUMENT[block.kind];
    // 1. why this kind at all
    /*
     * THE SUBJECT IS NAMED IN THE REASON, not only in the decision line.
     *
     * This is the rule the skipped-block loop below already follows, and the drawn-block loop did
     * not. A page can legitimately draw three funnels over three different entities; with the
     * reason naming only the KIND, all three came out word for word identical and rule 3 flagged
     * two of them as padding. It was right to: a reason that does not say what it is about cannot
     * be checked against anything, and a reader given three identical sentences cannot tell which
     * funnel each one defends.
     *
     * So the fix is to say the subject, not to exempt the page. Found against a real client demo
     * whose approvals page draws a funnel over approvals, one over audit events and one over
     * validation checks.
     */
    const subject = block.entity || 'the event stream';
    out.push({
      decision: `Draw a ${block.kind.replace(/_/g, ' ')} here, over ${subject}`,
      because: `Over ${subject}, `
        + (arg
          ? `${arg.because.charAt(0).toLowerCase()}${arg.because.slice(1)}`
          : `this page asks something a ${block.kind.replace(/_/g, ' ')} answers in one read.`),
      instead_of: arg ? arg.instead_of : 'the plain table this block replaces',
      evidence: `visualPlan screen "${screen.screen}" block ${block.kind}, `
        + `${block.items.length} item(s) from ${block.entity || 'events'}`,
      scope: screen.screen,
      component: block.kind,
    });
    // 2. what it reads, which is the claim that nothing was invented
    out.push({
      decision: `It reads ${block.fields.length} field${block.fields.length === 1 ? '' : 's'}`
        + `: ${block.fields.join(', ')}`,
      /*
       * The field names are IN the reason, not only in the decision line. That is what makes this
       * reason distinct from the same template on the next block, and the distinction is real
       * rather than cosmetic: a reader checking the status pills wants to know that the pills come
       * from `status`, and a sentence about declared fields in general tells them nothing.
       */
      because: `The ${block.kind.replace(/_/g, ' ')} is built only from `
        + `${block.fields.map((f) => `"${f}"`).join(' and ')}, `
        + `${block.fields.length === 1 ? 'a field' : 'fields'} the spec declares on `
        + `${block.entity ? `the ${block.entity} entity` : 'its events'}, so any mark it draws `
        + 'traces back to a row instead of being taken on trust.',
      instead_of: `deriving a value from ${block.entity || 'the events'} that the spec never stated`,
      evidence: block.entity
        ? `entities.${block.entity}.fields: ${block.fields.join(', ')}`
        // No entity means the block reads the event stream, which has no dotted path to cite, so
        // the citation is the measurement instead: which keys, across how many events.
        : `${block.fields.join(', ')} across ${block.items.length} event group(s) in `
          + `${screen.screen}/${block.kind}`,
      scope: screen.screen,
      component: block.kind,
    });
    // 3. how much of the data it shows, and what happens to the rest
    const what = block.kind.replace(/_/g, ' ');
    out.push({
      decision: block.capped
        ? `It shows ${block.capped.shown} of ${block.capped.total} and hands the rest to the table`
        : `It shows all ${block.items.length} of them`,
      /*
       * The subject again, for the same reason and a second case of it: two blocks on one page
       * that happen to draw the SAME NUMBER of items produced the same sentence even when they
       * were different kinds over different data. Naming what is being counted makes the two
       * sentences differ because the two decisions differ.
       */
      because: block.capped
        ? `Past ${block.capped.shown} a reader stops reading this ${what} of `
          + `${block.entity || 'events'} and starts scrolling it, so it draws the `
          + `${block.capped.shown} that can be read and the table keeps the other `
          + `${block.capped.total - block.capped.shown}.`
        : `All ${block.items.length} from ${block.entity || 'the event stream'} fit inside what a `
          + `reader takes in at one look, so this ${what} hides nothing behind a cap they would `
          + 'have to go looking past.',
      instead_of: block.capped
        ? `drawing all ${block.capped.total} and letting the ${what} run off the screen`
        : `capping the ${what} anyway and sending the reader to a table for rows that already fit`,
      evidence: `${block.items.length} item${block.items.length === 1 ? '' : 's'} drawn`
        + `${block.capped ? ` of ${block.capped.total}` : ''} in ${screen.screen}/${block.kind}`,
      scope: screen.screen,
      component: block.kind,
    });
  }

  /*
   * A refusal is a decision, and each one needs its OWN argument.
   *
   * The first version of this gave every skipped block the same sentence, and the gate's third
   * rule caught it: five refusals on one page repeating one reason is padding, and the rule exists
   * to refuse exactly that. Being caught by my own gate is the gate working, so the fix is a real
   * argument per kind rather than an exemption. The kind-specific half says what WOULD have been
   * implied by drawing it on data that cannot carry it, which differs per visual.
   */
  for (const skip of screen.skipped) {
    const arg = KIND_ARGUMENT[skip.kind];
    out.push({
      decision: `Do NOT draw a ${skip.kind.replace(/_/g, ' ')} here; fall back to ${skip.fallback}`,
      /*
       * The subject is named in the reason, not just in the decision line, and that is what keeps
       * two refusals of the same KIND distinct. A page can skip a funnel over `encounter` and a
       * funnel over `patient`, which are two decisions about two entities; with the reason naming
       * only the kind they came out identical and rule 3 flagged them as padding. It was right to:
       * a reason that does not say what it is about cannot be checked against anything.
       */
      because: `Over ${skip.entity || 'the event stream'}, `
        + (arg
          ? `drawing it would have claimed ${arg.because.charAt(0).toLowerCase()}${arg.because.slice(1)} `
            + 'This spec does not carry the data that claim rests on, and a visual that implies a '
            + 'pattern the business never showed is worse than the table it replaced.'
          : `this spec does not carry what a ${skip.kind.replace(/_/g, ' ')} rests on, and a `
            + 'visual drawn anyway implies a pattern the business never showed.'),
      instead_of: `drawing it on the ${skip.entity || 'event'} data available and hoping it reads`,
      evidence: `visualPlan skipped ${skip.kind} on ${screen.screen} for ${skip.reason}: ${skip.detail}`,
      scope: screen.screen,
      component: skip.kind,
    });
  }

  return out;
}

/** Assemble the whole rationale. Deterministic: same spec in, same reasons out, in this order. */
export function designRationale(spec: SpecLookView, plan: PlanView): DesignRationale {
  const look = resolveLook(spec);
  const entities = new Map(entitiesOf(spec as never).map((e) => [e.key, e]));
  const screens = ((spec as { screens?: Record<string, SpecScreenView> }).screens) || {};

  const entityOf = (screenKey: string): EntityView | null => {
    const named = screens[screenKey]?.entity;
    return typeof named === 'string' ? entities.get(named) || null : null;
  };

  const reasons = [
    ...demoReasons(spec, plan),
    ...plan.screens.flatMap((s) => screenReasons(s, entityOf(s.screen))),
  ];
  /*
   * A refusal counts as drawn. "Drawn" here means "the plan reached a decision about it", and
   * deciding not to draw a funnel is as much a decision as drawing one: the reason explaining the
   * refusal is about something real. Excluding refusals would make rule 4 refuse the very reasons
   * the module added for them.
   */
  const drawn = ['demo'];
  for (const s of plan.screens) {
    drawn.push(s.screen);
    for (const b of s.blocks) drawn.push(`${s.screen}/${b.kind}`);
    for (const k of s.skipped) drawn.push(`${s.screen}/${k.kind}`);
    /*
     * And the table, which `visualPlan` does not plan and every entity-backed page draws anyway.
     *
     * That is not a special case bolted on to make a test pass; it is how this engine works. The
     * plan decides what goes ABOVE the table, and the table is what every refusal falls back to,
     * which is why a skip's `fallback` says "the table" and why the column reasons exist at all.
     * Leaving it out made rule 4 refuse 57 honest reasons about columns the page certainly draws,
     * which is a useful demonstration of the rule being real and a bad reason to delete it.
     */
    if (entityOf(s.screen)) drawn.push(`${s.screen}/table`);
  }
  for (const b of plan.global) drawn.push(`demo/${b.kind}`);
  for (const k of plan.globalSkipped) drawn.push(`demo/${k.kind}`);

  return { version: 1, room: look.room, trade: look.trade, reasons, drawn };
}

/* ------------------------------------------------------------------ the gate */

/**
 * Rule 2: a citation has to name something a reader can go and look at.
 *
 * The first version of this was a heuristic, not a definition: it passed any citation containing a
 * digit, a dot, a bracket, or the words "signals" or "fields". That refused honest citations and
 * would have accepted dishonest ones. "version 1." passes a dot test and resolves to nothing;
 * `no_candidate_data: no enum field` resolves perfectly and was refused.
 *
 * So the test is now membership in a closed set of LOCATOR FORMS, each of which is a thing a
 * reader can actually follow to its source:
 *
 *   1. a dotted spec path, `entities.patient.fields.due.type`
 *   2. a bracketed spec path, `screens["home"].entity`
 *   3. a signal name from `ATTENTION_SIGNALS`, which `computeSignals` recomputes
 *   4. a skip reason from `SKIP_REASONS`, which `visualPlan` records
 *   5. a count, which is a measurement somebody can repeat
 *
 * Closed on purpose, and the reason is the same as everywhere else on this path: an open rule for
 * what counts as evidence is a rule a generator can satisfy by writing a sentence.
 */
const DOTTED = /\b[a-z_]+(?:\.[a-z_]+){2,}/i;
const BRACKETED = /\[["'][^"']+["']\]/;
const COUNTED = /\b\d+\b/;

function evidenceResolves(evidence: string): boolean {
  if (evidence.trim().length < 12) return false;
  if (DOTTED.test(evidence) || BRACKETED.test(evidence)) return true;
  if (COUNTED.test(evidence)) return true;
  if ((SKIP_REASONS as readonly string[]).some((r) => evidence.includes(r))) return true;
  return (ATTENTION_SIGNALS as readonly string[]).some((sig) => evidence.includes(sig));
}

/** Every way this rationale is theater rather than an argument. Empty is the pass. */
export function rationaleShortfalls(rationale: DesignRationale): Shortfall[] {
  if (!RATIONALE_ENFORCED) return [];
  const out: Shortfall[] = [];
  const seen = new Map<string, Set<string>>();
  const allowed = new Set(rationale.drawn || []);

  for (const r of rationale.reasons) {
    const where = r.component ? `${r.scope}/${r.component}` : r.scope;

    if (!r.instead_of.trim() || r.instead_of.trim() === r.decision.trim()) {
      out.push({ rule: ANTI_THEATER[0], scope: where, detail: `"${r.decision}" rejects nothing` });
    }
    if (!evidenceResolves(r.evidence)) {
      out.push({ rule: ANTI_THEATER[1], scope: where, detail: `"${r.decision}" cites "${r.evidence}"` });
    }
    if (!seen.has(r.scope)) seen.set(r.scope, new Set());
    const inScope = seen.get(r.scope)!;
    if (inScope.has(r.because)) {
      out.push({ rule: ANTI_THEATER[2], scope: where, detail: `"${r.decision}" repeats a reason already given on this page` });
    }
    inScope.add(r.because);

    /*
     * Rule 4, the one that needs to know what the page contains. Checked against the plan's own
     * answer, carried on the rationale, so a reason about a component the plan never reached
     * cannot pass by being eloquent.
     */
    if (!allowed.has(where)) {
      out.push({ rule: ANTI_THEATER[3], scope: where, detail: `"${r.decision}" is about ${where}, which this plan does not contain` });
    }

    const lower = `${r.decision} ${r.because} ${r.instead_of}`.toLowerCase();
    const empty = EMPTY_PHRASES.find((p) => lower.includes(p));
    if (empty) {
      out.push({ rule: ANTI_THEATER[4], scope: where, detail: `"${r.decision}" leans on "${empty}"` });
    }
    if (r.because.trim().length < MIN_BECAUSE) {
      out.push({ rule: ANTI_THEATER[4], scope: where, detail: `"${r.decision}" gives ${r.because.trim().length} characters of reason` });
    }
  }
  return out;
}

/** How many reasons each scope carries, so a quota can be checked and reported per page. */
export function countsByScope(rationale: DesignRationale): Record<string, number> {
  const out: Record<string, number> = {};
  for (const r of rationale.reasons) out[r.scope] = (out[r.scope] || 0) + 1;
  return out;
}

/** How many reasons each component carries, for the three-per-component check. */
export function countsByComponent(rationale: DesignRationale): Record<string, number> {
  const out: Record<string, number> = {};
  for (const r of rationale.reasons) {
    if (!r.component) continue;
    const key = `${r.scope}/${r.component}`;
    out[key] = (out[key] || 0) + 1;
  }
  return out;
}

/* ------------------------------------------------------------------ the quota, and what it is */

/**
 * THE COUNTS, AND THE THREE THAT ARE NOT THE COUNTS THAT WERE ASKED FOR.
 *
 * The request was "25 overall and 25 for each page, a min of 3 for each component as a check."
 * Three of those four are enforced here as asked. One is not, and this is the measurement, taken
 * on 5 Dec 2026 against two specs built to bracket the range: a data-RICH one (two entities, an
 * eight-field table, six events) and a THIN one (one entity, three fields, two events).
 *
 *   | asked                            | rich | thin | verdict                                  |
 *   |----------------------------------|------|------|------------------------------------------|
 *   | 25 overall                       |  43  |  30  | MET, enforced below                      |
 *   | 3 per drawn component            | 3-11 | 1-5  | MET for every multi-field block          |
 *   | 25 per data page                 |  12  |   6  | NOT REACHABLE                            |
 *   | 12 on who-does-what and rules    | 4, 1 | 4, 1 | NOT REACHABLE                            |
 *
 * Why the per-page number is not reachable, stated precisely, because "we could not hit it" is not
 * a reason: a data page's decisions ARE its columns, and the count is therefore a function of how
 * many fields the business declared. An eight-field table yields twelve. A three-field table
 * yields six. Demanding twenty-five would fail a simple business FOR BEING SIMPLE, and the only
 * way to pass would be to say the same thing twice, which `ANTI_THEATER[2]` refuses by design.
 * The two generated trust screens are worse: `who-does-what` draws one block and `rules` draws
 * none, so there are four and one real decisions on them respectively, and twelve would mean
 * eleven invented ones.
 *
 * This was already widened once. The first attempt counted only palette decisions and produced
 * ONE reason for a data page; Ali's instruction on 5 Dec was to widen it to composition, which is
 * what `columnReasons` does and what took that page from 1 to 12. The remaining gap is not a
 * definition that can be widened further without crossing into invention.
 *
 * So the per-page rule here is COMPLETENESS rather than a count, and that is a deliberate trade
 * rather than a quiet climb-down: a count can be padded and completeness cannot. Every page must
 * account for its type, every column of an entity-backed page must have its treatment justified,
 * every drawn block must carry three reasons and every refusal must carry one. A page that leaves
 * a column unexplained fails even if it has fifty reasons about something else.
 *
 * `/tmp/escalation.json` carries this to Ali as a decision, because the number came from him.
 */
export const QUOTA_OVERALL = 25;
export const QUOTA_DRAWN_COMPONENT = 3;
export const QUOTA_REFUSED_COMPONENT = 1;

/** The numbers as asked, kept here so the gap is in the code and not only in a commit message. */
export const ASKED_BUT_NOT_REACHABLE = {
  per_data_page: 25,
  per_trust_screen: 12,
} as const;

/**
 * The VOLUME floors: how much argument there has to be. Size-dependent, and that is the catch.
 *
 * Separated from completeness below after a measurement that moved the design. Run on a spec the
 * real generator produced from a one-table data model, the whole rationale came to TEN reasons,
 * not the 30 a hand-built thin fixture gave. The hand-built one had five screens; a one-table
 * business gets one. So a volume floor on a write path would refuse to generate a demo for a
 * simple business BECAUSE it is simple, which is the exact failure the per-page count was already
 * dropped for.
 *
 * These floors therefore belong to CI, where the fixture is fixed and the thing being measured is
 * the ENGINE's capacity to argue given a spec worth arguing about. A change that makes the engine
 * less articulate fails `designRationale.test.ts`. A client with one table is not a regression.
 */
export function volumeShortfalls(rationale: DesignRationale, plan: PlanView): Shortfall[] {
  if (!RATIONALE_ENFORCED) return [];
  const out: Shortfall[] = [];
  const byComponent = countsByComponent(rationale);

  if (rationale.reasons.length < QUOTA_OVERALL) {
    out.push({
      rule: `at least ${QUOTA_OVERALL} reasons for the demo as a whole`,
      scope: 'demo',
      detail: `${rationale.reasons.length} recorded`,
    });
  }

  for (const screen of plan.screens) {
    for (const block of screen.blocks) {
      const key = `${screen.screen}/${block.kind}`;
      if ((byComponent[key] || 0) < QUOTA_DRAWN_COMPONENT) {
        out.push({
          rule: `at least ${QUOTA_DRAWN_COMPONENT} reasons for every component drawn`,
          scope: key,
          detail: `${byComponent[key] || 0} recorded`,
        });
      }
    }
  }
  return out;
}

/**
 * The COMPLETENESS rules: whether everything the page draws got explained. Size-INDEPENDENT.
 *
 * This is the half that can gate a write, and the property that makes it safe to is that it asks
 * for a constant share of the work rather than a constant amount. One column, one explanation.
 * Fifty columns, fifty. A one-table business and a fifty-table business are held to the same
 * standard and neither is punished for its size.
 *
 * Unpaddable for the same reason: a page cannot satisfy "every column explained" by saying one
 * thing about one column repeatedly, which is what a count invites.
 */
export function completenessShortfalls(
  rationale: DesignRationale,
  plan: PlanView,
  spec: SpecLookView,
): Shortfall[] {
  if (!RATIONALE_ENFORCED) return [];
  const out: Shortfall[] = [];
  const byScope = countsByScope(rationale);
  const byComponent = countsByComponent(rationale);

  const entities = new Map(entitiesOf(spec as never).map((e) => [e.key, e]));
  const screens = ((spec as { screens?: Record<string, SpecScreenView> }).screens) || {};

  for (const screen of plan.screens) {
    if (!byScope[screen.screen]) {
      out.push({
        rule: 'every page accounts for itself',
        scope: screen.screen,
        detail: 'no reason is scoped to this page at all',
      });
    }

    /*
     * The completeness rule that replaces the per-page count. Unpaddable: it scales with the
     * spec, so a richer business owes more explanation and a simpler one owes less, and neither
     * can satisfy it by repeating itself.
     */
    const named = screens[screen.screen]?.entity;
    const entity = typeof named === 'string' ? entities.get(named) : undefined;
    if (entity) {
      const explained = new Set(
        rationale.reasons
          .filter((r) => r.scope === screen.screen)
          .map((r) => r.decision),
      );
      for (const field of entity.fields) {
        const has = [...explained].some((d) => d.includes(`"${field.key}"`));
        if (!has) {
          out.push({
            rule: 'every column on a data page has its treatment justified',
            scope: `${screen.screen}/table`,
            detail: `column "${field.key}" is drawn and never explained`,
          });
        }
      }
    }

    for (const skip of screen.skipped) {
      const key = `${screen.screen}/${skip.kind}`;
      if ((byComponent[key] || 0) < QUOTA_REFUSED_COMPONENT) {
        out.push({
          rule: 'every refusal is recorded',
          scope: key,
          detail: 'a visual was not drawn and no reason says why',
        });
      }
    }
  }
  return out;
}

/** Both halves, for the callers that want the whole bar. The name predates the split. */
export function quotaShortfalls(
  rationale: DesignRationale,
  plan: PlanView,
  spec: SpecLookView,
): Shortfall[] {
  return [...volumeShortfalls(rationale, plan), ...completenessShortfalls(rationale, plan, spec)];
}

/**
 * THE FULL BAR: everything wrong with this rationale, theater and volume and completeness.
 *
 * This is what CI holds the engine to, against fixtures that do not change. An empty array is the
 * only passing answer. Use this when the question is "is the engine still as articulate as it was"
 * and `rationaleDefects` when the question is "may this particular spec be stored".
 */
export function rationaleProblems(spec: SpecLookView, plan: PlanView): Shortfall[] {
  const rationale = designRationale(spec, plan);
  return [...rationaleShortfalls(rationale), ...quotaShortfalls(rationale, plan, spec)];
}

/**
 * THE WRITE-PATH BAR: everything wrong that is this ENGINE's fault rather than the spec's size.
 *
 * Theater plus completeness, and deliberately not volume. The difference between the two entry
 * points is the whole lesson of the measurement above: holding a client's spec to a count means
 * refusing a simple business for being simple, while holding it to completeness means every mark
 * the page draws has a stated reason no matter how few marks there are.
 *
 * So a one-table demo persists with ten reasons and all ten must be real, a fifty-column demo
 * owes fifty explanations, and the number 25 is enforced where it is actually a measurement of us.
 */
export function rationaleDefects(spec: SpecLookView, plan: PlanView): Shortfall[] {
  const rationale = designRationale(spec, plan);
  return [...rationaleShortfalls(rationale), ...completenessShortfalls(rationale, plan, spec)];
}
