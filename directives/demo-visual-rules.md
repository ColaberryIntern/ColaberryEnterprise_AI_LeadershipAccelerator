# Demo visual rules

**What this governs.** How a Connected Demo decides what to DRAW. The engine renders a generated
`demo-spec.json` for projects in domains nobody has seen, so every decision here is made from the
shape of the data: field types, reference structure, enum variation, timestamps and event
causality. Nothing in the engine may read a domain word.

**Where the decision lives.** `backend/src/services/sbp/demoVisual/visualPlan.ts`, as a pure
function returning a plan. The engine draws that plan and makes no choices of its own. Keeping the
two apart is what lets the rules be tested against many specs without a browser, and what stops a
layout change quietly changing which chart appears.

**Status.** Phases 1 and 2 are done: the rules exist, are tested, and the engine draws them. The
rules are written once, in TypeScript, and inlined into the engine at generate time by
`scripts/lib/inlineVisualRules.js`, because the engine also runs in a browser and in a student's
repository where there is no server. `visualRulesInline.test.ts` evaluates the inlined copy and
requires it to produce identical plans to the TypeScript for every fixture, so the two cannot
drift. Phase 3 changes the scaffold and the platform-build brief so new specs reliably carry what
these rules need.

**Screenshots** of every fixture in each theme and width:
`docs/screenshots/2026-11-28-visual-demo-engine/`.

---

## The one principle

> A picture drawn from too little data says less than the table it replaced, while implying more.

Every threshold below is the point beneath which that is true, so beneath it the table stays. Every
cap is the point beyond which the picture stops being readable, so beyond it the engine shows the
items most needing attention and keeps the rest reachable through the table.

---

## Thresholds and caps

These are the names in the code. `visualRules.ts` holds them and
`visualPlan.rules.test.ts` fails if a number here stops matching the constant beside it, so this
table cannot drift into a description of what the engine used to do.

| Constant | Value | What it governs |
|---|---|---|
| `MIN_TIMELINE_LANES` | 2 | Work items before a timeline beats a table. One lane is a date. |
| `MIN_TIMELINE_EVENTS` | 4 | Timed events before a timeline built from events is worth drawing. |
| `MIN_BAR_ROWS` | 3 | Rows sharing a number before bars beat reading the numbers. |
| `MIN_FUNNEL_STAGES` | 2 | Stages before a funnel is a funnel rather than two numbers. |
| `MIN_TIER_SEGMENTS` | 2 | Distinct autonomy tiers before a stacked tier bar carries information. |
| `MIN_PATH_STEPS` | 2 | Causally linked events before a path of steps beats a sentence. |
| `MAX_HEADLINE_TILES` | 6 | Tiles on a home screen. Nobody reads the seventh. |
| `MAX_TIMELINE_LANES` | 8 | Lanes drawn; the rest stay reachable through the table. |
| `MAX_BAR_ROWS` | 12 | Bars in one comparison. |
| `MAX_FUNNEL_STAGES` | 8 | Stages in one funnel. |
| `QUOTE_BLOCK_MIN_CHARS` | 120 | Length at which a text VALUE is quoted rather than put in a cell. |
| `MIN_KPI_ROWS` | 2 | Rows before a band of figures says more than the rows already do. |
| `MIN_KPI_SUM_ROWS` | 2 | Rows carrying an amount before that amount is worth totalling. |
| `MAX_KPI_TILES` | 4 | Figures in one band. A fifth is read as decoration. |
| `MIN_ROUTE_HOPS` | 2 | Distinct handoffs before the picture beats the roster beside it. Also the actor floor: two distinct handoffs need three actors. |
| `MAX_ROUTE_NODES` | 8 | Boxes in one route; the rest stay in the roster and the log. |

These are starting values. Tuning one is a single edit, with its test and this line attached.

---

## The visual vocabulary

These are the only pictures the engine can draw. A new one is a change to `VISUAL_KINDS` first,
which is what keeps this list complete rather than indicative.

| Kind | In words |
|---|---|
| `timeline` | One lane per work item, a now line, event marks, dashed windows for what is still open |
| `target_bar` | A value against the target or limit the spec states for it |
| `status_pills` | The spec's own enum labels and tones, counted for the headline tiles |
| `funnel` | Child rows narrowing through stages, in the order the counts narrow |
| `step_path` | A causal chain of events, with the time between steps |
| `comparison_bars` | One number compared across rows, with a limit line when one is stated |
| `matrix` | An entity joining two others, drawn rows by columns |
| `decision_cards` | What is waiting on a person, merged into one filterable view |
| `actor_summary` | Who did what: roster, counts, and actions by autonomy tier |
| `quote_block` | Long text, quoted and never charted |
| `kpi_band` | A band of figures under the screen title: how many, how much, how many are late, how long the oldest has waited |
| `route_map` | Who hands work to whom, with the volume on each arrow and what came to rest where |

