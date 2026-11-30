/**
 * THE SCREEN SET COMES FROM HOW THE BUSINESS RUNS.
 *
 * This is the half of the fix that changes what a generated demo looks like. `operatingModel.ts`
 * made the shape a declared, evidenced claim; this turns that claim into the screens.
 *
 * What it replaces: `scaffold-demo-spec.mjs` emitted `today`, a list per table, `approvals`,
 * `activity`, `who-does-what` and `rules` unconditionally, in navigation groups literally named
 * Work, Records and System, whatever the business was. A dispatch operation, a clinic and a
 * loan book all came out as the same app with different nouns.
 *
 * ## Three rules it holds to
 *
 * **The lead screen is the business's own question.** A coverage business opens on the calendar,
 * because its question is "what is still uncovered and how long is left". A staged business
 * opens on the board, because its question is "where is everything stuck". A decision business
 * opens on the queue. The lead screen is the one a person would actually open first.
 *
 * **A shape with no archetype says so out loud.** Four of the eight operating models have no
 * screen type behind them yet. Those fall back to a list AND record the reason in `notes`, so a
 * demo that could not be drawn properly can be told from one that was never meant to be. The
 * silent fallback to tables is the defect this whole change exists to end; a loud one is honest.
 *
 * **The trust screens are not the business's shape.** `who-does-what` and `rules` stay on every
 * demo, because they are this product's promise rather than this business's workflow. What goes
 * is the pretence that Work, Records and System are a navigation anyone chose: the groups are
 * now named after the work the business actually does.
 *
 * Pure. No I/O.
 *
 * NOT YET WIRED. The scaffold still emits the old fixed skeleton, so this changes no generated
 * demo until it is called. It is written to be emitted to the kit from these same bytes the way
 * `scaffold-demo-events.mjs` already is, which is how the student-facing scaffold and the
 * platform are kept from drifting apart.
 */

/** The operating models this module can shape. Mirrors `demoShape/operatingModel.ts`. */
export type ShapeKind =
  | 'queue' | 'pipeline' | 'coverage' | 'dispatch'
  | 'casefile' | 'reconciliation' | 'monitor' | 'catalog';

export interface ShapeField {
  key: string;
  type?: string;
  values?: string[];
}

export interface ShapeEntity {
  label?: string;
  plural?: string;
  purpose?: string;
  status?: string;
  title?: string;
  columns?: string[];
  isPeople?: boolean;
  fields?: ShapeField[];
}

export interface ShapeInput {
  kind: ShapeKind;
  /** The record the business works on. The lead screen is built from this one. */
  primary: string;
  entities: Record<string, ShapeEntity>;
  /** Supporting screens the caller has already built, if any: a queue, an activity feed. */
  queueScreen?: string;
  feedScreen?: string;
}

export interface ShapeScreen {
  type: string;
  title: string;
  subtitle?: string;
  entity?: string;
  [key: string]: unknown;
}

export interface ShapeNavItem {
  screen: string;
  label: string;
  icon: string;
}

export interface ShapeNavGroup {
  group: string;
  items: ShapeNavItem[];
}

export interface ShapeResult {
  /** The lead screen's id: what a person opens first. */
  lead: string;
  screens: Record<string, ShapeScreen>;
  nav: ShapeNavGroup[];
  /** What was chosen and why, and what could not be drawn. Never silent. */
  notes: string[];
}

/** What each operating model leads with, and what its work is called in the navigation. */
const LEADS: Record<ShapeKind, { screen: string; group: string; icon: string }> = {
  queue: { screen: 'queue', group: 'Decisions', icon: 'check' },
  pipeline: { screen: 'board', group: 'Pipeline', icon: 'flow' },
  coverage: { screen: 'schedule', group: 'Coverage', icon: 'calendar' },
  dispatch: { screen: 'schedule', group: 'Dispatch', icon: 'calendar' },
  casefile: { screen: 'list', group: 'Cases', icon: 'doc' },
  reconciliation: { screen: 'list', group: 'Exceptions', icon: 'grid' },
  monitor: { screen: 'list', group: 'Signals', icon: 'grid' },
  catalog: { screen: 'list', group: 'Records', icon: 'grid' },
};

/**
 * The models whose lead screen is a stand-in rather than the real thing.
 *
 * Listed explicitly rather than inferred, so adding the archetype means deleting the entry and
 * the note stops appearing. An empty entry here would be a claim that every model is served.
 */
const NO_ARCHETYPE_YET: Partial<Record<ShapeKind, string>> = {
  dispatch: 'a dispatch map',
  casefile: 'a case file',
  reconciliation: 'a two-sided ledger',
  
  monitor: 'a monitor with thresholds',
};

const fieldsOf = (e: ShapeEntity | undefined): ShapeField[] => (e && e.fields) || [];

/** The first field of any of these types, or null. Declaration order is the business's order. */
function firstOfType(entity: ShapeEntity | undefined, types: string[]): ShapeField | null {
  for (const f of fieldsOf(entity)) if (f.type && types.indexOf(f.type) >= 0) return f;
  return null;
}

/** An enum with enough values to be stages rather than a yes or no. */
function stageField(entity: ShapeEntity | undefined): ShapeField | null {
  const status = entity && entity.status;
  for (const f of fieldsOf(entity)) {
    if (f.type !== 'enum' || !f.values || f.values.length < 2) continue;
    if (status && f.key === status) return f;
  }
  for (const f of fieldsOf(entity)) {
    if (f.type === 'enum' && f.values && f.values.length >= 2) return f;
  }
  return null;
}

function labelOf(entity: ShapeEntity | undefined, fallback: string): string {
  return (entity && (entity.plural || entity.label)) || fallback;
}

