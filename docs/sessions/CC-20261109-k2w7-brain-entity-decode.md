# CC-20261109-k2w7 — the brain hands entity-encoded text to a plain-text email

**Date:** 2026-12-02
**Branch:** `workstream/brain-entity-decode` (off `origin/main`)
**Scope:** `backend/src/utils/textEncoding.ts`, `backend/src/services/openHouseBrain.ts`

## How it was found

Ali, 2026-12-02: Maya's nurture emails "should be generated from the brain so they are relatable
to what they are doing... they must use real data in the brain to generate the messages."

Before rebuilding anything on that instruction, production's brain was asked what is actually on
its shelves, read-only, through its own `readBrainInventory()` inside the running backend
container. Every reader answered (`unavailable: []`), so the counts are real:

| shelf | live inventory |
|---|---|
| `builder_spotlight` | 9 builders with case studies |
| `live_event` | 9 upcoming events |
| `week_ahead` | non-empty - a real checklist of this week's events |
| `community_pulse` | 4 themes |
| `ai_fact` | **0** |
| `build_prompt` | **0** |

One of the nine real event titles came back as:

```
My Boss Can&#39;t See That
```

## The defect

Nothing in the brain decodes HTML entities. Confirmed by reading every hop:

- `publicEventsService` reads the title straight out of the Eventbrite-sourced MSSQL column.
- `openHouseBrain.readUpcomingEvents` mapped it through unchanged.
- `renderWeekAhead` and `renderLiveEvents` strip TAGS from the description
  (`replace(/<[^>]+>/g, ' ')`) but never decode entities, and never touch the title at all.

This was harmless for as long as those titles only reached the portal Events page, which is HTML:
the browser decodes them for free. The brain's output now goes into Maya's **plain text** email
bodies, where nothing decodes anything, so `Can&#39;t` would arrive at a real person verbatim.

## The fix

`decodeHtmlEntities` in `utils/textEncoding.ts`, applied at `readUpcomingEvents` - the brain's
edge, not inside `publicEventsService`, because that service also feeds the portal page, which
wants the entities left alone.

It is a neighbour of `repairMojibake` because it is the same class of defect: text that is correct
in one encoding and wrong in the surface it is finally rendered in.

Three decisions worth recording:

1. **One left-to-right pass.** `&amp;#39;` decodes to the literal text `&#39;`, not to an
   apostrophe. A second pass would unwrap deliberately double-encoded text, which is how an entity
   decoder becomes an injection vector.
2. **Dashes are normalised, not decoded.** `&mdash;`, `&ndash;` and `&#8212;` become ` - `.
   Outbound copy in this repo may not contain an em or en dash, and the preflight that enforces
   that scans the body we compose - so a dash arriving inside a third-party event title would fail
   the send rather than be caught. Normalising at the decode boundary keeps the rule true for text
   we did not write.
3. **An unknown entity is left exactly as it is.** Turning `&foo;` into something else would be
   inventing content, which is the one thing the brain's whole design refuses to do.

Surrogate halves, zero, and out-of-range code points are refused rather than emitted.

## Verification

- `src/utils/__tests__/textEncoding.test.ts`: **14 passed** (6 pre-existing, 8 new), including the
  real production title as a case.
- The brain and Explorer Growth suites: **58 suites, 1,223 tests passed**, 2 suites skipped.
- **Mutation-tested, both caught:**
  - removing the em/en dash code-point overrides, so a dash decodes to the real character →
    the dash test fails.
  - decoding twice (`once(once(s))`) instead of once → the single-pass test fails.
    Control: the mutation was confirmed present in the file before the run.

## Not done, and flagged rather than fixed

- **`ai_fact` and `build_prompt` are empty shelves.** They are both in the default rotation
  (`NURTURE_ROTATION`), so two of the five configured shelves can never fire and the brain can
  only actually say three things. That is a content gap, not a code gap: `maya_brain_items` holds
  zero rows and every item needs a human approval plus either a Claim Registry id or a public
  source URL. Not something a code change should paper over.
- `EXPLORER_DRAFT_RENDER_ENABLED` is OFF in production, so no draft is being rendered today. Not
  touched: switching it on is Ali's call, and this change does not depend on it.