---

## Detection rules

| If the spec has | Draw | Decided from |
|---|---|---|
| A primary work entity whose rows carry two or more time values | A timeline, one lane per work item | `date`, `time` or `datetime` fields with values |
| Otherwise, enough events grouped by `work_id` | A timeline, one lane per work item | `MIN_TIMELINE_EVENTS` and `MIN_TIMELINE_LANES` |
| A `meter` field, or a number with `max`, `warn` or a target | A bar against its target, value and target printed together | field type and a stated ceiling |
| An enum field | Status pills with the spec's own labels and tones, counted for the tiles | `type: enum` |
| Child rows referencing a work item, with a status whose counts narrow | A funnel, stages in narrowing order | a `ref` to the work entity plus an enum |
| Events linked by `parent_event_id` within one `work_id` | A horizontal path of steps | event causality |
| One number shared by enough rows of an entity | Horizontal bars, labeled with the value | `MIN_BAR_ROWS` |
| An entity joining two others and carrying a number | A matrix, rows by columns | two `ref` fields plus a number |
| Rows matching an action's `when` | Decision cards, merged into one filterable view | entity `actions[].when` |
| Events with actors | A who-does-what view: roster, counts, tier bar | `events[].actor` |
| A text VALUE at or over the quote length | A quoted block | the value, not the field name |
| A `private` field | Its `shown_as` text only | `type: private` |
| Any entity with enough rows, on any screen | A band of figures above the content | `MIN_KPI_ROWS`, then counted and added from those rows |
| Events whose actor changes within one `work_id` | A route: boxes per actor, an arc per handoff | `MIN_ROUTE_HOPS`, counted from the event stream |

### The band of figures asks the spec for nothing

Every other kind above is drawn because the spec STATES something: a ceiling, a tone, a
reference, a causal link. The band is the exception, and deliberately.

The producer brief already asks for ceilings, targets and units on numbers. Measured across two
real client specs on 2026-12-05, **three fields out of a hundred and forty one carried one**. An
instruction a producer follows two percent of the time is not a mechanism. So the band counts
and adds the rows that are already on the screen, which the engine can always do.

Three consequences, all intended:

- **Every figure is recountable.** Each tile prints how to arrive at it from the table on the
  same screen, and the planner refuses to emit a tile that cannot produce that line. A band is
  the one place a number appears that is in no row, so it is the one place the page has to show
  its working.
- **Tone comes from the figure, not the category.** `status_pills` colors a tile because of
  which state it counts. A band colors a tile because of what its number is: a nonzero count in
  the state the spec tones as needing attention is bad, a zero is fine, and a total has no tone,
  because a total is not good or bad.
- **`past_limit` is the one figure that rewards a producer who follows the brief.** It needs a
  stated ceiling. Where none is stated it is absent, never invented.

### A ceiling nothing reaches draws nothing

Measured on both real client demos, 6 December 2026: of 141 fields, 3 stated a ceiling, and that
was the CORRECT number. The rest are money, counters, lengths and baselines, none of which has a
limit. The producers followed the brief.

Neither demo showed a "how many are late" figure anywhere, and the ceilings were not the reason.
The rows were. Millwork states twenty minutes for a first draft and every sample quote comes in
under it, so `rowsPastLimit` counts nothing, this tile is correctly dropped, and the funnel loses
nothing at any stage. The page is a quiet morning at a system built to catch the other kind.

So the brief asks for a SAMPLE that reaches the lines the spec draws, and
`demoSpec/sampleTension.ts` reports every stated ceiling the rows never approach. It is a finding,
never a refusal: a flat sample is a weak demo, not a false one. It calls `rowsPastLimit` rather
than restating its rule, so the finding and the tile cannot disagree about a row sitting exactly
on the line.

**A full scale is exempt, and only a full scale.** A percentage capped at 100 is what the number
is drawn on, not a promise anybody can break, and the first run of this check told a real spec to
put a row over 100 percent complete. A percentage capped at 80 is a real line and still earns the
finding. Where the two cannot be told apart the check says nothing, because a quality finding that
is sometimes wrong is worse than one that is sometimes quiet.

### The route reads direction off the clock