/**
 * Build the lead screen for this operating model.
 *
 * Returns null when the data cannot support it, which is never silent: the caller turns that
 * into a note and falls back to a list. A board with no stages and a schedule with no clock are
 * both worse than the table they replaced.
 */
function leadScreen(input: ShapeInput, notes: string[]): ShapeScreen | null {
  const entity = input.entities[input.primary];
  const plural = labelOf(entity, 'Records');

  if (input.kind === 'pipeline') {
    const stages = stageField(entity);
    if (!stages) {
      notes.push(`pipeline was claimed but "${input.primary}" has no enum with two or more values, so there are no stages to draw`);
      return null;
    }
    return {
      type: 'board',
      title: `Where every ${(entity && entity.label ? entity.label : 'record').toLowerCase()} is`,
      subtitle: entity && entity.purpose ? entity.purpose : undefined,
      entity: input.primary,
      stages: stages.key,
      facts: (entity && entity.columns ? entity.columns : []).filter((c) => c !== stages.key).slice(0, 3),
    };
  }

  if (input.kind === 'coverage' || input.kind === 'dispatch') {
    const times = fieldsOf(entity).filter((f) => f.type === 'datetime' || f.type === 'date');
    if (times.length < 2) {
      notes.push(`${input.kind} was claimed but "${input.primary}" carries fewer than two date fields, so nothing can be placed on a clock`);
      return null;
    }
    const by = firstOfType(entity, ['ref']);
    return {
      type: 'schedule',
      title: plural,
      subtitle: entity && entity.purpose ? entity.purpose : undefined,
      entity: input.primary,
      group: by ? by.key : undefined,
      columns: entity && entity.columns ? entity.columns : undefined,
    };
  }

  if (input.kind === 'queue') {
    // The queue screen is built by the caller, which owns the actions and the guardrail text.
    if (!input.queueScreen) {
      notes.push('queue was claimed but no approval queue was derived, so there is nothing for a person to release');
      return null;
    }
    return null; // The caller's own queue screen leads; nothing new to build.
  }

  return null;
}

/**
 * Turn a claim about the business into the screens and the navigation.
 *
 * The caller still owns the records: every entity gets a list so every record can be opened.
 * What this decides is what LEADS, what the groups are called, and what to say when the shape
 * could not be drawn.
 */
export function shapeToScreens(input: ShapeInput): ShapeResult {
  const notes: string[] = [];
  const screens: Record<string, ShapeScreen> = {};
  const lead = LEADS[input.kind] || LEADS.catalog;

  const missing = NO_ARCHETYPE_YET[input.kind];
  if (missing) {
    notes.push(`${input.kind} has no ${missing} in the engine yet, so it leads with the records instead; this is a stand-in, not the right shape`);
  }

  let leadId = '';
  const built = leadScreen(input, notes);
  if (built) {
    leadId = lead.screen;
    screens[leadId] = built;
  } else if (input.kind === 'queue' && input.queueScreen) {
    leadId = input.queueScreen;
  }

  /*
   * Every record still gets a list, because a demo whose records cannot be opened is a picture
   * rather than a product. What changed is that a list is no longer the ONLY thing on offer.
   */
  const listed: ShapeNavItem[] = [];
  for (const key of Object.keys(input.entities)) {
    const e = input.entities[key];
    const id = `${key.replace(/_/g, '-')}-list`;
    screens[id] = {
      type: 'list',
      title: labelOf(e, key),
      subtitle: e && e.purpose ? e.purpose : undefined,
      entity: key,
      filter: e && e.status ? e.status : undefined,
    };
    // Only records a person would go looking for earn a place in the navigation.
    if (e && (e.isPeople || e.status || e.title === 'name')) {
      listed.push({ screen: id, label: labelOf(e, key), icon: e && e.isPeople ? 'people' : 'grid' });
    }
  }

  /*
   * The trust screens are this PRODUCT's promise, not this business's workflow, so they stay on
   * every demo. What goes is the pretence that Work, Records and System were a navigation
   * anybody chose.
   */
  screens['who-does-what'] = { type: 'roster', title: 'Who does what', subtitle: 'The split the plan made between agents and people.' };
  screens.rules = { type: 'rules', title: 'Rules and connections', subtitle: 'What the finished system must never do, and what it plugs into.' };

  /*
   * When the shape could not be drawn, the RECORDS lead.
   *
   * Caught by a test: a staged business whose records carry no enum fell through every branch
   * and opened on the Rules page, which is a demo that opens on its own small print. The
   * primary entity's list always exists, because every entity just got one.
   */
  if (!leadId) leadId = `${input.primary.replace(/_/g, '-')}-list`;

  const leadItems: ShapeNavItem[] = [];
  if (leadId) {
    leadItems.push({ screen: leadId, label: screens[leadId] ? String(screens[leadId].title) : lead.group, icon: lead.icon });
  }
  if (input.queueScreen && input.queueScreen !== leadId) {
    leadItems.push({ screen: input.queueScreen, label: 'Approvals', icon: 'check' });
  }

  const recordItems = listed.filter((i) => i.screen !== leadId);
  if (input.feedScreen) recordItems.push({ screen: input.feedScreen, label: 'Activity log', icon: 'list' });

  const nav: ShapeNavGroup[] = [];
  if (leadItems.length) nav.push({ group: lead.group, items: leadItems });
  if (recordItems.length) nav.push({ group: 'Records', items: recordItems });
  nav.push({
    group: 'How this works',
    items: [
      { screen: 'who-does-what', label: 'Who does what', icon: 'flow' },
      { screen: 'rules', label: 'Rules', icon: 'shield' },
    ],
  });

  return { lead: leadId, screens, nav, notes };
}