A handoff is any point where the actor changes between two consecutive events of one work item.
Nothing here reads a role, a title or a domain word: a hub is a hub because traffic converges on
it, and an approval chain narrows because fewer items reach each rung. Both are counts.

**Which way an arrow points is set by whichever direction happened first**, which the timestamps
already say, so no spec has to declare a direction. Return traffic is counted on the same arrow
rather than drawn as a second one: an operation where work goes out for a decision and comes back
is one route, not two, and two arrows between one pair of boxes reads as two different routes.

**"Ended here" is not "stuck".** It counts work items whose last recorded event belonged to that
actor. The engine cannot tell waiting from finished, and a box accusing the final approver of
sitting on work they in fact signed would be the picture inventing a judgement out of an absence.
The page says so in those words rather than leaving the reader to assume the worse one.

**There is one floor, not two.** A route needs three actors and two handoffs, but only the second
is a rule the engine checks, because a handoff is recorded against the unordered pair and two
distinct pairs cannot exist among fewer than three actors. A separate actor floor stood in the
code until a mutation check found that breaking it changed nothing any test could see. A refused
route still reports the actor count, because that is the number a producer wants to read.

**A duration carries no tone.** "Waited 3h" is neither good nor bad until something states the
line it is measured against, and the band will not invent that line to earn a red tile.

**The primary work entity is scored, never guessed.** An entity earns a point for every event whose
`work_id` matches one of its row ids, and for every other entity that points at it through a `ref`.
That is the structural definition of "the thing the work is about" and it holds in any domain. When
nothing points anywhere the answer is null, and the timeline falls back.

---

## Guards

1. **Never invent data.** Every mark, number and label traces to a value in the spec or to
   arithmetic on spec values. No estimated or decorative values.
2. **Fall back, never blank.** Below a minimum the block renders as the table, list or fact set it
   would have replaced. Every refusal carries its cause and its fallback in the plan.
3. **Cap, and say so.** A trimmed block reports how many of how many it is showing, and the full
   set stays reachable.
4. **Never show an empty state the data contradicts.** The roster is built from `events`, not from
   a `plan.agents` list the scaffold may have left empty. This guard exists because the old engine
   printed "the plan names no agents" on a screen whose own activity log named twelve.
5. **All wording comes from the spec.** Labels, titles and enum labels. No hard-coded domain words.
6. **Same spec in, same page out.** No randomness and no clock read: "now" is the latest event time
   in the spec. A demo that renders differently on two loads cannot be reviewed.
7. **`private` is never visualized, counted or revealed**, even when a spec wrongly puts a value in
   one. The contract says those rows hold no value; the renderer does not rely on that being true.

---

## Screen composition

Every screen reads as an analysis, summary before detail.

1. **Home.** Headline and subtitle from the spec; status tiles, counts first, then up to two
   measured against a target; the primary picture (the timeline, when earned); what needs a person
   beside the funnel; the activity feed last.
2. **List.** Keep the table, replace numeric and meter cells with inline bars, then one path of
   steps per work item when it qualifies.
3. **Record detail.** Facts, the path so far, decisions on this record, the comparison of its child
   rows beside its funnel and the messages sent, then its event trace.
4. **Activity.** The feed, filterable by work item and by who acted. Each entry shows actor, tier,
   risk above low, held or failed state and side effects.
5. **Who does what.** Roster with action counts, held and failed counts, a stacked bar of actions by
   autonomy tier, decisions made by people, connections used and requirement ids cited.

Each visual carries a title naming what it shows and, where useful, one sentence of takeaway
computed from the data.

---

## Chart and design rules (phase 2 obeys these)

- One axis per chart. Never two y-scales.
- A number is never shown alone when the spec gives it a reference.
- Status colors are reserved for state and always come with an icon and a label. Series colors are
  separate. Text uses text colors.
- Direct value labels on bars; a legend whenever more than one encoding is used; hover and
  keyboard-focus tooltips; the table view of the same data stays reachable.
- Colors are CSS variables with a light and a dark set, both legible.
- Works at 380px: charts scroll inside their own container and the page never scrolls sideways.
- `prefers-reduced-motion` respected. Everything visible at load; nothing waits for a scroll.
- The DEMO banner and the "simulated" labels stay exactly as they are.

## Engine constraints that do not change

- One self-contained HTML file, inline CSS and JavaScript, no libraries, charts drawn as inline
  SVG. It is served under a nonce CSP inside a sandbox.
- `demoKitAssets/` is the source of truth; regenerate with `scripts/generateDemoKitAssets.js` so
  the drift test passes.
- Existing stored specs must render without change. Inference from shape is the default, and any
  new spec field is additive and optional.
