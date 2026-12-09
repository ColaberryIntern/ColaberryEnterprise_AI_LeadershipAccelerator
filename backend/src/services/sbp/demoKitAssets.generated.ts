/* GENERATED FILE - DO NOT EDIT BY HAND.
 *
 * Source of truth: backend/src/services/sbp/demoKitAssets/
 * Regenerate:      node scripts/generateDemoKitAssets.js
 * Verified by:     demoKit.drift.test.ts (fails CI if this file is stale)
 *
 * Inlined rather than read at runtime because `tsc` does not copy non-TS files into dist/
 * and adding a Dockerfile COPY is ESCALATE-tier in this run's execution contract.
 */

/** `demoKitAssets/index.html` with demoVisual/*.ts inlined at its marker. */
export const DEMO_KIT_ENGINE_HTML = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Connected demo</title>
<link rel="icon" href="data:,">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=Space+Grotesk:wght@500;600;700&display=swap">
<style>
/*
 * Connected Demo engine. ONE file, no build step, no network beyond the font.
 * It renders whatever demo-spec.json describes. Nothing about any one project
 * lives in this file: to change what the demo shows, change the spec.
 * The only brand lever is --accent, which the spec sets (app.accent).
 * Layout idea: a permanent strip on top that says this is sample data, a header under it
 * carrying the app and its sections as tabs, and one working surface filling the width.
 */
:root {
  color-scheme: light;
  /*
   * COLABERRY ENTERPRISE is the default, and the accent is BLUE, not cherry.
   *
   * The enterprise design system says it in its own words, and the rule is easy to get
   * backwards: "Brand constants - logo artwork only; UI surfaces never use these directly"
   * (--brand-cherry, --brand-leaf, --brand-berry), and "Accent marks only the primary action
   * and active state." So the red belongs to the logo and #2E6A86 is the UI accent. The same
   * correction was already made to the public site in \`frontend/src/styles/enterprise-brand.css\`,
   * which existed because enterprise.colaberry.ai was painted in the career-school cherry.
   *
   * TWO AUDIENCES, TWO DEFAULTS. A student's capstone is Colaberry TRAINING and the scaffold
   * writes that cherry into \`app.accent\` itself. Everything else that reaches this engine
   * without naming a colour is a platform build, read by a client, so the fallback here is
   * Enterprise. A spec that says nothing used to be a teal nobody chose.
   *
   * It is a DEFAULT, not a lock: \`app.accent\` always wins, because a demo of a client's own
   * product may need to look like the client.
   *
   * Everything else derives from this one token, so the tabs, the links, the "ok" tones and
   * the chart series all move with it.
   */
  --accent: #2E6A86;
  --accent-ink: #FFFFFF;
  /*
   * The darkest accent-derived tone. It was the navigation rail's background until the rail
   * became tabs on 2026-11-29; a pressed filter chip is what still needs a surface this dark,
   * and the name is kept because the VALUE is the thing other code depends on.
   */
  --rail: color-mix(in srgb, var(--accent) 34%, #0A1513);
  --ground: #F4F6F5;
  --surface: #FFFFFF;
  --ink: #12211F;
  --muted: #55635F;
  --line: #DDE3E1;
  --wash: #EEF1F0;
  --ok-bg: color-mix(in srgb, var(--accent) 14%, #FFFFFF);
  --ok-ink: color-mix(in srgb, var(--accent) 78%, #000000);
  /* The enterprise ramp's own amber, so "needs a person" is the same colour here as it is in
     the portal: --amber-text #B5710A on --amber-bg #FDF4E6. */
  --att: #B5710A;
  --att-bg: #FDF4E6;
  --att-ink: #8A5608;
  --att-line: #F2D9AE;
  /* A failed or reverted action needs a tone of its own. Reusing the amber
     "attention" tone for it would make "a person must look at this" and "this
     did not happen" look identical, which is the confusion the trust standard
     exists to prevent. */
  --bad-bg: #FEF3F2;
  --bad-ink: #912018;
  --live-bg: #EEF4FF;
  --live-ink: #1F3A8A;
  --demo: #3B2A78;
  --display: "Space Grotesk", Inter, system-ui, sans-serif;
  --body: Inter, system-ui, -apple-system, "Segoe UI", sans-serif;

  /*
   * TEMPO AND STAKES. Five tokens, and every value here is the value the declaration it reaches
   * already had, so a demo that states nothing is unchanged by their existence.
   *
   * These are defined and not merely defaulted inline, for the same reason the colors are: a
   * \`var(--row-pad, 13px)\` scattered through the sheet puts the real value in fourteen places,
   * and the fourteenth is the one that gets missed.
   */
  --row-pad: 13px;    /* the vertical rhythm of a repeated row */
  --card-pad: 20px;   /* the inset of a card, a column head and the page itself */
  --stack-gap: 22px;  /* the air between stacked blocks */
  --measure: 68ch;    /* how wide prose is allowed to run */
  --motion: .12s;     /* the one transition duration this engine has */
}
* { box-sizing: border-box; }
html, body { height: 100%; }
body { margin: 0; background: var(--ground); color: var(--ink); font: 14px/1.45 var(--body); }
a { color: var(--accent); }
a:hover { color: var(--ok-ink); }
:focus-visible { outline: 3px solid var(--att); outline-offset: 2px; border-radius: 4px; }
h1, h2, h3 { font-family: var(--display); font-weight: 600; margin: 0; text-wrap: balance; }
h1 { font-size: 28px; letter-spacing: -0.02em; }
h2 { font-size: 18px; }
p { margin: 0; }

.demo-strip { background: var(--demo); color: #FFFFFF; display: flex; flex-wrap: wrap; gap: 6px 16px; align-items: center; justify-content: space-between; padding: 8px 16px; font-size: 13px; }
.demo-strip strong { letter-spacing: 0.06em; }
.demo-strip .right { display: flex; flex-wrap: wrap; gap: 6px 14px; align-items: center; }
.demo-strip a { color: #FFFFFF; }
.demo-strip button { font: inherit; color: #FFFFFF; background: transparent; border: 1px solid #B7A9E6; border-radius: 6px; min-height: 32px; padding: 0 10px; cursor: pointer; }
.demo-strip code { font-size: 12px; color: #E2DBFA; }
/* The sample's own moment, carried on every screen rather than only the home one. */
.demo-strip .as-of { font-size: 12px; color: #E2DBFA; white-space: nowrap; }

/* ------------------------------------------------------------------ the top bar
 *
 * TABS ACROSS THE TOP, not a rail down the left. Decided 2026-11-29.
 *
 * The rail spent 232px of every screen on ten links, and the widest thing on the busiest
 * screen is a table: the demo was scrolling sideways at 1100px while a quarter of the
 * window held navigation. Tabs give that width back to the work and put the sections where
 * the reference console puts them.
 *
 * THE ACCENT DID NOT CHANGE. It moved from the filled background of the active rail link to
 * the underline of the active tab, which is the one place the enterprise design system puts
 * it: "Accent marks only the primary action and active state."
 */
header.top { position: sticky; top: 0; z-index: 20; background: var(--surface); border-bottom: 1px solid var(--line); }
.top-in { max-width: 1224px; margin: 0 auto; padding: 10px 32px 0; display: flex; flex-direction: column; gap: 6px; }
.brand-row { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; }
.brand { display: flex; align-items: center; gap: 10px; color: var(--ink); text-decoration: none; font: 600 19px var(--display); }
.brand:hover { color: var(--ink); }
.brand .mark { width: 30px; height: 30px; border-radius: 8px; background: var(--accent); color: #FFFFFF; display: grid; place-items: center; font-size: 16px; font-weight: 700; }
.desc { font-size: 13px; color: var(--muted); }
/* The row reads app on the left, reader on the right, which is the order a person asks it in. */
.persona { margin-left: auto; display: flex; align-items: center; gap: 9px; font-size: 13px; color: var(--muted); }
.persona .av { width: 30px; height: 30px; border-radius: 50%; background: color-mix(in srgb, var(--accent) 16%, #FFFFFF); color: var(--accent); display: grid; place-items: center; font-weight: 700; font-size: 13px; }
.persona b { color: var(--ink); font-weight: 600; }
/* The rail carried the simulated connections in a panel of their own. On one row they are a
   list, and the hollow dot is the same "not really connected" mark it always was. */
.conn-line { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; font-size: 12px; color: var(--muted); }
.conn-line i { width: 7px; height: 7px; border-radius: 50%; border: 2px solid var(--muted); }

/*
 * WRAPS, it does not scroll. Ten tabs need about 1,486px and the header is 1,160px, so a strip
 * that scrolled hid three of them off the right edge at EVERY width, including 1920. A reader
 * cannot choose a section they cannot see, and a horizontal scrollbar is not a menu.
 */
nav.tabs { display: flex; flex-wrap: wrap; gap: 2px 0; }
/* A group was a heading in the rail. On one row a heading would read as another tab, so the
   grouping the spec states survives as a hairline between clusters instead of as words. */
/* Wraps too. Wrapping only the STRIP lets groups fall onto new lines while a single group of
   six tabs stays one 624px row, which at 390px pushed the whole page sideways. */
.nav-group { display: flex; flex-wrap: wrap; gap: 2px; min-width: 0; }
.nav-group + .nav-group { margin-left: 10px; padding-left: 10px; border-left: 1px solid var(--line); }
.nav a { display: flex; align-items: center; gap: 6px; min-height: 44px; padding: 0 12px; color: var(--muted); text-decoration: none; font-weight: 500; white-space: nowrap; border-bottom: 3px solid transparent; }
.nav a:hover { color: var(--ink); }
.nav a[aria-current="page"] { color: var(--ink); border-bottom-color: var(--accent); font-weight: 600; }
.nav .badge { min-width: 22px; padding: 1px 7px; border-radius: 11px; background: #FFD9A8; color: #5A2A03; font-size: 12px; font-weight: 700; text-align: center; }
.nav .count { font-size: 12px; color: var(--muted); }

main { padding: 28px 32px 48px; }
.page { max-width: 1160px; margin: 0 auto; display: flex; flex-direction: column; gap: var(--stack-gap); }
.head { display: flex; flex-wrap: wrap; gap: 14px; align-items: flex-end; justify-content: space-between; }
.head p, .lede { color: var(--muted); max-width: var(--measure); }
.crumbs { display: flex; flex-wrap: wrap; gap: 8px; color: var(--muted); }
.crumbs a { font-weight: 600; }
.from { font-size: 12px; color: var(--muted); }

.card { background: var(--surface); border: 1px solid var(--line); border-radius: 12px; }
.card.pad { padding: var(--card-pad); display: flex; flex-direction: column; gap: 14px; }
.card.att { border-color: var(--att-line); }
/*
 * THE COVER. Every value here is a token, which is the point rather than tidiness: this is the
 * first thing a reader sees, so if it were hard-coded it would be the one part of the page that
 * looked the same in every demo, which is the complaint the whole design ladder exists to answer.
 * In a wallboard it is airy and in a ledger it is tight, because \`--card-pad\` and \`--measure\`
 * differ by room, and the rule above it takes the trade's accent.
 */
.cover { border-top: 3px solid var(--accent); }
.cover p { color: var(--ink); max-width: var(--measure); font-size: 17px; line-height: 1.55; }
.cover .beats { display: flex; flex-wrap: wrap; gap: 8px; }
.cover .beat { color: var(--muted); font-size: 12px; letter-spacing: .06em; text-transform: uppercase; }
.cover .beat + .beat::before { content: ""; display: inline-block; width: 4px; height: 4px; border-radius: 50%; background: var(--line); margin-right: 8px; vertical-align: middle; }
.card-head { display: flex; flex-wrap: wrap; gap: 10px; align-items: center; justify-content: space-between; padding: 16px var(--card-pad); border-bottom: 1px solid var(--line); }
.card-head a { font-weight: 600; min-height: 44px; display: inline-flex; align-items: center; }
.cols { display: flex; flex-wrap: wrap; gap: var(--stack-gap); align-items: flex-start; }
.cols > .wide { flex: 2 1 560px; min-width: 0; display: flex; flex-direction: column; gap: var(--stack-gap); }
/*
 * 340, not 300. The activity column carries a title, a reason and a row of chips per entry, and
 * at 300px every entry wrapped to six or seven lines: seven actions filled a screen and a half,
 * which is a list nobody scans. Forty pixels takes most entries back to three or four lines.
 */
.cols > .narrow { flex: 1 1 340px; min-width: 0; display: flex; flex-direction: column; gap: var(--stack-gap); }
/*
 * 180, raised back from 165 when the rail became tabs on 2026-11-29.
 *
 * 165 was the number that fit five tiles BESIDE a 232px rail. Taking the rail away gave the row
 * 1,160px, and \`auto-fit\` spends new width on MORE columns before it spends it on wider ones:
 * seven fitted at 165, every tile came out narrower than before, and the visual audit caught a
 * clipped tile label on the home screen. 180 caps the row at six across in 1,160px, which is
 * what the reference fits, and leaves five tiles 222px each.
 */
.route { padding: 16px 18px 14px; }
/*
 * A FLOOR, then scroll. Eight equal columns across a page is about 150px each, and a real agent
 * name ("Pay Application Verifier") does not fit that without breaking inside words. Below the
 * floor the rail scrolls sideways, which keeps every name readable; squeezing keeps them all
 * visible and none of them legible.
 */
.route .rail { display: flex; gap: 10px; align-items: stretch; overflow-x: auto;
  padding-bottom: 2px; }
.route .rnode { flex: 1 0 128px; min-width: 128px; background: var(--surface); border: 1px solid var(--line);
  border-top: 3px solid var(--line); border-radius: 10px; padding: 10px 12px; }
.route .rnode.agent { border-top-color: var(--accent); }
.route .rnode.human { border-top-color: var(--att); }
/*
 * \`rname\`, not \`who\`. \`.who\` is already this engine's Person / Agent PILL: uppercase, bordered,
 * letterspaced and sized for two words. Reusing the name put a box around every actor, shouted
 * their names, and broke them mid-word ("PERCENTAG / E CALCULATO / R"). A class name is an
 * interface in a single-file engine, and this one was taken.
 */
.route .rnode .rname { display: block; font-size: 13px; font-weight: 600; line-height: 1.3;
  hyphens: auto; }
.route .rnode .kindtag { display: inline-block; margin-bottom: 5px; font: 600 9.5px/1 var(--mono, ui-monospace, monospace);
  letter-spacing: .07em; text-transform: uppercase; color: var(--muted); }
.route .rnode .rest { display: block; margin-top: 6px; font-size: 11.5px; color: var(--muted); }
.route .rnode .rest b { color: var(--ink); font-variant-numeric: tabular-nums; }
.route svg { display: block; width: 100%; height: auto; margin-top: 2px; }
.route svg .arc { fill: none; stroke: var(--accent); opacity: .55; }
.route svg .arclabel { font: 600 11px/1 var(--mono, ui-monospace, monospace); fill: var(--ink);
  text-anchor: middle; }
.route svg .arcback { font: 400 10px/1 var(--mono, ui-monospace, monospace); fill: var(--muted);
  text-anchor: middle; }
.route .rlegend { margin-top: 10px; font-size: 11.5px; color: var(--muted); }
.kpis { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(190px, 100%), 1fr)); gap: 12px; margin: 0 0 var(--stack-gap); }
.kpi { padding: 14px 16px; border-radius: 12px; background: var(--surface); border: 1px solid var(--line); border-left-width: 4px; border-left-color: var(--line); }
.kpi .n { display: block; font: 600 30px/1.1 var(--display); font-variant-numeric: tabular-nums; color: var(--ink); }
.kpi .n small { font: inherit; font-size: 17px; color: var(--muted); }
.kpi strong { display: block; margin-top: 6px; font-size: 13px; }
.kpi .recount { display: block; margin-top: 2px; font-size: 11.5px; line-height: 1.45; color: var(--muted); }
.kpi.t-att { border-left-color: var(--att); }
.kpi.t-ok { border-left-color: var(--ok-ink); }
.kpi.t-bad { border-left-color: var(--bad-ink); }
.kpi.t-bad .n { color: var(--bad-ink); }
.tiles { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(180px, 100%), 1fr)); gap: 12px; }
.tile { display: flex; align-items: center; gap: 14px; padding: 16px 18px; border-radius: 12px; background: var(--surface); border: 1px solid var(--line); color: var(--ink); text-decoration: none; }
.tile:hover { border-color: var(--accent); color: var(--ink); }
.tile .n { font: 600 34px/1 var(--display); font-variant-numeric: tabular-nums; }
.tile span span { color: var(--muted); display: block; }
.tile.att { background: var(--att-bg); border-color: var(--att-line); color: var(--att-ink); }
.tile.att span span { color: var(--att-ink); }
/*
 * THE BOARD: work in the stages it moves through.
 *
 * The first archetype that is not a table. A staged business reads as "where is everything
 * stuck", and a table of a status column cannot answer that: a reader has to sort it, count it
 * and hold the stages in their head. Columns answer it at a glance.
 *
 * It WRAPS rather than scrolls, like everything else here. Six stages on a phone become two
 * rows of three, not a sideways scrollbar, because a stage off the right edge is a stage
 * nobody looks at. \`minmax(min(200px, 100%), 1fr)\` is the same floor the tiles use, dropped to
 * 200 because a card needs less width than a number and a label do.
 */
.cases { display: flex; flex-wrap: wrap; gap: 8px; margin: 0 0 14px; }
.cases a { display: inline-block; padding: 5px 11px; border: 1px solid var(--line); border-radius: 14px; background: var(--surface); color: var(--ink); text-decoration: none; font-size: 13px; font-weight: 600; }
.cases a:hover { border-color: var(--accent); }
.cases a.on { background: var(--ok-bg); border-color: var(--accent); color: var(--ok-ink); }
.money { font-variant-numeric: tabular-nums; white-space: nowrap; }
.place { white-space: nowrap; overflow-wrap: anywhere; }
.board { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(200px, 100%), 1fr)); gap: 12px; align-items: start; }
.bcol { background: var(--surface); border: 1px solid var(--line); border-radius: 12px; padding: 12px; min-width: 0; }
.bcol > h3 { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; margin: 0 0 10px; font: 600 13px/1.3 var(--display); text-transform: uppercase; letter-spacing: .04em; color: var(--muted); }
.bcol > h3 .n { font: 600 15px/1 var(--display); font-variant-numeric: tabular-nums; color: var(--ink); }
.bcol.att { border-color: var(--att-line); background: var(--att-bg); }
.bcol.att > h3, .bcol.att > h3 .n { color: var(--att-ink); }
.bcard { display: block; background: var(--bg); border: 1px solid var(--line); border-left: 3px solid var(--line); border-radius: 8px; padding: 9px 11px; margin-bottom: 8px; color: var(--ink); text-decoration: none; overflow-wrap: anywhere; }
.bcard:last-child { margin-bottom: 0; }
.bcard:hover { border-color: var(--accent); border-left-color: var(--accent); }
.bcard strong { display: block; font-weight: 600; font-size: 14px; }
.bcard .f { display: block; color: var(--muted); font-size: 12.5px; margin-top: 2px; }
.bcard.ok { border-left-color: var(--ok-line, var(--accent)); }
.bcard.att { border-left-color: var(--att-line); }
.bcol .empty { padding: 10px 2px; font-size: 13px; }
/*
 * A COLOURED EDGE, not a coloured tile.
 *
 * Six tiles in a row are six numbers, and a reader scanning them needs to know which one is the
 * problem before reading any of it. A tinted background says so but costs the number its
 * contrast; a 4px edge says the same thing and leaves the tile alone. The tone comes from the
 * spec's own \`tones\`, so a state is never one colour here and another in its pill.
 */
.tile { border-left-width: 4px; }
.tile.t-att { border-left-color: var(--att); }
.tile.t-ok { border-left-color: var(--ok-ink); }
.tile.t-bad { border-left-color: var(--bad-ink); }

.pill { display: inline-block; padding: 3px 10px; border-radius: 12px; background: var(--wash); color: #3D4A47; font-size: 12px; font-weight: 600; white-space: nowrap; }
.pill.ok { background: var(--ok-bg); color: var(--ok-ink); }
.pill.attention { background: var(--att-bg); color: var(--att-ink); }
.pill.strong { background: var(--ink); color: #FFFFFF; }
.who { display: inline-flex; align-items: center; gap: 6px; padding: 2px 8px; border-radius: 6px; font-size: 11px; font-weight: 700; letter-spacing: 0.04em; text-transform: uppercase; border: 1px solid var(--line); color: #3D4A47; background: var(--surface); }
.who.human { border-color: var(--att-line); color: var(--att-ink); background: var(--att-bg); }

.scroll { overflow-x: auto; }
table { width: 100%; min-width: 560px; border-collapse: collapse; text-align: left; }
th { padding: 10px 12px; font-size: 12px; font-weight: 600; color: #3D4A47; background: var(--ground); white-space: nowrap; }
/*
 * \`overflow-wrap: anywhere\`, and it is here for a width rather than for looks.
 *
 * A table is never narrower than its longest unbreakable run, and a cell like
 * "8:30 AM CST-2:30 PM CST" is one such run. Four columns of them wanted 746px inside a 702px
 * card on a tablet, which is the last place anything scrolled sideways. \`anywhere\` is the one
 * value that counts toward MIN-CONTENT, so the table can shrink to the room it has; \`break-word\`
 * looks the same and would not have moved it. On a wide screen nothing breaks, because nothing
 * has to.
 */
td { padding: var(--row-pad) 12px; border-top: 1px solid var(--line); vertical-align: middle; overflow-wrap: anywhere; }
/*
 * A column heading holds its words on one line, which is right until the table has to fit a
 * tablet: "Coverage status" and "Latest update" then set a floor the cells underneath can no
 * longer get below, and the table goes back to scrolling. Between the phone breakpoint, where
 * rows stack instead, and a width where it all fits anyway, a heading wraps.
 */
@media (max-width: 900px) {
  th { white-space: normal; }
  /* Four columns of 12px sides are 96px of a 634px card. Eight buys back the last of what a
     four column table needed and a tablet did not have. */
  th, td { padding-left: 8px; padding-right: 8px; }
  /* A status pill keeps its words together so a state is never read as two. In a table column
     on a small screen that is a floor the column cannot go below, and the last sixteen pixels
     of sideways scroll were exactly that. A wrapped pill still reads as one pill. */
  td .pill { white-space: normal; }
}
th:first-child, td:first-child { padding-left: var(--card-pad); }
th:last-child, td:last-child { padding-right: var(--card-pad); }
/*
 * NOT nowrap, and that one word was costing the last column on a laptop.
 *
 * A composed title ("Mosswick Dental · 8:30 AM CST-2:30 PM CST") held the first column open at
 * 392px, which put the table 18px past its wrapper at 1280 and 198px past it at 1100. The
 * wrapper scrolls, so nothing was lost, but a column cut down the middle reads as broken, and
 * this is the screen a client is shown first. Wrapping it costs a second line on three rows.
 */
td.title { font-weight: 600; }
td.title a { display: inline-flex; align-items: center; min-height: 32px; }
.num { font-variant-numeric: tabular-nums; }
.meter { display: flex; align-items: center; gap: 10px; white-space: nowrap; font-variant-numeric: tabular-nums; }
.meter .track { width: 110px; height: 8px; border-radius: 4px; background: var(--wash); }
.meter .fill { height: 8px; border-radius: 4px; background: var(--accent); }
.meter.over .fill { background: var(--att); }
.private { display: inline-flex; align-items: center; gap: 6px; color: var(--muted); }
.empty { padding: 18px var(--card-pad); color: var(--muted); }

.chips { display: flex; flex-wrap: wrap; gap: 8px; }
.chip { min-height: 44px; padding: 0 16px; border: 1px solid #C5CECB; border-radius: 22px; background: var(--surface); color: var(--ink); font: 500 14px var(--body); cursor: pointer; }
.chip[aria-pressed="true"] { background: var(--rail); border-color: var(--rail); color: #FFFFFF; font-weight: 600; }
.btn { min-height: 44px; padding: 0 18px; border-radius: 8px; border: 1px solid #C5CECB; background: var(--surface); color: var(--ink); font: 600 14px var(--body); cursor: pointer; }
.btn.primary { background: var(--accent); border-color: var(--accent); color: var(--accent-ink); }
.btn:hover { filter: brightness(0.96); }
.actions { display: flex; flex-wrap: wrap; gap: 10px; align-items: center; }
dl.facts { margin: 0; display: grid; grid-template-columns: max-content 1fr; gap: 10px 16px; }
dl.facts dt { color: var(--muted); }
dl.facts dd { margin: 0; min-width: 0; }

.feed { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 16px; }
.feed li { display: flex; gap: 12px; }
.feed time { flex: 0 0 62px; font-size: 12px; color: var(--muted); padding-top: 2px; font-variant-numeric: tabular-nums; }
.feed .meta { display: flex; flex-wrap: wrap; gap: 6px 8px; align-items: center; margin-top: 4px; font-size: 12px; color: var(--muted); }
/* The trace reads as one thread: a rail down the times, a dot per action, and under each line
 * the one sentence saying why it happened. */
.feed.trace li { position: relative; padding-left: 2px; }
.feed.trace li::before { content: ""; position: absolute; left: 68px; top: 16px; bottom: -16px; width: 1px; background: var(--line); }
.feed.trace li:last-child::before { display: none; }
.feed.trace li::after { content: ""; position: absolute; left: 64px; top: 4px; width: 9px; height: 9px; border-radius: 50%; background: var(--surface); border: 2px solid var(--line); }
.feed.trace li.held::after { border-color: var(--att); background: var(--att); }
.feed.trace li.bad::after { border-color: var(--bad-ink); }
.feed.trace > li { padding-left: 24px; }
.feed.trace time { flex: 0 0 48px; }
/* A reason is prose, so it gets a measure. Without one it ran the full width of the page the
   moment the rail stopped taking 232px of it, and a 1,100px line is not read, it is skipped. */
.feed.trace .why { margin: 3px 0 0; max-width: 76ch; font-size: 12.5px; color: var(--muted); line-height: 1.45; }
.chip { display: inline-block; padding: 1px 7px; border-radius: 5px; border: 1px solid var(--line); font-size: 11px; color: var(--muted); background: var(--surface); }
.chip.hold { border-color: var(--att); color: var(--att); }
.chip.bad { border-color: var(--bad-ink); color: var(--bad-ink); }

.split { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(320px, 100%), 1fr)); gap: var(--stack-gap); align-items: start; }
.stack { display: flex; flex-direction: column; gap: 12px; }
.agent { padding: 16px 18px; display: flex; flex-direction: column; gap: 8px; }
.agent h3 { font-size: 15px; }
.agent .row { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; justify-content: space-between; }
.agent small { color: var(--muted); font-size: 12px; }
.note { font-size: 12px; color: var(--muted); }
.toast { position: fixed; left: 50%; bottom: 20px; transform: translateX(-50%); max-width: min(560px, calc(100% - 32px)); background: var(--ink); color: #FFFFFF; padding: 12px 16px; border-radius: 10px; box-shadow: 0 6px 24px rgba(0,0,0,.25); }
.toast:empty { display: none; }
/* ---- trust timeline -----------------------------------------------------
 * One row per action, from the spec's \`events\` array. Every row answers,
 * without a click: who acted, which human owns it, what state the action is
 * actually in, how much autonomy it had, whether a person approved it, what
 * evidence backs it, and whether it can be undone.
 * The status pill is the load-bearing part. An action that failed must never
 * read as one that worked, so failed and reverted get their own tone rather
 * than sharing amber with "waiting on a person".
 */
.tl { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; }
.tl > li { display: grid; grid-template-columns: 78px minmax(0, 1fr); gap: 0 14px; padding: 16px 0; border-top: 1px solid var(--line); }
.tl > li:first-child { border-top: 0; padding-top: 0; }
.tl time { font-size: 12px; color: var(--muted); font-variant-numeric: tabular-nums; padding-top: 3px; }
.tl .what { display: flex; flex-wrap: wrap; gap: 8px; align-items: baseline; }
/* The longest tier label ("A3 · acted alone, a person can undo it") is wider than a 320px
   screen's timeline column; let it wrap between words instead of spilling out (v12). */
.tl .what .pill { white-space: normal; max-width: 100%; }
.tl .what b { font-size: 14px; font-weight: 600; }
.tl .why { margin-top: 6px; max-width: 76ch; color: var(--muted); }
/* \`.actor\`, NOT \`.who\`: \`.who\` is already the engine's uppercase bordered agent/person badge
   (see above). Reusing the name inherited its text-transform and weight, so every actor line
   rendered as a shouting all-caps bar that outcompeted the status pill it sits under. A
   collision patched with more overrides is a collision waiting to come back. */
.tl .actor { margin-top: 8px; display: flex; flex-wrap: wrap; gap: 6px 10px; align-items: center; font-size: 12px; color: var(--muted); }
.tl .actor b { color: var(--ink); font-weight: 600; }
.tl .refs { margin-top: 8px; display: flex; flex-wrap: wrap; gap: 6px 8px; font-size: 12px; color: var(--muted); align-items: center; }
.tl .refs code { background: var(--wash); border-radius: 4px; padding: 1px 6px; font-size: 11px; overflow-wrap: anywhere; }
/* Evidence references are one unbroken token ("agency_message/northwindagency…"); at 320px v13's
   pushed the Trust screen into a sideways scroll. They may break anywhere. */
.tl .unverified { color: var(--att-ink); font-weight: 600; }
.pill.danger { background: var(--bad-bg); color: var(--bad-ink); }
.pill.live { background: var(--live-bg); color: var(--live-ink); }
.pill.faded { background: var(--wash); color: var(--muted); }
.pill.tier { background: var(--surface); border: 1px solid var(--line); color: var(--ink); }
.err { margin: 40px auto; max-width: 640px; padding: 20px; background: var(--att-bg); color: var(--att-ink); border: 1px solid var(--att-line); border-radius: 12px; }
@media (max-width: 640px) {
  main { padding: var(--card-pad) 16px 40px; }
  .top-in { padding: 10px 16px 0; }
  /* Phone: the tab strip wraps onto as many lines as it needs rather than folding away or
     scrolling. Both of those hide sections, and a reader cannot choose what they cannot see. */
  .nav-group + .nav-group { margin-left: 6px; padding-left: 6px; }
  .nav a { padding: 0 10px; }
  /* The descriptor repeats what the banner above already says the app is. */
  .desc { display: none; }
  .persona { margin-left: 0; }
  /* The phone rules for the VISUAL LAYER are not here. That stylesheet is declared after this
     block, so a rule written here loses to its own base rule at every width. See the second
     640px block at the end of this stylesheet. */
  /* Phone: each row is a card of label and value, so nothing scrolls sideways. */
  .scroll { overflow-x: visible; }
  /* Blocks, not table layout: a table sizes itself to its widest cell and pushes past the screen. */
  table, tbody { display: block; width: 100%; min-width: 0; }
  thead { display: none; }
  tbody tr { display: block; padding: 10px 0; border-top: 1px solid var(--line); }
  tbody tr:first-child { border-top: 0; }
  td { display: flex; justify-content: space-between; align-items: baseline; gap: 12px; padding: 5px 16px; border-top: 0; text-align: right; overflow-wrap: anywhere; }
  td::before { content: attr(data-label); flex: 0 1 auto; max-width: 45%; color: var(--muted); font-size: 12px; font-weight: 600; text-align: left; }
  td.title { display: block; text-align: left; font-weight: 600; white-space: normal; }
  td.title::before { content: none; }
  /* Phone: a fact's label sits above its value, so a long label cannot push the value off screen. */
  dl.facts { grid-template-columns: minmax(0, 1fr); gap: 2px 0; }
  dl.facts dd { margin-bottom: 10px; overflow-wrap: anywhere; }
}
/*
 * The engine's only transition, and the only place \`--motion\` reaches.
 *
 * It stays inside \`prefers-reduced-motion: no-preference\`, which is the point worth stating: the
 * media query is in the stylesheet and no token value can reach past it, so a spec can choose how
 * slowly this engine moves but cannot force motion on a reader who asked for none. A ledger
 * setting \`0s\` and a reader setting reduced-motion agree; a wallboard setting \`.20s\` and the same
 * reader do not, and the reader wins.
 */
@media (prefers-reduced-motion: no-preference) { .tile, .nav a, .btn { transition: background-color var(--motion), border-color var(--motion); } }

/* ---------------------------------------------------------------- the visual layer
 *
 * Series colours are SEPARATE from status colours on purpose: a bar coloured like a warning
 * teaches the reader that length means danger. Status keeps the amber and red tones and always
 * carries a word as well, so the meaning survives a colour-blind reader and a greyscale print.
 */
:root {
  --series: color-mix(in srgb, var(--accent) 72%, #2F6FB5);
  --series-soft: color-mix(in srgb, var(--accent) 18%, #FFFFFF);
  --grid: color-mix(in srgb, var(--line) 70%, #FFFFFF);
  --now: #B45309;
  --chart-ink: var(--ink);
  --chart-muted: var(--muted);
}
/* The business's own design, or nothing at all. Why it sits HERE: DEMO_DESIGN_SLOT, demoRender.ts. */
/* __DEMO_DESIGN__ */
.chart { padding: 16px 18px 14px; }
.chart-head { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 10px; margin: 0 0 10px; }
.chart-head h3 { font: 600 15px/1.3 var(--display); margin: 0; letter-spacing: -.01em; }
.chart-head p { margin: 0; color: var(--chart-muted); font-size: 12.5px; }
/* Charts scroll inside their own box so the PAGE never scrolls sideways at 380px. */
.scroller { overflow-x: auto; overflow-y: hidden; -webkit-overflow-scrolling: touch; }
.scroller > svg { display: block; width: 100%; min-width: 520px; height: auto; }
.cap-note { margin: 8px 0 0; font-size: 12px; color: var(--chart-muted); }

/* timeline */
/* The lane's own line: its name, the span in words, and what it amounts to at the right end. */
.lane-label { font: 12.5px var(--body); fill: var(--chart-ink); }
.lane-name { font-weight: 600; }
.lane-sub { fill: var(--chart-muted); font-weight: 400; }
.lane-note { font: 11.5px var(--body); fill: var(--chart-muted); }
/* A filled bar with its own outline, not a rod: an outline gives the ends a position even where
 * the fill is pale, which is what lets two bars of different lengths be compared at a glance. */
.lane .bar { fill: var(--series); fill-opacity: .3; stroke: var(--series); stroke-width: 1.5; }
.lane.ok .bar { fill: var(--ok-ink); stroke: var(--ok-ink); }
.lane.att .bar { fill: var(--att); stroke: var(--att); }
/*
 * A failure does NOT recolour the bar.
 *
 * The bar carries the work's own state and the mark carries what happened to one action, and
 * when both used red a filled shift that had one failed text message was drawn as a failure.
 * One fact, one channel: the ringed mark says an action failed, the bar says where the work got
 * to.
 */
.mk circle { fill: var(--surface); stroke: var(--chart-ink); stroke-width: 2; }
/* A step taken by a PERSON is solid. It is the one thing on this chart a client is looking for. */
.mk.human circle { fill: var(--series); stroke: var(--series); }
.mk.bad circle { stroke: var(--bad-ink); stroke-width: 2.5; }
.mk.human text { fill: var(--surface); }
.mk text { font: 600 10px var(--body); fill: var(--chart-ink); text-anchor: middle; }
/* The waiting period: solid while it still ran, dashed for the part that is past. */
.win line { stroke: var(--chart-muted); stroke-width: 4; stroke-linecap: round; }
.win .rest { stroke-dasharray: 2 6; }
.win text { font: 10.5px var(--body); fill: var(--chart-muted); }
.lg-win { width: 22px; height: 4px; border-radius: 2px; background: var(--chart-muted); }
.flag line { stroke: var(--chart-ink); stroke-width: 1.5; }
.flag path { fill: var(--chart-ink); }
.flag text { font: 10.5px var(--body); fill: var(--chart-muted); }
.tick line { stroke: var(--grid); stroke-width: 1; }
.tick.minor line { stroke-dasharray: 2 5; }
.tick text { font: 10px var(--body); fill: var(--chart-muted); }
/* The legend names every glyph the chart drew, and only those. */
.legend { display: flex; flex-wrap: wrap; gap: 6px 18px; margin: 10px 2px 0; font-size: 11.5px; color: var(--chart-muted); }
.lg { display: inline-flex; align-items: center; gap: 7px; }
.lg i { display: inline-block; }
.lg-bar { width: 22px; height: 9px; border-radius: 5px; background: var(--series); opacity: .45; border: 1px solid var(--series); }
.lg-mk { width: 11px; height: 11px; border-radius: 50%; background: var(--surface); border: 2px solid var(--chart-ink); }
.lg-mk.human { background: var(--series); border-color: var(--series); }
.lg-mk.bad { border-color: var(--bad-ink); }
.lg-flag { width: 0; height: 0; border-left: 7px solid var(--chart-ink); border-top: 4px solid transparent; border-bottom: 4px solid transparent; }
.nowline line { stroke: var(--now); stroke-width: 1.5; }
.nowline text { font: 600 10px var(--body); fill: var(--now); }

/* a value against its target */
/* 120, not 150: two meters in one table were 60px of the overflow, and the bar is still
 * readable at 48. The floor stays, because a bar thinner than that is a dash, not a measure. */
.vbar { display: flex; align-items: center; gap: 8px; min-width: 120px; }
.vbar .track { position: relative; flex: 1; min-width: 48px; height: 7px; border-radius: 4px; background: var(--wash); overflow: visible; }
.vbar .fill { height: 100%; border-radius: 4px; background: var(--series); }
.vbar.warn .fill { background: var(--att); }
.vbar.over .fill { background: var(--bad-ink); }
.vbar .limit { position: absolute; top: -3px; width: 2px; height: 13px; background: var(--chart-ink); opacity: .55; }
.vbar .val { font-size: 12px; white-space: nowrap; color: var(--chart-ink); }
.vbar .of { color: var(--chart-muted); }
.vbar .flag { margin-left: 4px; font-size: 10.5px; text-transform: uppercase; letter-spacing: .04em; color: var(--bad-ink); }

/* comparison bars */
.limit-key { display: inline-flex; align-items: center; gap: 6px; font-size: 12px; color: var(--chart-muted); margin-bottom: 8px; }
.limit-key i { width: 2px; height: 12px; background: var(--chart-ink); opacity: .55; }
.bars { display: grid; gap: 6px; }
.brow { display: grid; grid-template-columns: minmax(90px, 30%) 1fr auto; align-items: center; gap: 10px; text-decoration: none; color: inherit; }
.brow .lbl { font-size: 12.5px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.brow .track { height: 14px; border-radius: 4px; background: var(--wash); }
.brow .fill { display: block; height: 100%; border-radius: 4px; background: var(--series); }
.brow.over .fill { background: var(--att); }
.brow .val { font-size: 12.5px; font-variant-numeric: tabular-nums; color: var(--chart-ink); }
.brow:hover .track { outline: 2px solid var(--series-soft); }

/* funnel */
.funnel { display: grid; gap: 6px; }
/* One group per work item: which shift is losing people, not that some shift is. */
.fgroup { padding: 14px 16px; border-top: 1px solid var(--line); }
.fgroup:first-of-type { border-top: 0; padding-top: 4px; }
.fhead { display: flex; align-items: center; gap: 10px; margin-bottom: 8px; font-weight: 600; font-size: 13.5px; }
.fgroup .note { margin: 8px 0 0; font-size: 12px; color: var(--muted); }
.stage { display: grid; grid-template-columns: minmax(80px, 28%) 1fr auto; align-items: center; gap: 10px; }
.stage .lbl { font-size: 12.5px; }
.stage .track { height: 16px; border-radius: 4px; background: var(--wash); }
.stage .fill { height: 100%; border-radius: 4px; background: var(--series); opacity: .85; }
.stage .val { font-size: 12.5px; font-variant-numeric: tabular-nums; }

/* path of steps */
.steps-row { display: flex; align-items: flex-start; gap: 10px; padding: 6px 0; }
.steps-key { font: 600 11px var(--body); color: var(--chart-muted); min-width: 56px; padding-top: 7px; }
/*
 * WRAPS, it does not scroll. A work item with nine steps ran about 3,000px inside a 1,122px
 * card, so two thirds of the path was off the right edge behind a scrollbar nobody drags. The
 * arrow between steps already says which way to read, and it keeps saying it on the next line.
 */
.steps { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; min-width: 0; }
.step { display: inline-flex; flex-direction: column; border: 1px solid var(--line); border-radius: 8px; padding: 5px 9px; background: var(--surface); white-space: nowrap; }
.step b { font-size: 12px; font-weight: 600; }
.step small { font-size: 10.5px; color: var(--chart-muted); }
.step.failed { border-color: var(--bad-ink); background: var(--bad-bg); }
.step.executing { border-color: var(--att-line); background: var(--att-bg); }
.gap { font-size: 10.5px; color: var(--chart-muted); white-space: nowrap; }

/* decisions */
.dcards { display: grid; gap: 10px; }
.dcard { border: 1px solid var(--line); border-radius: 10px; padding: 12px 14px; background: var(--surface); }
.dhead { display: flex; align-items: baseline; justify-content: space-between; gap: 10px; flex-wrap: wrap; }
.dhead h3 { font: 600 14px/1.3 var(--display); margin: 0 0 6px; }
.dcard .facts { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 6px 14px; margin: 6px 0 10px; }
.dcard .fact dt { font-size: 11px; color: var(--chart-muted); margin: 0; }
.dcard .fact dd { font-size: 12.5px; margin: 0; }
.dact { display: flex; gap: 8px; flex-wrap: wrap; }

/* matrix */
table.matrix { border-collapse: collapse; font-size: 12.5px; min-width: 420px; }
table.matrix th, table.matrix td { border: 1px solid var(--line); padding: 6px 10px; text-align: left; }
table.matrix th { background: var(--wash); font-weight: 600; }
table.matrix td { font-variant-numeric: tabular-nums; }

/* quoted text */
.quote { margin: 0 0 10px; }
.quote figcaption { font-size: 11px; color: var(--chart-muted); margin-bottom: 4px; }
.quote blockquote { margin: 0; border-left: 3px solid var(--line); padding: 6px 0 6px 12px; font-size: 13px; }

/* who did what */
.tierbar { display: flex; height: 18px; border-radius: 5px; overflow: hidden; margin-bottom: 10px; }
.tierbar .seg { display: flex; align-items: center; justify-content: center; background: var(--series); opacity: .9; }
.tierbar .seg + .seg { margin-left: 2px; }
.tierbar .seg b { font: 600 10px var(--body); color: #fff; }
.tierbar .tA0 { opacity: .35; } .tierbar .tA1 { opacity: .5; } .tierbar .tA2 { opacity: .68; }
.tierbar .tA3 { opacity: .84; } .tierbar .tA4 { opacity: 1; }
.actors { display: grid; gap: 6px; }
.actor { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; font-size: 12.5px; }
.actor .n { color: var(--chart-muted); }
.chip-s { font-size: 11px; border-radius: 999px; padding: 1px 8px; background: var(--wash); }
.chip-s.att { background: var(--att-bg); color: var(--att-ink); }
.chip-s.bad { background: var(--bad-bg); color: var(--bad-ink); }

@media (max-width: 420px) {
  .brow, .stage { grid-template-columns: 1fr auto; }
  .brow .lbl, .stage .lbl { grid-column: 1 / -1; }
  .chart { padding: 14px; }
}

/*
 * Dark, defined once over the same variables the light theme uses, so every surface and every
 * chart moves together. The rail is already accent-derived and dark in both.
 */
@media (prefers-color-scheme: dark) {
  :root {
    color-scheme: dark;
    --ground: #0D1413; --surface: #141D1B; --ink: #E8EFED; --muted: #9FB2AE;
    --line: #26332F; --wash: #1B2522;
    --ok-bg: color-mix(in srgb, var(--accent) 26%, #0D1413);
    --ok-ink: color-mix(in srgb, var(--accent) 40%, #FFFFFF);
    --att: #E59A3C; --att-bg: #2B1F0E; --att-ink: #F3C98B; --att-line: #4A361A;
    --bad-bg: #2A1414; --bad-ink: #F2A6A0;
    --live-bg: #121C33; --live-ink: #AFC4F5;
    --grid: #223029; --now: #E59A3C;
    --series: color-mix(in srgb, var(--accent) 52%, #7FB2E8);
    --series-soft: color-mix(in srgb, var(--accent) 30%, #0D1413);
  }
  .step { background: var(--surface); }
  .tierbar .seg b { color: #0D1413; }
}

/*
 * THE SECOND PHONE BLOCK, and the reason there are two.
 *
 * The first one sits above the visual layer's stylesheet. A phone rule written there for
 * anything in the visual layer has the SAME specificity as the base rule that follows it, so
 * the base rule wins, at every width, silently. \`.step { white-space: nowrap }\` beat a phone
 * override by 137 lines and the only symptom was a card that still scrolled sideways on a
 * phone while the rule to stop it was right there in the file.
 *
 * So the phone rules for the visual layer live here, after everything they override.
 */
/*
 * 760, matching \`chartWidth()\`, and deliberately NOT the 640 phone breakpoint: these are the
 * rules for things that stop fitting before a phone, on a small tablet.
 */
@media (max-width: 760px) {
  /* A step chip holds its label on one line so it does not break mid-phrase. On a small screen
     one long label is wider than the card, and a line break is cheaper than a scrollbar. */
  .step { white-space: normal; max-width: 100%; }
  .steps-key { min-width: 0; }
  /* The 520 unit floor is what made the chart scroll. \`chartWidth()\` now draws the chart at the
     width it has, so the floor would only force it back out past the edge. */
  .scroller > svg { min-width: 0; }
}
</style>
</head>
<body>
<!-- The pre-JavaScript state. It carries the banner because this page is served from a public
     link: a viewer with JavaScript off, or one who reads the page before it boots, would
     otherwise see a bare "Loading" with nothing saying what they are looking at is a simulation.
     The wording is bound to the engine's SIMULATED constant by a test, so the two copies cannot
     drift apart. -->
<div id="app"><div class="demo-strip"><span><strong>DEMO</strong> · Simulated, not live. Sample data only. Nothing here was produced by the real system.</span><span class="right"></span></div><p class="err">Loading the demo…</p></div>
<div class="toast" id="toast" role="status" aria-live="polite"></div>

<!-- The spec. Left empty here: the engine then fetches demo-spec.json from beside this file.
     tools/build-standalone.mjs writes the spec into this tag so the page opens with a double-click. -->
<script type="application/json" id="demo-spec">{}</script>

<script>
(function () {
  'use strict';
  var SPEC = null, ROWS = {}, ROUTES = {}, FILTERS = {}, CURRENT = '', PLAN = null;

  /* The visual rules are inlined here at generate time from
   * backend/src/services/sbp/demoVisual/*.ts, which is where they are written, typed and unit
   * tested against six fixtures. They decide WHAT this engine draws; everything below only
   * draws it. The marker is replaced by scripts/lib/inlineVisualRules.js, so this file on disk
   * is the readable half and the shipped constant is the whole. */
  /* GENERATED from backend/src/services/sbp/demoVisual/*.ts by
   * scripts/lib/inlineVisualRules.js. Do not edit here: edit the TypeScript, which is unit
   * tested, and regenerate with \`node scripts/generateDemoKitAssets.js\`. */
  var VISUAL = (function () {
    /**
     * demoVisual/visualRules - the thresholds, caps and vocabulary the visual engine obeys. PURE.
     *
     * ## Why the numbers live here and not in the engine
     *
     * \`directives/demo-visual-rules.md\` is the standing reference a person reads. If the numbers in
     * that document and the numbers in the code are typed twice, they drift, and the document becomes
     * a description of what the engine used to do. These constants are the ones the engine uses and
     * the ones the directive quotes, and \`visualPlan.rules.test.ts\` reads the directive off disk and
     * fails when a number in it no longer matches the constant beside it.
     *
     * ## Why thresholds exist at all
     *
     * The platform generates demos for thousands of projects in domains nobody has seen. A chart
     * drawn from two data points is not an analysis, it is decoration that implies one. Each minimum
     * below is the point beneath which the picture says less than the table it would replace, so
     * beneath it the engine keeps the table. Each cap is the point beyond which the picture stops
     * being readable, so beyond it the engine shows the most attention-worthy items and a way to
     * reach the rest.
     *
     * These are starting values, as the pack that specified them says. They are named so that tuning
     * them is one edit with a test and a directive line attached, rather than a hunt through a 50 KB
     * HTML file.
     */
    /** Minimum work items before a timeline beats a table. One lane is a date, not a timeline. */
    const MIN_TIMELINE_LANES = 2;
    /** Minimum timed events before a timeline is worth drawing, when lanes come from events. */
    const MIN_TIMELINE_EVENTS = 4;
    /** Minimum rows before a bar chart beats reading the numbers. */
    const MIN_BAR_ROWS = 3;
    /** Minimum stages before a funnel is a funnel rather than two numbers. */
    const MIN_FUNNEL_STAGES = 2;
    /** Minimum distinct tiers before a stacked tier bar carries information. */
    const MIN_TIER_SEGMENTS = 2;
    /** Minimum steps before a path of steps beats a sentence. */
    const MIN_PATH_STEPS = 2;
    /**
     * Minimum rows before a band of figures above a table earns its place.
     *
     * One row is not a summary of itself. Two is the point at which "how many, how much, how many
     * are late" says something the rows do not already say at a glance.
     */
    const MIN_KPI_ROWS = 2;
    /**
     * Minimum rows carrying an amount before that amount is worth totalling.
     *
     * A total over one filled row is that row with a different label on it, and it reads as a
     * rollup, which is the kind of quiet overstatement this engine exists to refuse.
     */
    const MIN_KPI_SUM_ROWS = 2;
    /** At most this many figures in one band. A fifth figure is read as decoration. */
    const MAX_KPI_TILES = 4;
    /**
     * Minimum distinct handoffs before the picture says more than the roster beside it.
     *
     * THIS IS ALSO THE ACTOR FLOOR, which is why there is no second constant for one. A handoff is
     * recorded against the unordered PAIR, so two distinct handoffs cannot exist among fewer than
     * three actors. A separate \`MIN_ROUTE_ACTORS = 3\` stood here until a mutation check found that
     * breaking it changed nothing a test could see: the clause was arithmetic that had already
     * happened. Two is still a handoff and a handoff is still a sentence; three is the first number
     * at which the shape of the thing (a chain, a hub, a loop) is a fact the picture carries and
     * the words beside it would not. That rule is enforced here, once.
     */
    const MIN_ROUTE_HOPS = 2;
    /** At most this many boxes in one route. The rest stay in the roster and the log. */
    const MAX_ROUTE_NODES = 8;
    /** At most this many headline tiles. Beyond six nobody reads the seventh. */
    const MAX_HEADLINE_TILES = 6;
    /** At most this many timeline lanes; the rest are reachable through the table. */
    const MAX_TIMELINE_LANES = 8;
    /** At most this many bars in one comparison. */
    const MAX_BAR_ROWS = 12;
    /** At most this many funnel stages. */
    const MAX_FUNNEL_STAGES = 8;
    /**
     * A text field longer than this is quoted, never charted or truncated into a cell.
     *
     * Applies to the VALUE, not the field name: the same field can be short in one row and a
     * paragraph in another, and the decision is about what is actually there.
     */
    const QUOTE_BLOCK_MIN_CHARS = 120;
    /**
     * Field types the contract defines. Mirrored here because \`screens\` and \`entities\` arrive as
     * \`unknown\` from the Zod schema, so the reader has to decide what it is looking at from strings.
     */
    const FIELD_TYPES = [
        'text', 'date', 'time', 'datetime', 'number', 'enum', 'ref', 'meter', 'bool', 'who', 'private',
        // \`money\` is an amount with a currency and \`geo\` is a place. Both are new, and both had to be
        // added HERE as well: this list is how a reader decides what an \`unknown\` field is, so a kind
        // missing from it is a kind the visual layer cannot see at all.
        'money', 'geo',
    ];
    /** Field types that carry a moment in time, used to find a work item's start and end. */
    const TIME_FIELD_TYPES = ['date', 'time', 'datetime'];
    /**
     * Every visual the plan can ask for. The engine implements exactly these and nothing else, so a
     * new picture is a change here first, which is what keeps the directive able to list them all.
     */
    const VISUAL_KINDS = [
        'timeline',
        'target_bar',
        'status_pills',
        'funnel',
        'step_path',
        'comparison_bars',
        'matrix',
        'decision_cards',
        'actor_summary',
        'quote_block',
        /*
         * A BAND OF FIGURES above whatever else the screen draws.
         *
         * Added because every other kind in this list answers "what happened" and none of them
         * answers "how are we doing". A screen of six rows carrying six amounts never said what the
         * six amounts came to, and the screen that held five checked calculations was four fifths
         * empty space. Both are failures of the same missing kind.
         *
         * Every figure in a band is COUNTED OR ADDED FROM THE ROWS ON THE SAME SCREEN, never read
         * from a field a producer was asked to state and usually did not. That is the whole design
         * constraint: a reader can recount any tile against the table beneath it, so the band cannot
         * drift from the page it sits on and cannot carry a number the page does not contain.
         */
        'kpi_band',
        /*
         * WHO HANDS WORK TO WHOM, with the volume on each hop.
         *
         * \`actor_summary\` says how much each person and agent did. \`step_path\` follows one work item
         * through its causes. Neither draws the thing between them: the shape of the whole operation,
         * and where the volume falls off along it.
         *
         * On a real client spec that fall-off is the business fact nothing else on the page carries:
         * five packets go out to the project manager, four to the second approver, three to the
         * third, and one reaches the final signature. A roster of counts cannot show that, because
         * the number that matters is on the ARROW rather than on either box.
         */
        'route_map',
    ];
    /**
     * Why a visual was NOT drawn. Carried in the plan rather than dropped, for two reasons: the tests
     * assert the reason (so "no timeline" cannot pass for the wrong cause), and the engine needs to
     * know which fallback to render in that block's place.
     */
    const SKIP_REASONS = [
        'no_candidate_data',
        'below_minimum',
        'no_variation',
        'private_field',
    ];
    /**
     * The figures a band may carry, and the only ones. Each is derivable from the rows the screen
     * already shows, which is why the list is closed: a measure that cannot be recounted against
     * the table beneath it does not belong in a band.
     *
     * - \`count\`     how many rows there are
     * - \`sum\`       an amount column added up
     * - \`in_state\`  how many rows sit in the state the spec itself tones as needing attention
     * - \`past_limit\` how many rows are over a ceiling the spec states
     * - \`oldest\`    how long the earliest row has been waiting, measured against the plan's \`now\`
     */
    const KPI_MEASURES = ['count', 'sum', 'in_state', 'past_limit', 'oldest'];
    /** What the engine draws instead when a visual is skipped. Never "nothing". */
    const FALLBACKS = ['table', 'list', 'facts', 'none'];

    /**
     * demoVisual/specReaders - read the loosely-typed half of a demo spec without trusting it. PURE.
     *
     * ## Why this exists
     *
     * \`DemoSpecSchema\` types \`events\` precisely and then types \`screens\`, \`entities\` and \`nav\` as
     * \`z.record(z.string(), z.unknown())\`. That is deliberate (the shapes are the engine's contract,
     * not the persistence contract) but it means everything the visual rules need to inspect arrives
     * as \`unknown\`, from a document an agent wrote and a student may have edited.
     *
     * So every reader here answers with a narrowed value or omits the thing entirely. None throws.
     * A spec with a malformed entity must still produce a plan for the rest of the spec: refusing the
     * whole demo because one field object is a string would turn a cosmetic flaw into a blank page,
     * and the renderer already has a fallback for every block.
     *
     * ## What it does NOT do
     *
     * It makes no decisions. Nothing here knows what a timeline is or when one is worth drawing;
     * \`visualPlan.ts\` owns that. Keeping the two apart is what lets the rules be tested against hand
     * written shapes without a spec, and the readers against broken specs without a rule in sight.
     */
    function isRecord(value) {
        return typeof value === 'object' && value !== null && !Array.isArray(value);
    }
    function str(value) {
        return typeof value === 'string' && value.trim() !== '' ? value : null;
    }
    function num(value) {
        return typeof value === 'number' && Number.isFinite(value) ? value : null;
    }
    function readField(key, raw) {
        var _a;
        const r = isRecord(raw) ? raw : {};
        const type = str(r.type);
        return {
            key,
            type: type || null,
            unit: str(r.unit),
            // \`target\` is not in the v1 contract. It is read here because phase 3 adds it as an optional
            // field and a spec that already carries one should get its reference line today.
            max: (_a = num(r.max)) !== null && _a !== void 0 ? _a : num(r.target),
            warn: num(r.warn),
            maxFrom: str(r.max_from),
            warnFrom: str(r.warn_from),
            ref: str(r.ref),
            labels: isRecord(r.labels) ? r.labels : null,
            tones: isRecord(r.tones) ? r.tones : null,
            shownAs: str(r.shown_as),
        };
    }
    function readEntity(key, raw) {
        if (!isRecord(raw))
            return null;
        const fieldsRaw = Array.isArray(raw.fields) ? raw.fields : [];
        const fields = [];
        for (const f of fieldsRaw) {
            const fk = isRecord(f) ? str(f.key) : null;
            if (fk)
                fields.push(readField(fk, f));
        }
        const rows = Array.isArray(raw.rows) ? raw.rows.filter(isRecord) : [];
        const actionsRaw = Array.isArray(raw.actions) ? raw.actions : [];
        const actions = actionsRaw.filter(isRecord).map((a) => ({
            label: str(a.label),
            when: isRecord(a.when) ? a.when : null,
        }));
        return {
            key,
            label: str(raw.label),
            plural: str(raw.plural),
            statusField: str(raw.status),
            columns: Array.isArray(raw.columns) ? raw.columns.filter((c) => typeof c === 'string') : [],
            fields,
            rows: rows,
            actions,
            window: windowOf(raw.window, fields),
        };
    }
    /**
     * The declared window, or null.
     *
     * Both ends must name a field the entity actually declares, and both must be fields that carry
     * a time. A window pointing at a field that does not exist is not a window with a typo in it;
     * it is a promise about data that is not there, and drawing it would invent the deadline the
     * whole design refuses to invent.
     */
    function windowOf(raw, fields) {
        if (!isRecord(raw))
            return null;
        const from = str(raw.from);
        const to = str(raw.to);
        if (!from || !to || from === to)
            return null;
        const timed = (k) => fields.some((f) => f.key === k && f.type !== null && TIME_FIELD_TYPES.includes(f.type));
        if (!timed(from) || !timed(to))
            return null;
        return { from, to, label: str(raw.label) };
    }
    function entitiesOf(spec) {
        const raw = spec.entities;
        if (!isRecord(raw))
            return [];
        const out = [];
        for (const [key, value] of Object.entries(raw)) {
            const entity = readEntity(key, value);
            if (entity)
                out.push(entity);
        }
        // Sorted by key so the plan is deterministic whatever order the JSONB column came back in.
        return out.sort((a, b) => a.key.localeCompare(b.key));
    }
    function screensOf(spec) {
        const raw = spec.screens;
        if (!isRecord(raw))
            return [];
        const out = [];
        for (const [id, value] of Object.entries(raw)) {
            if (!isRecord(value))
                continue;
            out.push({
                id,
                type: str(value.type),
                title: str(value.title),
                entity: str(value.entity),
                blocks: Array.isArray(value.blocks) ? value.blocks.filter(isRecord) : [],
                where: isRecord(value.where) ? value.where : null,
                columns: Array.isArray(value.columns)
                    ? value.columns.filter((c) => typeof c === 'string')
                    : [],
            });
        }
        return out.sort((a, b) => a.id.localeCompare(b.id));
    }
    const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
    /**
     * \`2026-11-22\`, with an optional time, optional fractional seconds and an optional zone. The one
     * unambiguous form.
     *
     * The fraction is not optional in practice: \`new Date().toISOString()\` always writes it, and
     * every \`occurred_at\` a generator produces comes from there. Leaving it out of this pattern made
     * every event time unplaceable, so a timeline drew its lanes and not one of the marks on them.
     * The tests all passed, because every fixture had been typed by hand without milliseconds.
     */
    const ISO_FORM = /^(\\d{4})-(\\d{2})-(\\d{2})(?:[T ](\\d{1,2}):(\\d{2})(?::(\\d{2})(\\.\\d{1,9})?)?)?\\s*(Z|[+-]\\d{2}:?\\d{2})?$/i;
    /** \`Nov 22\`, \`Nov 22, 2026\`, \`November 22, 2026, 1:20 PM\`, \`Nov 22 1:20 PM\`. */
    const WORD_FORM = /^([a-z]{3,9})\\.?\\s+(\\d{1,2})(?:,?\\s+(\\d{4}))?(?:,?\\s+(\\d{1,2}):(\\d{2})\\s*([ap]\\.?m\\.?)?)?/i;
    /** \`8:30 AM\`, \`14:05\`, \`2:30 PM CST\`. A clock with no day, so it needs the anchor. */
    const CLOCK_FORM = /^(\\d{1,2}):(\\d{2})\\s*([ap]\\.?m\\.?)?/i;
    /** A 12- or 24-hour clock as hours since midnight, or null when the pair cannot be one. */
    function hour24(raw, meridiem) {
        const h = Number(raw);
        if (!Number.isFinite(h))
            return null;
        if (!meridiem)
            return h >= 0 && h <= 23 ? h : null;
        if (h < 1 || h > 12)
            return null;
        return (h % 12) + (/p/i.test(meridiem) ? 12 : 0);
    }
    /**
     * A value as a moment in time, or null when it cannot be one.
     *
     * ## Why this does not use \`Date.parse\`
     *
     * The contract says date and time fields hold DISPLAY strings, and real generated specs do
     * exactly that: \`"8:30 AM CST"\`, \`"Nov 25"\`, \`"Nov 22, 1:20 PM"\`. Handing those to \`Date.parse\`
     * looks like it works and is wrong twice over:
     *
     *   - **A missing year becomes 2001.** \`Date.parse('Nov 22, 1:20 PM')\` returns a real number in
     *     the year 2001, so the rules accept the route, the engine draws lanes 25 years before the
     *     demo's own \`now\`, and the axis spans a quarter of a century with every lane crushed into
     *     one pixel at the left edge. A silently wrong picture, from a parse that "succeeded".
     *   - **A zoneless time is read in the VIEWER's timezone.** The engine runs in the browser, so
     *     the same demo would place the same bar differently for a client in Denver and in Berlin,
     *     and the tests would pass or fail with the machine's \`TZ\`.
     *
     * So the forms the contract actually produces are parsed explicitly, as UTC, and anything with
     * no date of its own is read against the spec's own anchor day. A demo has ONE moment by
     * contract, which is what makes that sound rather than a guess.
     *
     * Without an anchor, a yearless or time-only string stays unusable, because placing it would
     * mean inventing the day.
     */
    function instantOf(value, anchor) {
        if (typeof value !== 'string' || value.trim() === '')
            return null;
        const s = value.trim();
        const iso = ISO_FORM.exec(s);
        if (iso) {
            // An explicit zone means the string is already unambiguous, so the platform's own parser
            // owns it. A zoneless one is read as UTC: see the header on why not as local time.
            if (iso[8]) {
                const ms = Date.parse(s);
                return Number.isNaN(ms) ? null : ms;
            }
            return Date.UTC(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3]), Number(iso[4] || 0), Number(iso[5] || 0), Number(iso[6] || 0), Math.round(Number(iso[7] || 0) * 1000));
        }
        const word = WORD_FORM.exec(s);
        if (word) {
            const month = MONTHS.indexOf(word[1].slice(0, 3).toLowerCase());
            const day = Number(word[2]);
            if (month < 0 || day < 1 || day > 31)
                return null;
            const year = word[3] ? Number(word[3]) : (anchor ? anchor.year : null);
            if (year === null)
                return null;
            const h = word[4] ? hour24(word[4], word[6]) : 0;
            if (h === null)
                return null;
            return Date.UTC(year, month, day, h, Number(word[5] || 0));
        }
        const clock = CLOCK_FORM.exec(s);
        if (clock && anchor) {
            const h = hour24(clock[1], clock[3]);
            if (h === null)
                return null;
            return Date.UTC(anchor.year, anchor.month, anchor.day, h, Number(clock[2]));
        }
        return null;
    }
    /** The anchor a spec carries in an ISO instant, or null when the string is not one. */
    function anchorOf(isoish) {
        if (!isoish)
            return null;
        const ms = instantOf(isoish);
        if (ms === null)
            return null;
        const d = new Date(ms);
        return { year: d.getUTCFullYear(), month: d.getUTCMonth(), day: d.getUTCDate() };
    }
    /**
     * A field a number can be measured against: a meter, a number, or an amount of money, each with
     * a stated ceiling.
     *
     * \`money\` is here because a budget is the clearest thing in any business to measure against a
     * limit, and leaving it out would have made the kind renderable but invisible to every tile and
     * every target bar, which is the quiet half of "we added a field type".
     */
    /**
     * The sibling field a \`maxFrom\` or \`warnFrom\` points at, when it points at something a number
     * can actually be measured against.
     *
     * A DANGLING REFERENCE RESOLVES TO NO CEILING AT ALL, never to a throw and never to a guess.
     * A spec is a model's output read at request time, so a reference to a field that was renamed
     * must cost at worst one picture; and a ceiling invented to stand in for a broken reference
     * would be precisely the threshold-nobody-declared this module exists to refuse. The author
     * hears about it instead from \`visualFieldProblems\`, at the door where the spec is written.
     *
     * The source must be an EXPLICITLY numeric field. A \`private\` field has no value to read, and
     * a field declared as text or enum holding digits is an authoring mistake, not a ceiling; an
     * unset type is left out for the same reason, because "it might be numeric" is how a column
     * of words ends up drawn as a limit.
     */
    function siblingLimit(entity, key) {
        if (!key)
            return null;
        const src = entity.fields.find((f) => f.key === key);
        if (!src)
            return null;
        return src.type === 'number' || src.type === 'money' || src.type === 'meter' ? src : null;
    }
    /** True when this field has a ceiling at all: one stated number, or a per-row sibling. */
    function hasCeiling(entity, field) {
        return field.max !== null || siblingLimit(entity, field.maxFrom) !== null;
    }
    function measuredFields(entity) {
        return entity.fields.filter((f) => f.type !== 'private' && hasCeiling(entity, f)
            && (f.type === 'meter' || f.type === 'number' || f.type === 'money'));
    }
    /** Numeric fields with no stated ceiling. Compared against each other rather than a target. */
    function plainNumberFields(entity) {
        return entity.fields.filter((f) => f.type === 'number' && !hasCeiling(entity, f));
    }
    function enumFields(entity) {
        return entity.fields.filter((f) => f.type === 'enum');
    }
    function refFields(entity) {
        return entity.fields.filter((f) => f.type === 'ref' && f.ref !== null);
    }
    function timeFields(entity) {
        return entity.fields.filter((f) => f.type !== null && TIME_FIELD_TYPES.includes(f.type));
    }
    /**
     * How many rows actually carry a usable number for this field.
     *
     * Counted rather than assumed from \`rows.length\`, because a field declared on an entity is not a
     * field every row fills, and a bar chart of nine rows where four are blank is a chart that lies
     * about its own completeness.
     */
    function rowsWithNumber(entity, fieldKey) {
        return entity.rows.filter((r) => num(r[fieldKey]) !== null).length;
    }
    /** Distinct non-empty values of a field across an entity's rows, in first-seen order. */
    function distinctValues(entity, fieldKey) {
        const seen = [];
        for (const row of entity.rows) {
            const v = row[fieldKey];
            const key = typeof v === 'string' || typeof v === 'number' ? String(v) : null;
            if (key !== null && key !== '' && !seen.includes(key))
                seen.push(key);
        }
        return seen;
    }
    /**
     * Amount columns. Separate from \`plainNumberFields\` because an amount is the one numeric kind
     * that is always worth ADDING UP, and a count of widgets is not.
     */
    function moneyFields(entity) {
        return entity.fields.filter((f) => f.type === 'money');
    }
    /**
     * The total of one column, and how many rows carried a number toward it.
     *
     * The row count is returned alongside the total and is not an optimisation: a total is only
     * honest next to how many rows it came from, because "USD 320,450 across 6" and the same figure
     * "across 2 of 6" are different facts and the tile has to be able to say which.
     */
    function sumOfField(entity, fieldKey) {
        let total = 0;
        let rows = 0;
        for (const r of entity.rows) {
            const v = num(r[fieldKey]);
            if (v !== null) {
                total += v;
                rows += 1;
            }
        }
        return { total, rows };
    }
    /**
     * The state this entity's own spec marks as needing attention, if it marks one.
     *
     * Read from \`tones\`, never from the words in the value. \`attention\` outranks \`strong\` because
     * \`strong\` is also used for the good end of a scale on some specs, and a band that calls the
     * finished pile the problem pile is worse than a band with one fewer figure.
     *
     * Returns the first match in the field's own declared order, so two attention states on one
     * field resolve the way the spec listed them rather than the way the rows happen to sort.
     */
    function attentionState(entity) {
        const enums = enumFields(entity);
        const status = enums.find((f) => f.key === entity.statusField) || enums[0];
        if (!status || !status.tones)
            return null;
        const entries = Object.entries(status.tones);
        const hit = entries.find(([, t]) => t === 'attention') || entries.find(([, t]) => t === 'strong');
        return hit ? { field: status.key, value: hit[0] } : null;
    }
    /** How many rows sit in one value of one field. */
    function rowsInState(entity, fieldKey, value) {
        return entity.rows.filter((r) => String(r[fieldKey]) === value).length;
    }
    /**
     * How many rows are over a stated ceiling, and how many are in the warned band beneath it.
     *
     * \`over\` is strictly greater than the ceiling and \`warned\` is at or past \`warn\` but not yet
     * over, so the two never double-count one row. A field with no \`warn\` returns \`warned: 0\`
     * rather than guessing a fraction of the ceiling: an amber band nobody declared is an invented
     * threshold wearing a color.
     *
     * ## Per-row ceilings
     *
     * With \`maxFrom\`, each row is judged against ITS OWN ceiling, read from the sibling column.
     * Two consequences, both deliberate:
     *
     * A row whose own ceiling is missing or unreadable is SKIPPED, exactly like a row with no
     * value. It is not counted as under the line. "Nobody is late" and "we could not tell whether
     * anybody is late" are different facts, and only the first of them is worth a tile.
     *
     * An absolute \`warn\` is IGNORED once the ceiling is per row, and amber then comes only from
     * \`warnFrom\`. An amber line fixed at eight, applied to rows whose ceilings are seven and
     * seven hundred, is not a cautious reading of the data; it is a threshold nobody declared
     * wearing a color, which is the thing the paragraph above refuses. \`visualFieldProblems\`
     * reports the dead \`warn\` so the author is told rather than left to wonder.
     */
    function rowsPastLimit(entity, field) {
        const perRowMax = siblingLimit(entity, field.maxFrom);
        const perRowWarn = perRowMax ? siblingLimit(entity, field.warnFrom) : null;
        if (field.max === null && perRowMax === null)
            return { over: 0, warned: 0 };
        let over = 0;
        let warned = 0;
        for (const r of entity.rows) {
            const v = num(r[field.key]);
            if (v === null)
                continue;
            const limit = perRowMax ? num(r[perRowMax.key]) : field.max;
            if (limit === null)
                continue;
            const warnAt = perRowMax ? (perRowWarn ? num(r[perRowWarn.key]) : null) : field.warn;
            if (v > limit)
                over += 1;
            else if (warnAt !== null && v >= warnAt)
                warned += 1;
        }
        return { over, warned };
    }
    /**
     * The earliest placeable moment on any row, with the field it came from.
     *
     * Used for "how long has the oldest one been waiting", which is the question a table of
     * timestamps never answers however long a reader stares at it. Null when nothing on the entity
     * can be placed against the anchor, which is the honest result rather than a zero.
     */
    function earliestInstant(entity, anchor) {
        let best = null;
        for (const f of timeFields(entity)) {
            let count = 0;
            let min = null;
            for (const r of entity.rows) {
                const t = instantOf(r[f.key], anchor);
                if (t === null)
                    continue;
                count += 1;
                if (min === null || t < min)
                    min = t;
            }
            if (min !== null && (best === null || min < best.at))
                best = { at: min, field: f.key, rows: count };
        }
        return best;
    }
    /**
     * The rows one screen actually shows, after its own narrowing clause.
     *
     * Mirrors the engine's \`matches\`: a scalar must equal, an array must contain. Kept here in the
     * pure layer rather than left to the renderer, because a figure counted over rows the reader
     * cannot see is wrong in the plan, and a test should be able to see that it is wrong.
     */
    function rowsOnScreen(entity, where) {
        if (!where || !Object.keys(where).length)
            return entity.rows;
        return entity.rows.filter((row) => Object.entries(where).every(([k, w]) => (Array.isArray(w) ? w.includes(row[k]) : row[k] === w)));
    }
    /** The same entity, seen through one screen's narrowing clause. */
    function entityOnScreen(entity, where) {
        const rows = rowsOnScreen(entity, where);
        return rows === entity.rows ? entity : Object.assign(Object.assign({}, entity), { rows });
    }

    /** Under this many events there is no story, only a caption. */
    const MIN_EVENTS_FOR_RECAP = 4;
    /** One beat is an observation. Two is a story with a turn in it. */
    const MIN_BEATS = 2;
    /** A cover is read at a glance or it is not a cover. */
    const MAX_RECAP_CHARS = 420;
    const RECAP_BEATS = ['arrived', 'decided', 'recovered'];
    /* ------------------------------------------------------------------ counting, all of it checkable */
    const AGENT_ACTED = ['succeeded', 'executing', 'queued'];
    /*
     * Both of these are typed on \`DemoEvent\`, and both are read defensively anyway.
     *
     * Not belt and braces for its own sake: this module runs in two places. In Node it gets a parsed
     * \`DemoSpec\`, and in the browser it gets whatever \`demo-spec.json\` contained, under a type
     * assertion that proves nothing at runtime. An event missing its \`approval\` object is a spec the
     * contract would have refused, so reaching here means something upstream let it through, and the
     * right answer is a thinner story rather than a page that throws.
     */
    const rec = (v) => (isRecord(v) ? v : {});
    function eventsOf(spec) {
        const raw = isRecord(spec) ? spec.events : null;
        return Array.isArray(raw) ? raw.filter((e) => isRecord(e)) : [];
    }
    /**
     * The span in whole days, from the earliest event to the latest.
     *
     * Null rather than zero when the stream covers less than a day or carries no readable instant.
     * Zero would print as "over 0 days", and a figure that reads as broken is worse than a sentence
     * that does not mention time.
     */
    function spanDaysOf(events) {
        let lo = Infinity;
        let hi = -Infinity;
        for (const e of events) {
            const ms = Date.parse(String(e.occurred_at));
            if (!Number.isFinite(ms))
                continue;
            if (ms < lo)
                lo = ms;
            if (ms > hi)
                hi = ms;
        }
        if (!Number.isFinite(lo) || !Number.isFinite(hi))
            return null;
        const days = Math.floor((hi - lo) / 86400000);
        return days >= 1 ? days : null;
    }
    function countsOf(events) {
        const work = new Set();
        let byAgent = 0;
        let broughtToPerson = 0;
        let granted = 0;
        let denied = 0;
        let pending = 0;
        let failed = 0;
        let recovered = 0;
        for (const e of events) {
            work.add(String(e.work_id));
            const actor = rec(e.actor);
            if (str(actor.type) === 'agent' && AGENT_ACTED.indexOf(String(e.status)) >= 0)
                byAgent += 1;
            const approval = rec(e.approval);
            if (approval.required === true)
                broughtToPerson += 1;
            if (str(approval.status) === 'granted')
                granted += 1;
            if (str(approval.status) === 'denied')
                denied += 1;
            if (str(approval.status) === 'pending')
                pending += 1;
            if (e.status === 'failed' || e.status === 'reverted') {
                failed += 1;
                if (str(e.recovery_ref))
                    recovered += 1;
            }
        }
        return {
            events: events.length,
            workItems: work.size,
            byAgent,
            broughtToPerson,
            granted,
            denied,
            pending,
            failed,
            recovered,
            spanDays: spanDaysOf(events),
        };
    }
    /* ------------------------------------------------------------------ the beats */
    const plural = (n, one, many) => (n === 1 ? one : many);
    /*
     * Does this declared plural actually read as a plural?
     *
     * The business writes its own words for its own things and the cover uses them, which is right.
     * But \`entities.*.plural\` is written by the generator, and on two live client demos it came back
     * singular: \`approval.plural = "Approval Record"\`, \`audit_event.plural = "Activity"\`,
     * \`quote_delivery.plural = "QuickBooks output"\`. The cover printed "7 approval record came
     * through" on the first paragraph a client reads.
     *
     * Detecting English plurals properly is not a thing to attempt here, and this does not try. It is
     * a FALLBACK TRIGGER, not a pluralizer: when the declared plural is indistinguishable from the
     * singular, the sentence uses a neutral noun that always agrees instead. The cost is that a real
     * plural with no "s" ("aircraft", "personnel") is also sent to the fallback, which prints correct
     * English using a different word. Printing the wrong word is better than printing broken grammar
     * on the sentence that introduces the whole demo, and the alternative, inventing a plural for the
     * business, is the thing this engine is not allowed to do.
     */
    function readsAsPlural(label, pluralForm) {
        const a = label.trim().toLowerCase();
        const b = pluralForm.trim().toLowerCase();
        if (!b)
            return false;
        if (a === b)
            return false;
        return /(s|es|i|ae|a)$/.test(b);
    }
    /** What the primary entity is called in plain words, so beat one is about the business. */
    function workNoun(spec, workItems) {
        const generic = plural(workItems, 'item of work', 'items of work');
        const entities = entitiesOf(spec);
        const first = entities[0];
        if (!first)
            return { noun: generic, quoted: [] };
        const labelText = str(first.label);
        if (workItems === 1) {
            return labelText ? { noun: labelText.toLowerCase(), quoted: [labelText] } : { noun: generic, quoted: [] };
        }
        const pluralText = str(first.plural);
        // \`labelText\` can be null (an entity with no label); a missing singular to compare against is
        // not a reason to distrust the plural, so an empty string means "nothing to be identical to".
        if (!pluralText || !readsAsPlural(labelText || '', pluralText))
            return { noun: generic, quoted: [] };
        return { noun: pluralText.toLowerCase(), quoted: [pluralText] };
    }
    function arrivedBeat(spec, c) {
        if (c.workItems < 1)
            return null;
        const { noun, quoted } = workNoun(spec, c.workItems);
        const figures = [
            { value: c.workItems, of: noun, from: 'distinct events.work_id' },
            { value: c.byAgent, of: 'actions an agent carried', from: "events where actor.type is agent and status is one of succeeded, executing, queued" },
        ];
        let sentence = \`\${c.workItems} \${noun} came through, and an agent carried \${c.byAgent} \`
            + \`\${plural(c.byAgent, 'action', 'actions')} on them\`;
        if (c.spanDays !== null) {
            figures.push({ value: c.spanDays, of: 'days the stream covers', from: 'events.occurred_at, latest minus earliest' });
            sentence += \` over \${c.spanDays} \${plural(c.spanDays, 'day', 'days')}\`;
        }
        return { key: 'arrived', sentence: \`\${sentence}.\`, figures, quoted };
    }
    function decidedBeat(spec, c) {
        if (c.broughtToPerson < 1)
            return null;
        const persona = str(rec(rec(spec.app).persona).name);
        const who = persona || 'a person';
        const figures = [
            { value: c.broughtToPerson, of: 'actions that needed a person', from: 'events where approval.required is true' },
        ];
        /*
         * NOT "N of them". "Them" pointed back at beat one's work items, and this figure counts EVENTS,
         * so on a live client demo the cover read "15 of them needed Jamie Vale" directly after "7
         * approval record came through". Every figure in it was individually recountable, which is why
         * the provenance check passed it: each number was true and the sentence tying them together was
         * not. A count of actions is stated as a count of actions, asserting no relation to beat one
         * that the data does not establish.
         */
        let sentence = \`\${c.broughtToPerson} \${plural(c.broughtToPerson, 'action', 'actions')} \`
            + \`needed \${who} rather than the agent\`;
        const settled = c.granted + c.denied;
        if (settled > 0) {
            figures.push({ value: c.granted, of: 'approved', from: "events where approval.status is granted" });
            figures.push({ value: c.denied, of: 'turned down', from: "events where approval.status is denied" });
            sentence += \`, who approved \${c.granted} and turned down \${c.denied}\`;
        }
        if (c.pending > 0) {
            figures.push({ value: c.pending, of: 'still waiting', from: "events where approval.status is pending" });
            sentence += \`, with \${c.pending} still waiting\`;
        }
        return { key: 'decided', sentence: \`\${sentence}.\`, figures, quoted: persona ? [persona] : [] };
    }
    function recoveredBeat(_spec, c) {
        if (c.failed < 1)
            return null;
        const figures = [
            { value: c.failed, of: 'actions that failed or were reverted', from: 'events where status is failed or reverted' },
            { value: c.recovered, of: 'with a recorded way back', from: 'those events where recovery_ref is set' },
        ];
        /*
         * The honest sentence when nothing recovered, which the first draft did not have. A stream with
         * three failures and no recovery_ref said "3 failed, and 0 had a way back", which reads like a
         * formatting accident. Saying that none of them did is the same fact told as a fact.
         */
        const tail = c.recovered === c.failed
            ? \`and every one of them has a recorded way back\`
            : (c.recovered === 0
                ? \`and none of them records a way back\`
                : \`and \${c.recovered} of them \${plural(c.recovered, 'records', 'record')} a way back\`);
        return {
            key: 'recovered',
            // "2 actions failed or was reverted" shipped: the verb was fixed while the noun was counted.
            sentence: \`\${c.failed} \${plural(c.failed, 'action', 'actions')} failed or \`
                + \`\${plural(c.failed, 'was', 'were')} reverted, \${tail}.\`,
            figures,
            quoted: [],
        };
    }
    const BUILDERS = {
        arrived: arrivedBeat,
        decided: decidedBeat,
        recovered: recoveredBeat,
    };
    /* ------------------------------------------------------------------ the recap */
    /**
     * The cover for this demo, or null when the stream has no story in it.
     *
     * Null is a first-class answer and the engine treats it as one. A demo with two events gets the
     * page it got before this module existed, which is the right outcome: padding three beats out of
     * nothing is exactly the theater \`designRationale\` refuses one directory over, and it would be
     * worse here, because a reader believes a sentence in a way they do not believe a tile.
     */
    function demoRecap(spec) {
        const events = eventsOf(spec);
        if (events.length < MIN_EVENTS_FOR_RECAP)
            return null;
        const counts = countsOf(events);
        const beats = [];
        for (const key of RECAP_BEATS) {
            const beat = BUILDERS[key](spec, counts);
            if (beat)
                beats.push(beat);
        }
        if (beats.length < MIN_BEATS)
            return null;
        const paragraph = beats.map((b) => b.sentence).join(' ');
        if (paragraph.length > MAX_RECAP_CHARS) {
            /*
             * The ceiling drops the LAST beat rather than truncating, and never drops below the floor.
             * Cutting a sentence mid-clause produces prose that looks like a bug, and dropping the first
             * beat would leave a story that starts with its own consequence.
             */
            const trimmed = beats.slice(0, Math.max(MIN_BEATS, beats.length - 1));
            const shorter = trimmed.map((b) => b.sentence).join(' ');
            if (shorter.length > MAX_RECAP_CHARS)
                return null;
            return {
                version: 1,
                beats: trimmed,
                paragraph: shorter,
                figures: trimmed.flatMap((b) => b.figures),
            };
        }
        return { version: 1, beats, paragraph, figures: beats.flatMap((b) => b.figures) };
    }
    /* ------------------------------------------------------------------ the provenance check */
    const NUMERAL = /\\d+/g;
    /**
     * Every numeral in the finished prose that no recorded figure accounts for. Empty is the pass.
     *
     * Reads the OUTPUT, not the inputs, and that is the whole point. A check on the inputs proves the
     * counting was right; this proves the sentence says what the counting found. The two come apart
     * the moment somebody edits a template, which is the only way this module will ever be wrong.
     *
     * A numeral is accounted for when it is the decimal form of a recorded figure, or when it occurs
     * inside a spec string the beat quotes. The second clause is not a loophole: the digits in a
     * business's own name are the business's, and flagging them would make the check unusable by
     * exactly the clients most likely to have them.
     */
    function unprovenNumerals(recap) {
        const proven = new Set();
        for (const f of recap.figures)
            proven.add(String(f.value));
        const quotedDigits = new Set();
        for (const b of recap.beats) {
            for (const q of b.quoted) {
                const found = q.match(NUMERAL);
                if (found)
                    for (const n of found)
                        quotedDigits.add(n);
            }
        }
        const out = [];
        const found = recap.paragraph.match(NUMERAL) || [];
        for (const n of found) {
            if (proven.has(n) || quotedDigits.has(n))
                continue;
            out.push(n);
        }
        return out;
    }
    /**
     * What the engine calls: the recap, or null, and never a recap with an unproven number in it.
     *
     * The refusal is here rather than only in the test suite because a test proves what was true at
     * commit time and this has to be true at render time, on five demos already published, for
     * whatever the next edit to a sentence above turns out to say. Losing the cover is a small cost.
     * Printing a figure nobody can trace is the thing the entire ladder exists to prevent.
     */
    function safeDemoRecap(spec, 
    /*
     * A seam, and it is here for one reason worth stating: no honest spec can currently reach the
     * refusal below. Every figure this module states is recorded, so the only way to produce an
     * unproven numeral is to edit a sentence above and forget its figure, which is precisely the
     * future this guard is for and precisely what a test cannot arrange by writing a spec.
     *
     * A mutation pass made the cost of leaving it untestable concrete: deleting the refusal entirely
     * left all 18 tests passing. A guard nobody has ever seen fire is a guard that might not. So the
     * builder is injectable, the test hands in one that returns a tampered recap, and the mutation
     * is caught. Production never passes a second argument.
     */
    recapFor = demoRecap) {
        const recap = recapFor(spec);
        if (!recap)
            return null;
        return unprovenNumerals(recap).length ? null : recap;
    }

    /* ------------------------------------------------------------------ small helpers */
    const byCountDesc = (a, b) => b.n - a.n;
    function latestEventTime(events) {
        var _a;
        let best = null;
        let bestMs = -Infinity;
        for (const e of events) {
            const ms = (_a = instantOf(e.occurred_at)) !== null && _a !== void 0 ? _a : NaN;
            // An unparseable timestamp is compared as a string rather than dropped: a spec using a
            // display time is still ordered, just not arithmetically.
            const value = Number.isNaN(ms) ? -Infinity : ms;
            if (value > bestMs || (best === null && Number.isNaN(ms))) {
                if (!Number.isNaN(ms) || best === null) {
                    best = e.occurred_at;
                    bestMs = value;
                }
            }
        }
        return best;
    }
    function cap(items, max) {
        if (items.length <= max)
            return { items, capped: null };
        return { items: items.slice(0, max), capped: { shown: max, total: items.length } };
    }
    /**
     * Which entity is the work the demo is about?
     *
     * Scored, not guessed: an entity earns points for every event whose \`work_id\` matches one of its
     * row ids, and for every OTHER entity that points at it through a \`ref\` field. That is the
     * structural definition of "the thing the work is about" and it holds in any domain. Ties break
     * on the entity key so the answer is stable.
     */
    function primaryWorkEntity(entities, events) {
        if (!entities.length)
            return null;
        const scores = entities.map((e) => {
            const ids = new Set(e.rows.map((r) => String(r.id)));
            const fromEvents = events.filter((ev) => ids.has(rowIdFor(ev.work_id, e.key))).length;
            const fromRefs = entities
                .filter((other) => other.key !== e.key)
                .reduce((n, other) => n + refFields(other).filter((f) => f.ref === e.key).length, 0);
            return { key: e.key, n: fromEvents + fromRefs };
        });
        const ranked = [...scores].sort((a, b) => (b.n - a.n) || a.key.localeCompare(b.key));
        return ranked[0] && ranked[0].n > 0 ? ranked[0].key : null;
    }
    /**
     * The row id a work id names, for one entity.
     *
     * The contract says \`work_id\` is a row's own id, and generated specs have written
     * \`<table>-<row id>\` ("gap-lark") instead. Scored as a raw string, such an event counted for
     * nothing: the entity its work is about lost every point it should have earned, another entity
     * won on inbound references alone, and the timeline was then planned from the wrong entity.
     *
     * Only a prefix equal to THIS entity's key is stripped, so an id that merely contains a hyphen
     * is left alone and no row is invented. The engine performs the same reduction when it matches
     * marks to lanes; the two must agree or the lanes and the marks come from different answers.
     */
    function rowIdFor(workId, entityKey) {
        const prefix = \`\${entityKey}-\`;
        return workId.startsWith(prefix) ? workId.slice(prefix.length) : workId;
    }
    /* ------------------------------------------------------------------ the detections */
    function planTimeline(entities, events, primary, anchor) {
        const entity = entities.find((e) => e.key === primary) || null;
        // Route 1: work items that carry two or more times of their own.
        if (entity) {
            const times = timeFields(entity);
            if (times.length >= 2) {
                /*
                 * Counted on values that are USABLE as instants, not on values that are merely present.
                 * \`date\`, \`time\` and \`datetime\` hold display strings by contract ("8:30 AM CST"), so a row
                 * can declare four time fields and still give a timeline nothing to place. Requiring the
                 * value to parse is what lets this fall through to the events route when the row cannot
                 * support a lane.
                 *
                 * The anchor is what makes a bare clock usable: "8:30 AM" to "2:30 PM" is a real span once
                 * the spec's own day is known, and that pair is the commonest shape a work item has.
                 */
                const lanes = entity.rows.filter((r) => times.filter((f) => instantOf(r[f.key], anchor) !== null).length >= 2);
                if (lanes.length >= MIN_TIMELINE_LANES) {
                    const usable = times.filter((f) => lanes.some((r) => instantOf(r[f.key], anchor) !== null));
                    /*
                     * The engine reads fields[0] and fields[1] as the start and the end of a lane, so WHICH
                     * two matters. Taking the first two in declaration order gave \`shift_date\` and
                     * \`starts_at\` on a real spec: a bar from midnight to half past eight, which is a true
                     * picture of nothing anybody asked about.
                     *
                     * A span is written as a PAIR OF THE SAME TYPE in every schema: \`starts_at\`/\`ends_at\`,
                     * \`opened_on\`/\`closed_on\`. That is structural, so it holds in a domain this has never
                     * seen, and it needs no field name to be recognised. Only when no type has two usable
                     * fields does the first-two rule stand in, which is better than refusing to draw.
                     */
                    const sameType = TIME_FIELD_TYPES
                        .map((t) => usable.filter((f) => f.type === t))
                        .find((group) => group.length >= 2);
                    const pair = (sameType || usable).slice(0, 2);
                    const { items, capped } = cap(lanes.map((r) => String(r.id)), MAX_TIMELINE_LANES);
                    /*
                     * The window is carried only when it can actually be PLACED on at least one lane that
                     * is being drawn. A declaration whose ends never resolve to instants would have the
                     * engine reserve room under every bar for a line it then cannot draw.
                     */
                    const w = entity.window;
                    const placeable = w !== null && lanes.some((r) => instantOf(r[w.from], anchor) !== null && instantOf(r[w.to], anchor) !== null);
                    return Object.assign({ kind: 'timeline', entity: entity.key, fields: pair.map((f) => f.key), items, capped }, (placeable && w ? { window: { from: w.from, to: w.to, label: w.label } } : {}));
                }
            }
        }
        /*
         * Route 2: lanes from the events themselves, grouped by the work they belong to.
         *
         * Counted on events that can be PLACED, for the same reason route 1 is: \`occurred_at\` is an
         * instant by contract, but a spec that writes a display time there would otherwise commit this
         * route to lanes the engine then draws with no marks and no bar, which is an empty chart where
         * a table used to be.
         */
        const timed = events.filter((e) => instantOf(e.occurred_at, anchor) !== null);
        const workIds = Array.from(new Set(timed.map((e) => e.work_id))).sort();
        if (timed.length >= MIN_TIMELINE_EVENTS && workIds.length >= MIN_TIMELINE_LANES) {
            const { items, capped } = cap(workIds, MAX_TIMELINE_LANES);
            return { kind: 'timeline', entity: primary, fields: ['work_id', 'occurred_at'], items, capped };
        }
        return {
            kind: 'timeline', entity: primary, reason: 'below_minimum', fallback: 'table',
            detail: \`\${workIds.length} work ids and \${timed.length} placeable events of \${events.length}; needs \${MIN_TIMELINE_LANES} lanes or \${MIN_TIMELINE_EVENTS} events\`,
        };
    }
    /**
     * A BAND OF FIGURES above the screen's own content: how many, how much, how many are late.
     *
     * ## Why this kind exists
     *
     * Every other kind in the engine answers "what happened". A list of six pay applications
     * carrying six amounts never said what the six came to. A screen of five checked calculations
     * was four fifths white space. Neither is a layout fault: no kind in the engine was asking the
     * question a person actually opens the screen with, which is how it is going.
     *
     * ## Why the figures are DERIVED and not read from the spec
     *
     * The producer brief already asks for ceilings, targets and units. Measured across two real
     * client specs, three fields out of a hundred and forty one carried one. An instruction a
     * producer follows two percent of the time is not a mechanism, so this band asks the spec for
     * nothing. It counts and adds the rows that are already on the screen, which is a thing the
     * engine can always do and can always be checked on.
     *
     * Where a ceiling IS stated, \`past_limit\` uses it. That is the one figure that gets better when
     * a producer does what the brief asks, and it is absent rather than invented when they do not.
     *
     * ## Tone comes from the figure
     *
     * \`status_pills\` colors a tile because of which category it is. A band colors a tile because of
     * what its number IS: a nonzero count of work in the attention state is bad, a zero is fine,
     * and a total has no tone at all. That is the difference between color as a label and color as
     * a reading, and it is the only reason a band is worth adding above a table that already shows
     * the same rows.
     *
     * @param skipInState true on a screen that already draws per-status counts, so a reader is not
     *   handed the same number twice in two shapes. Decided HERE rather than in the renderer: a
     *   duplicate figure is a fact about the plan, and a test can see it.
     */
    /**
     * THE SHAPE OF THE OPERATION: who hands work to whom, and how much falls off along the way.
     *
     * Built from the event stream alone. For each work item the events are put in time order, and
     * every point where the actor changes is one handoff. Nothing here reads a role name, a title or
     * a domain word: a hub is a hub because traffic converges on it, and an approval chain narrows
     * because fewer items reach each rung, both of which are counts.
     *
     * ## Why this is not \`step_path\` or \`actor_summary\`
     *
     * \`step_path\` follows ONE work item through its causes. \`actor_summary\` counts what each actor
     * did. The number this draws is on neither box: it is on the ARROW, and it is the one a person
     * running the operation asks for. Five packets reach the project manager, four the second
     * approver, three the third, and one the final signature. No roster shows that.
     *
     * ## Direction is read off the clock, never guessed
     *
     * The first time a pair exchanges work sets which way the arrow points. Return traffic is
     * counted on the same arrow rather than drawn as a second one, because an operation where work
     * goes out for a decision and comes back is one route, not two.
     */
    function planRouteMap(events, anchor) {
        const placeable = events
            .map((e) => ({ e, at: instantOf(e.occurred_at, anchor) }))
            .filter((x) => x.at !== null);
        const byWork = new Map();
        for (const x of placeable) {
            const list = byWork.get(x.e.work_id) || [];
            list.push(x);
            byWork.set(x.e.work_id, list);
        }
        const seen = new Map();
        const resting = new Map();
        const pairs = new Map();
        const traffic = new Map();
        const note = (e) => {
            const id = String(e.actor.id);
            if (!seen.has(id)) {
                const kind = e.actor.type === 'human' ? 'human' : e.actor.type === 'system' ? 'system' : 'agent';
                seen.set(id, { id, label: String(e.actor.label || id), kind, resting: 0 });
            }
            return id;
        };
        for (const workId of Array.from(byWork.keys()).sort()) {
            const list = byWork.get(workId);
            // Ties broken on event_id so two events on the same instant order the same way every run.
            list.sort((a, b) => (a.at - b.at) || a.e.event_id.localeCompare(b.e.event_id));
            let prev = null;
            for (const x of list) {
                const id = note(x.e);
                if (prev !== null && prev !== id) {
                    const key = [prev, id].sort().join(' ');
                    const hop = pairs.get(key);
                    if (!hop)
                        pairs.set(key, { from: prev, to: id, out: 1, back: 0 });
                    else if (hop.from === prev)
                        hop.out += 1;
                    else
                        hop.back += 1;
                    traffic.set(prev, (traffic.get(prev) || 0) + 1);
                    traffic.set(id, (traffic.get(id) || 0) + 1);
                }
                prev = id;
            }
            if (prev !== null)
                resting.set(prev, (resting.get(prev) || 0) + 1);
        }
        const hops = Array.from(pairs.values());
        /*
         * ONE FLOOR, not two. A handoff is recorded against the unordered pair, so two distinct
         * handoffs cannot exist among fewer than three actors: the actor floor is arithmetic that has
         * already happened by the time this line runs. It was a second clause here until a mutation
         * check showed that breaking it changed nothing any test could see. The refusal still reports
         * the actor count, because that is the number a producer looking at a refused route wants.
         */
        if (hops.length < MIN_ROUTE_HOPS) {
            return {
                kind: 'route_map', entity: null, reason: 'below_minimum', fallback: 'list',
                detail: \`\${seen.size} actors and \${hops.length} handoffs; needs \${MIN_ROUTE_HOPS} handoffs\`,
            };
        }
        /*
         * Ordered by FIRST APPEARANCE, which is the order the work moves rather than the order the
         * counts happen to rank. Sorting by volume put the busiest hub first and made a chain that
         * starts somewhere look like one that starts in the middle.
         */
        let nodes = Array.from(seen.values());
        for (const n of nodes)
            n.resting = resting.get(n.id) || 0;
        let capped = null;
        if (nodes.length > MAX_ROUTE_NODES) {
            const total = nodes.length;
            const busiest = new Set([...nodes]
                .sort((a, b) => (traffic.get(b.id) || 0) - (traffic.get(a.id) || 0) || a.id.localeCompare(b.id))
                .slice(0, MAX_ROUTE_NODES)
                .map((n) => n.id));
            nodes = nodes.filter((n) => busiest.has(n.id));
            capped = { shown: nodes.length, total };
        }
        const kept = new Set(nodes.map((n) => n.id));
        const drawn = hops.filter((h) => kept.has(h.from) && kept.has(h.to));
        return {
            kind: 'route_map',
            entity: null,
            fields: ['work_id', 'occurred_at'],
            items: nodes.map((n) => n.id),
            capped,
            route: { nodes, hops: drawn },
        };
    }
    function planKpiBand(entity, anchor, now, skipInState, shownColumns) {
        if (entity.rows.length < MIN_KPI_ROWS) {
            return {
                kind: 'kpi_band', entity: entity.key, reason: 'below_minimum', fallback: 'none',
                detail: \`\${entity.rows.length} rows; needs \${MIN_KPI_ROWS} before a summary says more than the rows\`,
            };
        }
        const noun = entity.plural || entity.label || entity.key;
        const tiles = [];
        const fields = [];
        // The denominator, first, because every other figure on the band is read against it.
        tiles.push({
            measure: 'count', field: null, state: null, figure: entity.rows.length, tone: null,
            from: \`count the rows of \${noun}\`,
        });
        if (!skipInState) {
            const att = attentionState(entity);
            if (att) {
                const n = rowsInState(entity, att.field, att.value);
                fields.push(att.field);
                tiles.push({
                    measure: 'in_state', field: att.field, state: att.value, figure: n,
                    tone: n > 0 ? 'bad' : 'ok',
                    from: \`count the rows whose \${att.field} is "\${att.value}"\`,
                });
            }
        }
        for (const f of measuredFields(entity)) {
            const { over, warned } = rowsPastLimit(entity, f);
            if (over === 0 && warned === 0)
                continue;
            fields.push(f.key);
            tiles.push({
                measure: 'past_limit', field: f.key, state: null, figure: over,
                tone: over > 0 ? 'bad' : 'attention',
                from: \`count the rows whose \${f.key} is over \${f.max}\`,
            });
        }
        /*
         * ONLY AMOUNTS THE SCREEN ACTUALLY SHOWS.
         *
         * The pay applications screen lists \`current payment due\` and carries two other amounts on
         * the entity. The band totalled the contract sum, printed "add the contract_total column",
         * and the reader looking for that column could not find it. The recount line is the band's
         * whole warrant, so a figure a reader cannot follow on the page they are on is the wrong
         * figure however interesting it is, and the column they CAN follow is usually the one the
         * screen chose to show for the same reason.
         *
         * A screen that declares no columns of its own shows the entity's, and then every amount is
         * on the page and every one of them is fair game.
         */
        const visible = shownColumns.length ? shownColumns : entity.columns;
        const amounts = visible.length
            ? moneyFields(entity).filter((f) => visible.includes(f.key))
            : moneyFields(entity);
        for (const f of amounts) {
            const { total, rows } = sumOfField(entity, f.key);
            if (rows < MIN_KPI_SUM_ROWS)
                continue;
            fields.push(f.key);
            tiles.push({
                measure: 'sum', field: f.key, state: null, figure: total, tone: null,
                from: \`add the \${f.key} column across \${rows} of \${entity.rows.length} rows\`,
            });
        }
        const nowAt = instantOf(now, anchor);
        const earliest = nowAt === null ? null : earliestInstant(entity, anchor);
        if (earliest && nowAt !== null && nowAt > earliest.at) {
            fields.push(earliest.field);
            tiles.push({
                measure: 'oldest', field: earliest.field, state: null, figure: nowAt - earliest.at,
                /*
                 * No tone. A duration is neither good nor bad until something states the line it is
                 * measured against, and this band will not invent that line to get a red tile.
                 */
                tone: null,
                from: \`the earliest \${earliest.field} of \${earliest.rows} rows, measured against now\`,
            });
        }
        /*
         * A band of one figure is the row count with a border around it, which is noise above a table
         * that already shows the rows. Two is the point at which the figures relate to each other.
         */
        if (tiles.length < 2) {
            return {
                kind: 'kpi_band', entity: entity.key, reason: 'no_candidate_data', fallback: 'none',
                detail: 'only a row count could be derived; no attention state, no stated ceiling, no amount column and no placeable time',
            };
        }
        const shown = tiles.slice(0, MAX_KPI_TILES);
        return {
            kind: 'kpi_band',
            entity: entity.key,
            fields: Array.from(new Set(fields)),
            items: shown.map((t) => (t.field ? \`\${t.measure}:\${t.field}\` : t.measure)),
            capped: tiles.length > shown.length ? { shown: shown.length, total: tiles.length } : null,
            tiles: shown,
        };
    }
    function planTargetBars(entity) {
        const measured = measuredFields(entity);
        if (!measured.length) {
            return {
                kind: 'target_bar', entity: entity.key, reason: 'no_candidate_data', fallback: 'table',
                detail: 'no meter field and no number carrying a max or target',
            };
        }
        return {
            kind: 'target_bar', entity: entity.key,
            fields: measured.map((f) => f.key),
            items: entity.rows.map((r) => String(r.id)),
            capped: null,
        };
    }
    function planComparisonBars(entity) {
        const candidates = plainNumberFields(entity)
            .map((f) => ({ f, n: rowsWithNumber(entity, f.key) }))
            .filter((c) => c.n >= MIN_BAR_ROWS)
            .sort(byCountDesc);
        if (!candidates.length) {
            const best = plainNumberFields(entity)
                .map((f) => rowsWithNumber(entity, f.key))
                .reduce((m, n) => Math.max(m, n), 0);
            return {
                kind: 'comparison_bars', entity: entity.key, reason: 'below_minimum', fallback: 'table',
                detail: \`best numeric field is filled on \${best} rows; needs \${MIN_BAR_ROWS}\`,
            };
        }
        const field = candidates[0].f;
        const rows = entity.rows.filter((r) => typeof r[field.key] === 'number').map((r) => String(r.id));
        const { items, capped } = cap(rows, MAX_BAR_ROWS);
        return { kind: 'comparison_bars', entity: entity.key, fields: [field.key], items, capped };
    }
    function planStatusPills(entity) {
        const enums = enumFields(entity);
        if (!enums.length) {
            return {
                kind: 'status_pills', entity: entity.key, reason: 'no_candidate_data', fallback: 'table',
                detail: 'no enum field',
            };
        }
        const field = enums.find((f) => f.key === entity.statusField) || enums[0];
        const values = distinctValues(entity, field.key);
        const { items, capped } = cap(values, MAX_HEADLINE_TILES);
        return { kind: 'status_pills', entity: entity.key, fields: [field.key], items, capped };
    }
    /**
     * A funnel is child rows narrowing through stages. Stages come from the DATA in order of
     * narrowing count, never from a list somebody typed, and a stage set whose counts are all equal
     * is not a funnel: it is a category breakdown wearing a funnel's shape.
     */
    function planFunnel(entity, workEntity) {
        const pointsAtWork = refFields(entity).some((f) => f.ref === workEntity);
        const enums = enumFields(entity);
        if (!workEntity || !pointsAtWork || !enums.length) {
            return {
                kind: 'funnel', entity: entity.key, reason: 'no_candidate_data', fallback: 'table',
                detail: 'not a child of the work entity, or carries no status enum',
            };
        }
        const field = enums.find((f) => f.key === entity.statusField) || enums[0];
        const counts = distinctValues(entity, field.key)
            .map((v) => ({ v, n: entity.rows.filter((r) => String(r[field.key]) === v).length }))
            .sort(byCountDesc);
        if (counts.length < MIN_FUNNEL_STAGES) {
            return {
                kind: 'funnel', entity: entity.key, reason: 'below_minimum', fallback: 'table',
                detail: \`\${counts.length} stages; needs \${MIN_FUNNEL_STAGES}\`,
            };
        }
        if (counts[0].n === counts[counts.length - 1].n) {
            return {
                kind: 'funnel', entity: entity.key, reason: 'no_variation', fallback: 'table',
                detail: \`every stage holds \${counts[0].n} rows, so nothing narrows\`,
            };
        }
        const { items, capped } = cap(counts.map((c) => c.v), MAX_FUNNEL_STAGES);
        return { kind: 'funnel', entity: entity.key, fields: [field.key], items, capped };
    }
    /** A path of steps is a causal chain: events linked by \`parent_event_id\` inside one \`work_id\`. */
    function planStepPath(events) {
        const byWork = new Map();
        for (const e of events) {
            const list = byWork.get(e.work_id) || [];
            list.push(e);
            byWork.set(e.work_id, list);
        }
        const chained = Array.from(byWork.entries())
            .map(([work, list]) => ({ work, n: list.filter((e) => e.parent_event_id !== null).length + 1 }))
            .filter((c) => c.n >= MIN_PATH_STEPS)
            .sort((a, b) => (b.n - a.n) || a.work.localeCompare(b.work));
        if (!chained.length) {
            return {
                kind: 'step_path', entity: null, reason: 'below_minimum', fallback: 'list',
                detail: \`no work item has \${MIN_PATH_STEPS} causally linked events\`,
            };
        }
        return {
            kind: 'step_path', entity: null,
            fields: ['parent_event_id', 'status', 'occurred_at'],
            items: chained.map((c) => c.work), capped: null,
        };
    }
    /** Rows a person must act on: an entity action with a \`when\`, and rows that match it. */
    function planDecisionCards(entities) {
        const pending = [];
        const fields = new Set();
        for (const entity of entities) {
            for (const action of entity.actions) {
                if (!action.when)
                    continue;
                for (const [k, v] of Object.entries(action.when)) {
                    fields.add(k);
                    for (const row of entity.rows) {
                        const match = Array.isArray(v) ? v.map(String).includes(String(row[k])) : String(row[k]) === String(v);
                        const id = \`\${entity.key}:\${String(row.id)}\`;
                        if (match && !pending.includes(id))
                            pending.push(id);
                    }
                }
            }
        }
        if (!pending.length) {
            return {
                kind: 'decision_cards', entity: null, reason: 'no_candidate_data', fallback: 'none',
                detail: 'no entity action declares a \`when\`, or no row matches one',
            };
        }
        return { kind: 'decision_cards', entity: null, fields: [...fields].sort(), items: pending, capped: null };
    }
    /**
     * Who did what, built from \`events\` rather than from the plan's roster.
     *
     * Guard 4 of the rules: never show an empty state the data contradicts. The old engine printed
     * "the plan names no agents" on a screen whose own activity log named twelve, because it read
     * \`agents\` and the scaffold had left it empty.
     */
    function planActorSummary(events) {
        const actors = Array.from(new Set(events.map((e) => e.actor.id))).sort();
        if (!actors.length) {
            return {
                kind: 'actor_summary', entity: null, reason: 'no_candidate_data', fallback: 'none',
                detail: 'the spec records no events, so nobody has acted',
            };
        }
        const tiers = Array.from(new Set(events.map((e) => e.autonomy_tier)));
        return {
            kind: 'actor_summary', entity: null,
            // The tier bar is part of this block only when it would carry information.
            fields: tiers.length >= MIN_TIER_SEGMENTS ? ['actor', 'autonomy_tier'] : ['actor'],
            items: actors, capped: null,
        };
    }
    /** Long text is quoted, never charted. Decided on the VALUES present, not on the field name. */
    function planQuoteBlocks(entity) {
        const keys = entity.fields
            .filter((f) => f.type === 'text')
            .filter((f) => entity.rows.some((r) => typeof r[f.key] === 'string' && r[f.key].length >= QUOTE_BLOCK_MIN_CHARS))
            .map((f) => f.key);
        if (!keys.length)
            return null;
        return { kind: 'quote_block', entity: entity.key, fields: keys, items: [], capped: null };
    }
    /* ------------------------------------------------------------------ assembly */
    function isSkipped(b) {
        return b.reason !== undefined;
    }
    /**
     * Build the plan.
     *
     * Screens keep the order and types the spec declares; this decides what each one DRAWS, in the
     * analysis order the rules set out (summary before detail on every screen).
     */
    function visualPlan(spec) {
        const entities = entitiesOf(spec);
        const events = spec.events || [];
        const primary = primaryWorkEntity(entities, events);
        const now = latestEventTime(events);
        /*
         * The anchor comes from the spec, in this order: the latest event, then the moment the spec was
         * generated. Both are instants by contract. A spec with neither gets no anchor, and its bare
         * clocks stay unplaceable, which is the honest outcome: placing them would mean inventing a day.
         */
        const anchor = anchorOf(now) || anchorOf((spec.source && spec.source.generated_at) || null);
        const timeline = planTimeline(entities, events, primary, anchor);
        const decisions = planDecisionCards(entities);
        const actors = planActorSummary(events);
        const steps = planStepPath(events);
        const route = planRouteMap(events, anchor);
        const global = [];
        const globalSkipped = [];
        for (const b of [decisions, actors])
            (isSkipped(b) ? globalSkipped : global).push(b);
        const screens = screensOf(spec).map((screen) => {
            const blocks = [];
            const skipped = [];
            const push = (b) => {
                if (isSkipped(b))
                    skipped.push(b);
                else
                    blocks.push(b);
            };
            const entity = entities.find((e) => e.key === screen.entity) || null;
            if (screen.type === 'home') {
                // Counts first, then measured-against-target, then the one picture of the whole, then what
                // needs a person, and the feed last. That order is the analysis the reader wants.
                const workEntity = entities.find((e) => e.key === primary);
                if (workEntity)
                    push(planStatusPills(workEntity));
                if (workEntity)
                    push(planTargetBars(workEntity));
                push(timeline);
                push(route);
                push(decisions);
                for (const child of entities)
                    push(planFunnel(child, primary));
            }
            else if (screen.type === 'schedule') {
                /*
                 * A COVERAGE BUSINESS IS A CALENDAR, so the timeline is the screen rather than a block on
                 * a home page. This deliberately reuses the SAME planned timeline the home screen gets,
                 * instead of growing a second lane builder: two ways of deciding what a lane is would
                 * drift, and the day they drift the schedule and the home page would disagree about the
                 * same shifts.
                 *
                 * The pills and the bars come first because they are the summary a reader checks before
                 * reading the lanes, which is the order the home screen already uses.
                 */
                if (entity)
                    push(planStatusPills(entity));
                if (entity)
                    push(planTargetBars(entity));
                /*
                 * Planned from the SCREEN'S OWN ENTITY, not from the global primary work entity.
                 *
                 * \`primaryWorkEntity\` ranks on events plus INBOUND references, which is the right answer
                 * for a home page and the wrong one here: on a real coverage spec the shifts point at an
                 * office, so the office outranked the shifts and the schedule drew lanes for the one
                 * record that has no times at all. A schedule screen already says what it schedules, so
                 * there is nothing to infer.
                 */
                push(planTimeline(entities, events, screen.entity || primary, anchor));
            }
            else if (screen.type === 'monitor') {
                /*
                 * A MONITOR IS ABOUT ONE MEASURE AGAINST ONE LIMIT, so the bars are the point rather than a
                 * summary above the real content. The pills come with them because "how many are open" and
                 * "how many are past the line" are the two counts a watcher reads together.
                 *
                 * No timeline: a monitor answers what is breaking NOW, and a lane chart of what already
                 * happened is a different question on the same screen.
                 */
                if (entity)
                    push(planStatusPills(entity));
                if (entity)
                    push(planTargetBars(entity));
            }
            else if (screen.type === 'list' && entity) {
                push(planTargetBars(entity));
                push(planComparisonBars(entity));
                /*
                 * Only on the screen showing the work the events are ABOUT. Events carry a \`work_id\`, so a
                 * path of steps drawn on an unrelated entity's screen is a true picture of the wrong
                 * thing: the people list showed how the shifts went, under a heading about the work.
                 */
                if (entity.key === primary)
                    push(steps);
                const matrixRefs = refFields(entity);
                if (matrixRefs.length >= 2 && plainNumberFields(entity).length >= 1) {
                    blocks.push({
                        kind: 'matrix', entity: entity.key,
                        fields: [...matrixRefs.slice(0, 2).map((f) => f.key), plainNumberFields(entity)[0].key],
                        items: entity.rows.map((r) => String(r.id)), capped: null,
                    });
                }
            }
            else if (screen.type === 'queue') {
                push(decisions);
            }
            else if (screen.type === 'roster') {
                /*
                 * The route goes ABOVE the roster. A roster answers who is involved; the route answers how
                 * the work travels between them, and the second question is the one a reader is holding
                 * when they open a screen called "who does what".
                 */
                push(route);
                push(actors);
            }
            if (entity) {
                const quote = planQuoteBlocks(entity);
                if (quote)
                    blocks.push(quote);
            }
            /*
             * THE BAND GOES FIRST, ON EVERY SCREEN THAT HAS ROWS.
             *
             * Not only on the home page. The screens that read as dry are precisely the ones that are
             * NOT the home page: a list of checked calculations, a log, a roster. None of them had a
             * branch above that put anything over their table, so whatever the table did not say, the
             * screen did not say.
             *
             * Planned LAST and moved to the front, which is not a detail. Whether the band repeats a
             * figure depends on what this screen actually drew, and that is only knowable once the
             * composition above has run. The first version of this decided from the screen's TYPE, and
             * a home screen whose status pills had been refused for want of data then lost its
             * attention count from both places at once. A composition rule that reads a label instead
             * of the result is a rule that is right until the data is thin, which is exactly when a
             * reader needs the figure most.
             *
             * A home screen takes its band from the PRIMARY work entity, because a home page is about
             * the work rather than about whichever entity the screen happens to name.
             */
            const bandSource = screen.type === 'home'
                ? (entities.find((e) => e.key === primary) || entity)
                : entity;
            /*
             * THROUGH THE SCREEN'S OWN NARROWING CLAUSE, which is not a refinement.
             *
             * The first version counted the entity. A math review screen declaring
             * \`{ check_type: 'arithmetic' }\` shows five of seventeen checks, and the band over it read
             * "17 Verification Checks" above a table of five, with a recount line instructing the
             * reader to count rows that are not on the page. Every figure on such a screen was wrong
             * in the same direction, and the tile that says how to check itself was the proof.
             *
             * A home screen has no clause of its own, so this is the identity there.
             */
            const bandEntity = bandSource ? entityOnScreen(bandSource, screen.where) : null;
            if (bandEntity) {
                const drawsPills = blocks.some((b) => b.kind === 'status_pills' && b.entity === bandEntity.key);
                const band = planKpiBand(bandEntity, anchor, now, drawsPills, screen.columns);
                if (isSkipped(band))
                    skipped.push(band);
                else
                    blocks.unshift(band);
            }
            return { screen: screen.id, type: screen.type, blocks, skipped };
        });
        return {
            version: 1,
            now,
            anchor,
            primaryWorkEntity: primary,
            screens,
            global,
            globalSkipped,
        };
    }
    return { visualPlan: visualPlan, primaryWorkEntity: primaryWorkEntity, instantOf: instantOf, MIN_BAR_ROWS: MIN_BAR_ROWS, safeDemoRecap: safeDemoRecap };
  })();

  var esc = function (v) {
    return v === null || v === undefined ? '' : String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  };
  var slug = function (v) { return String(v).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''); };
  var ICONS = {
    home: '<path d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/>',
    calendar: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>',
    check: '<circle cx="12" cy="12" r="9"/><path d="m8 12 3 3 5-6"/>',
    grid: '<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M3 9h18M9 3v18"/>',
    people: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c.6-3.4 3.2-5.5 6.5-5.5s5.9 2.1 6.5 5.5M16 4.8a3.5 3.5 0 0 1 0 6.4M18.5 14.8c1.6.9 2.7 2.6 3 5.2"/>',
    list: '<path d="M4 6h16M4 12h16M4 18h10"/>',
    doc: '<path d="M6 3h9l4 4v14H6zM14 3v5h5M9 13h7M9 17h7"/>',
    shield: '<path d="M12 3 4.5 6v6c0 4.5 3.1 7.7 7.5 9 4.4-1.3 7.5-4.5 7.5-9V6z"/>',
    flow: '<circle cx="5" cy="6" r="2"/><circle cx="19" cy="6" r="2"/><circle cx="12" cy="18" r="2"/><path d="M7 6h10M6 8l5 8M18 8l-5 8"/>',
    dot: '<circle cx="12" cy="12" r="3"/>'
  };
  var icon = function (name, size) {
    return '<svg width="' + (size || 18) + '" height="' + (size || 18) + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + (ICONS[name] || ICONS.dot) + '</svg>';
  };
  var LOCK = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>';

  // ---- the trust vocabulary -------------------------------------------------
  // These three tables are the engine's half of the demo-spec contract. The
  // spec declares the same unions (ACTION_LIFECYCLE, AUTONOMY_TIERS,
  // DEMO_ENVIRONMENTS); these decide how each value is shown. They live here,
  // not in any one project's spec, so every generated demo inherits them.

  // The ONE sentence that says this is not a real system. Declared once and
  // rendered by strip() so the success page and the error page cannot drift
  // into saying different things, or into one of them saying nothing.
  var SIMULATED = 'Simulated, not live';

  // The screen key the engine uses when it has to add the trust timeline
  // itself. Double underscore so it cannot collide with a spec-authored key.
  var TRUST_SCREEN = '__trust';

  // The full action lifecycle. \`done: true\` is granted to exactly one state.
  var STATUS = {
    proposed:  { label: 'Proposed',  tone: '',       done: false },
    queued:    { label: 'Queued',    tone: '',       done: false },
    executing: { label: 'Executing', tone: 'live',   done: false },
    succeeded: { label: 'Succeeded', tone: 'ok',     done: true },
    failed:    { label: 'Failed',    tone: 'danger', done: false },
    canceled:  { label: 'Canceled',  tone: 'faded',  done: false },
    reverted:  { label: 'Reverted',  tone: 'danger', done: false }
  };

  /*
   * Resolve a status, failing LOUD rather than silent.
   *
   * Two deliberate choices, both of which exist to honor the standard's
   * hard gate that a demo never claims an action completed when it did not:
   *
   * 1. An unrecognized status renders as "Unrecognized state" in the danger
   *    tone. It does NOT fall back to succeeded, and it does not fall back to
   *    a neutral pill either, because a reader skims neutral as "fine".
   * 2. hasOwnProperty, not \`STATUS[s] ||\`. A spec carrying the string
   *    "constructor" or "toString" would otherwise find a truthy object on the
   *    prototype chain and render a function's source as the label.
   */
  function statusOf(s) {
    return Object.prototype.hasOwnProperty.call(STATUS, s)
      ? STATUS[s]
      : { label: 'Unrecognized state', tone: 'danger', done: false };
  }

  // What each autonomy tier actually permitted. Plain words, because "A3"
  // alone tells a viewer nothing about what the agent was allowed to do.
  var TIERS = {
    A0: 'A0 · observed only',
    A1: 'A1 · suggested, a person acted',
    A2: 'A2 · acted after a person approved',
    A3: 'A3 · acted alone, a person can undo it',
    A4: 'A4 · acted alone, no undo'
  };
  function tierOf(t) {
    return Object.prototype.hasOwnProperty.call(TIERS, t) ? TIERS[t] : String(t || 'tier not stated');
  }

  // ---- data helpers ---------------------------------------------------------
  var ent = function (key) { return SPEC.entities[key]; };
  var rowsOf = function (key) { return ROWS[key] || []; };
  var field = function (ekey, fkey) { return (ent(ekey).fields || []).find(function (f) { return f.key === fkey; }); };
  var find = function (ekey, id) { return rowsOf(ekey).find(function (r) { return r.id === id; }); };
  var matches = function (row, where) {
    return Object.keys(where || {}).every(function (k) {
      var w = where[k];
      return Array.isArray(w) ? w.indexOf(row[k]) >= 0 : row[k] === w;
    });
  };
  var pick = function (ekey, where) { return rowsOf(ekey).filter(function (r) { return matches(r, where); }); };
  var routeOf = function (ekey, row) { return slug(ekey) + '-' + slug(row.id); };

  // Plain text for one field. Refs resolve to the title of the row they point at.
  function text(ekey, fkey, row) {
    var f = field(ekey, fkey), v = row[fkey];
    if (!f) return v === undefined ? '' : String(v);
    if (f.type === 'private') return 'private';
    if (v === null || v === undefined || v === '') return '';
    if (f.type === 'ref') { var t = find(f.ref, v); return t ? title(f.ref, t) : String(v); }
    if (f.type === 'bool') return v ? 'Yes' : 'No';
    if (f.type === 'meter' || f.type === 'number') return v + (f.unit ? ' ' + f.unit : '');
    return String(v);
  }
  function fill(tpl, ekey, row) {
    return String(tpl || '').replace(/\\{(\\w+)\\}/g, function (_, k) { return k === 'persona' ? SPEC.app.persona.name : ekey ? text(ekey, k, row) : ''; });
  }
  function title(ekey, row) {
    var t = ent(ekey).title || 'id';
    return t.indexOf('{') >= 0 ? fill(t, ekey, row) : text(ekey, t, row) || String(row.id);
  }
  /*
   * IS THIS VALUE PAST WHAT THE BUSINESS SAID IT ALLOWS?
   *
   * One definition, two readers: the meter draws itself \`over\`, and the monitor screen sorts by
   * it. Written twice they would drift, and the day they drifted a row would look fine on one
   * screen and be flagged on another, which is worse than either answer alone.
   *
   * \`warn\` is a value the business asked to be told about BEFORE the limit, so reaching it counts.
   * The limit itself only counts once it is passed, because landing exactly on a target is
   * meeting it, not missing it.
   */
  function overLimit(f, v) {
    if (!f || v === null || v === undefined || v === '') return false;
    var n = Number(v);
    if (!isFinite(n)) return false;
    if (f.warn !== undefined && f.warn !== null && n >= Number(f.warn)) return true;
    return n > Number(f.max === undefined || f.max === null ? 100 : f.max);
  }

  // HTML for one field.
  function show(ekey, fkey, row) {
    var f = field(ekey, fkey), v = row[fkey];
    if (!f) return esc(v);
    if (f.type === 'private') return '<span class="private">' + LOCK + esc(f.shown_as || 'Private. Never shared.') + '</span>';
    if (v === null || v === undefined || v === '') return '<span class="note">' + esc(f.empty || '—') + '</span>';
    if (f.type === 'ref') {
      var t = find(f.ref, v);
      return t ? '<a href="#' + routeOf(f.ref, t) + '">' + esc(title(f.ref, t)) + '</a>' : esc(v);
    }
    if (f.type === 'enum') {
      var tone = (f.tones || {})[v] || '';
      return '<span class="pill ' + esc(tone) + '">' + esc((f.labels || {})[v] || v) + '</span>';
    }
    if ((f.type === 'meter' || f.type === 'number') && targetPlanned(ekey, fkey)) {
      var tb = vTargetBar(ekey, fkey, row);
      if (tb) return tb;
    }
    if (f.type === 'meter') {
      var pct = Math.max(0, Math.min(100, (Number(v) / (f.max || 100)) * 100));
      return '<span class="meter' + (overLimit(f, v) ? ' over' : '') + '"><span class="track"><span class="fill" style="display:block;width:' + pct.toFixed(0) + '%"></span></span>' + esc(v) + (f.unit ? ' ' + esc(f.unit) : '') + '</span>';
    }
    if (f.type === 'number') return '<span class="num">' + esc(v) + (f.unit ? ' ' + esc(f.unit) : '') + '</span>';
    /*
     * An AMOUNT and a PLACE.
     *
     * Both go through \`esc\` like every other branch here, and that is not a formality: this page
     * is served to strangers on a public link, and the currency comes from a note a student wrote
     * in their own data model.
     *
     * The amount is grouped with separators and the currency sits before it, because a budget
     * read without its thousands marks is a number nobody can check at a glance. The place is
     * text, not a map: no data model here states coordinates, and a map drawn from a place NAME
     * would be geography this engine invented.
     */
    if (f.type === 'money') {
      var amount = Number(v);
      var shown = isFinite(amount) ? amount.toLocaleString('en-US') : String(v);
      return '<span class="num money">' + (f.currency ? esc(f.currency) + ' ' : '') + esc(shown) + '</span>';
    }
    if (f.type === 'geo') return '<span class="place">' + esc(v) + '</span>';
    if (f.type === 'who') return '<span class="who ' + (v === 'human' ? 'human' : '') + '">' + (v === 'human' ? 'Person' : 'Agent') + '</span>';
    var plain = text(ekey, fkey, row);
    return plain.length <= 18 ? '<span style="white-space:nowrap">' + esc(plain) + '</span>' : esc(plain);
  }
  var label = function (ekey, fkey) { var f = field(ekey, fkey); return f ? f.label : fkey; };
  var columnsOf = function (ekey, drop) {
    var e = ent(ekey);
    var cols = e.columns || (e.fields || []).filter(function (f) { return f.type !== 'private'; }).slice(0, 5).map(function (f) { return f.key; });
    return cols.filter(function (c) { return c !== drop; });
  };

  function table(ekey, rows, cols) {
    if (!rows.length) return '<div class="empty">Nothing here in this sample.</div>';
    var e = ent(ekey), tkey = e.title && e.title.indexOf('{') < 0 ? e.title : null;
    var h = '<div class="scroll"><table><thead><tr>';
    if (!tkey || cols.indexOf(tkey) < 0) h += '<th scope="col">' + esc(e.label) + '</th>';
    cols.forEach(function (c) { h += '<th scope="col">' + esc(label(ekey, c)) + '</th>'; });
    h += '</tr></thead><tbody>';
    rows.forEach(function (r) {
      h += '<tr>';
      var link = '<a href="#' + routeOf(ekey, r) + '">' + esc(title(ekey, r)) + '</a>';
      if (!tkey || cols.indexOf(tkey) < 0) h += '<td class="title">' + link + '</td>';
      cols.forEach(function (c) { h += c === tkey ? '<td class="title">' + link + '</td>' : '<td data-label="' + esc(label(ekey, c)) + '">' + show(ekey, c, r) + '</td>'; });
      h += '</tr>';
    });
    return h + '</tbody></table></div>';
  }

  // ---- actions (the only thing that changes state) --------------------------
  function toast(msg) {
    var t = document.getElementById('toast');
    t.textContent = msg;
    clearTimeout(toast.timer);
    toast.timer = setTimeout(function () { t.textContent = ''; }, 5000);
  }
  function logEvent(msg, ekey, row) {
    var L = SPEC.app.log;
    if (!L || !ROWS[L.entity]) return;
    var ev = { id: 'demo-' + (ROWS[L.entity].length + 1) };
    ev[L.time] = 'Just now'; ev[L.actor] = SPEC.app.persona.name; ev[L.kind] = 'human'; ev[L.text] = msg;
    if (L.link) {
      var lf = field(L.entity, L.link);
      if (lf && lf.ref === ekey) ev[L.link] = row.id;
      else if (lf) { var via = (ent(ekey).fields || []).find(function (f) { return f.type === 'ref' && f.ref === lf.ref; }); if (via) ev[L.link] = row[via.key]; }
    }
    ROWS[L.entity].unshift(ev);
  }
  function act(ekey, id, action) {
    var row = find(ekey, id);
    if (!row || !action) return;
    Object.keys(action.set || {}).forEach(function (k) { row[k] = action.set[k] === '{persona}' ? SPEC.app.persona.name : action.set[k]; });
    // "also" lets one decision ripple: approving here changes a row over there.
    (action.also || []).forEach(function (x) {
      var where = {};
      Object.keys(x.where || {}).forEach(function (k) { var m = /^\\{(\\w+)\\}$/.exec(String(x.where[k])); where[k] = m ? (m[1] === 'id' ? row.id : row[m[1]]) : x.where[k]; });
      pick(x.entity, where).forEach(function (r) { Object.keys(x.set || {}).forEach(function (k) { r[k] = x.set[k]; }); });
    });
    if (action.log) logEvent(fill(action.log, ekey, row), ekey, row);
    render();
    if (action.toast) toast(fill(action.toast, ekey, row));
  }
  var ACTIONS = [];
  function actionButtons(ekey, row, actions) {
    return (actions || []).filter(function (a) { return matches(row, a.when); }).map(function (a) {
      ACTIONS.push({ ekey: ekey, id: row.id, action: a });
      return '<button type="button" class="btn ' + (a.tone === 'primary' ? 'primary' : '') + '" data-act="' + (ACTIONS.length - 1) + '">' + esc(a.label) + '</button>';
    }).join('');
  }

  // ---- screens --------------------------------------------------------------
  function fromLine(s) {
    var src = s.from || [];
    return src.length ? '<p class="from">In the plan: ' + src.map(esc).join(', ') + (s.release ? ' · ships in ' + esc(s.release) : '') + '</p>' : '';
  }
  /**
   * ONE HOOK FOR THE BAND, rather than eleven.
   *
   * Every screen type's renderer calls \`head\`, and the screens that read as dry are exactly the
   * ones with no composition branch of their own: a list of checked calculations, a log, a
   * roster. Adding the band to each renderer would have reached the home page first and those
   * screens last, which is backwards. Here it reaches all of them at once, and a screen whose
   * entity has too few rows gets nothing, because the plan declined to emit a block.
   *
   * \`CURRENT\` is the screen being drawn, set immediately before the renderer is called. On the
   * fallback route it is a name no plan matches, so \`planFor\` returns null and the page comes
   * up exactly as it did before: the band is never the reason a screen fails to render.
   */
  function head(s, extra) {
    var band = '';
    try { band = vKpis(blockOf(planFor(CURRENT), 'kpi_band')); } catch (err) {
      if (window.console && console.warn) console.warn('[demo] band skipped:', err && err.message);
    }
    return '<div class="head"><div><h1>' + esc(fill(s.title, null, {})) + '</h1>' + (s.subtitle ? '<p>' + esc(fill(s.subtitle, null, {})) + '</p>' : '') + fromLine(s) + '</div>' + (extra || '') + '</div>' + band;
  }
  function queueCards(sid, limit) {
    var q = SPEC.screens[sid], rows = pick(q.entity, q.pending);
    if (limit) rows = rows.slice(0, limit);
    return rows.map(function (r) {
      // \`qcard\` is the hook the visual audit scores a decision by. Without a name of its own, a
      // decision card is just another \`.card.att\` and a rubric cannot tell it from a tip box.
      var h = '<section class="card pad att qcard"><div class="card-head" style="padding:0;border:0"><h2>' + esc(fill(q.card_title || '{id}', q.entity, r)) + '</h2><span class="pill attention">Waiting on ' + esc(SPEC.app.persona.name) + '</span></div>';
      if (q.summary) h += '<p style="font-size:15px">' + esc(fill(q.summary, q.entity, r)) + '</p>';
      /*
       * A DRAFT IS QUOTED, not squeezed into a definition list.
       *
       * The one fact on these cards that a person actually reads before deciding is the message
       * the agent prepared, and it arrived as the right-hand half of a two-column row, wrapping
       * six lines deep against its own label. The reference sets it in a sunken block of its
       * own, which is what tells a reader "this is the thing you are approving".
       */
      var facts = (q.facts || []).filter(function (k) { return String(r[k] == null ? '' : r[k]).length <= 120; });
      var quoted = (q.facts || []).filter(function (k) { return String(r[k] == null ? '' : r[k]).length > 120; });
      if (facts.length) h += '<dl class="facts">' + facts.map(function (k) { return '<dt>' + esc(label(q.entity, k)) + '</dt><dd>' + show(q.entity, k, r) + '</dd>'; }).join('') + '</dl>';
      h += quoted.map(function (k) {
        return '<figure class="quote"><figcaption>' + esc(label(q.entity, k)) + '</figcaption><blockquote>' +
          esc(String(r[k])) + '</blockquote></figure>';
      }).join('');
      h += '<div class="actions">' + actionButtons(q.entity, r, q.actions) + (q.rule ? '<span class="note">' + esc(q.rule) + '</span>' : '') + '</div></section>';
      return h;
    }).join('');
  }
  /**
   * The activity list, built from the EVENTS rather than from a log table.
   *
   * Every spec carries events by contract, and each one already holds what a reader asks of an
   * activity line and a log row rarely has: who acted and whether they were a person, the tier
   * the action was taken at, whether it was held for someone, why it happened, and which piece
   * of work it belongs to. A log table carries a sentence and a name.
   *
   * So this is the richer of the two whenever events exist, and \`feedList\` stays for the specs
   * that have a log table and no events. The detail line is \`reason_summary\`, which the contract
   * already calls narrative rather than audit truth, and that is exactly its job here.
   */
  function vActivity(limit) {
    var evs = (SPEC.events || []).slice().sort(function (p, q) {
      return (msOf(q.occurred_at) || 0) - (msOf(p.occurred_at) || 0);
    });
    if (!evs.length) return '';
    if (limit) evs = evs.slice(0, limit);
    return '<ol class="feed trace">' + evs.map(function (e) {
      var t = msOf(e.occurred_at);
      var human = e.actor && e.actor.type === 'human';
      var held = e.approval && e.approval.required && e.approval.status === 'pending';
      var hit = workRow(e.work_id, PLAN ? PLAN.primaryWorkEntity : null);
      var chips = '<span class="who' + (human ? ' human' : '') + '">' + (human ? 'Person' : 'Agent') + '</span>' +
        (e.autonomy_tier ? '<span class="chip">' + esc(e.autonomy_tier) + '</span>' : '') +
        (e.risk_level === 'high' ? '<span class="chip">high risk</span>' : '') +
        (held ? '<span class="chip hold">Waiting on ' + esc(e.approval.assigned_to || 'a person') + '</span>' : '') +
        (e.status === 'failed' ? '<span class="chip bad">failed</span>' : '') +
        (hit.row ? '<a href="#' + esc(routeOf(hit.key, hit.row)) + '">' + clip(subjectOf(title(hit.key, hit.row)), 28) + '</a>' : '');
      return '<li class="' + (e.status === 'failed' ? 'bad' : held ? 'held' : '') + '">' +
        '<time>' + esc(t === null ? '' : clockLabel(t)) + '</time>' +
        '<div><b>' + esc(e.action) + '</b>' +
        // 110, because the line is a reason and not the record: the full sentence is on the
        // event itself, and at 160 a seven-entry list ran a screen and a half deep.
        (e.reason_summary ? '<p class="why">' + clip(e.reason_summary, 110) + '</p>' : '') +
        '<div class="meta"><strong>' + esc(e.actor ? e.actor.label : 'the system') + '</strong>' + chips + '</div></div></li>';
    }).join('') + '</ol>';
  }

  function feedList(sid, limit) {
    var f = SPEC.screens[sid], rows = rowsOf(f.entity);
    if (limit) rows = rows.slice(0, limit);
    if (!rows.length) return '<div class="empty">No activity in this sample.</div>';
    return '<ol class="feed">' + rows.map(function (r) {
      var who = r[f.kind] === 'human' ? 'human' : 'agent';
      return '<li><time>' + esc(r[f.time]) + '</time><div>' + esc(r[f.text]) + '<div class="meta"><span class="who ' + (who === 'human' ? 'human' : '') + '">' + (who === 'human' ? 'Person' : 'Agent') + '</span>' + '<span>' + esc(r[f.actor]) + '</span>' + (f.link && r[f.link] ? show(f.entity, f.link, r) : '') + '</div></div></li>';
    }).join('') + '</ol>';
  }

  /* ------------------------------------------------------------------ the visuals
   *
   * Everything below DRAWS. What to draw was already decided by VISUAL.visualPlan (inlined
   * above from the TypeScript that is unit tested against six fixtures), so nothing here
   * inspects the domain or re-decides anything. If a block is absent from the plan, the block
   * is not drawn and whatever this screen did before stands: that is the fallback the rules
   * promise, and it is why every call site below is guarded rather than assumed.
   */
  function planFor(sid) {
    if (!PLAN || !PLAN.screens) return null;
    for (var i = 0; i < PLAN.screens.length; i++) if (PLAN.screens[i].screen === sid) return PLAN.screens[i];
    return null;
  }
  function blockOf(sp, kind) {
    if (!sp) return null;
    for (var i = 0; i < sp.blocks.length; i++) if (sp.blocks[i].kind === kind) return sp.blocks[i];
    return null;
  }
  function globalBlock(kind) {
    if (!PLAN) return null;
    for (var i = 0; i < PLAN.global.length; i++) if (PLAN.global[i].kind === kind) return PLAN.global[i];
    return null;
  }
  /*
   * ONE time parser for the whole demo: the rules' own, inlined above.
   *
   * A second copy here is exactly how a lane and the marks drawn on it end up disagreeing about
   * what day it is. And \`Date.parse\` is the wrong parser for the strings a spec actually holds:
   * it reads a yearless "Nov 22, 1:20 PM" as the year 2001, so lanes land 25 years before the
   * demo's own \`now\`, and it reads a zoneless time in the VIEWER's timezone, so one demo would
   * draw differently for a client in Denver and one in Berlin. It survives only as the fallback
   * for a demo whose rules bundle failed to load, which is already back to tables.
   */
  function msOf(v) {
    if (typeof VISUAL !== 'undefined' && VISUAL && VISUAL.instantOf) {
      return VISUAL.instantOf(v, PLAN ? PLAN.anchor : null);
    }
    var t = Date.parse(v);
    return isNaN(t) ? null : t;
  }
  function numOf(v) { return typeof v === 'number' && isFinite(v) ? v : null; }
  /** A short clock label. The spec's own display strings are used where it has them. */
  function clockLabel(ms) {
    var d = new Date(ms);
    var h = d.getUTCHours(), m = d.getUTCMinutes();
    var ap = h < 12 ? 'AM' : 'PM', hh = h % 12; if (hh === 0) hh = 12;
    return hh + ':' + (m < 10 ? '0' : '') + m + ' ' + ap;
  }
  /** \`{shown} of {total}\` plus a way to the rest, whenever a cap trimmed a block. */
  function cappedNote(b, href) {
    if (!b.capped) return '';
    return '<p class="cap-note">Showing ' + b.capped.shown + ' of ' + b.capped.total +
      (href ? '. <a href="#' + esc(href) + '">See all</a>' : '.') + '</p>';
  }
  /** Shorten to fit the label gutter, then escape: cutting escaped text can split an entity. */
  /**
   * The subject of a composed title: "Mosswick Dental · 8:30 AM CST-2:30 PM CST" is about
   * Mosswick Dental. Used where there is room for a name and not for the whole title.
   *
   * Unescaped, because the one caller passes the result to \`clip\`, which escapes.
   */
  function subjectOf(t) {
    var s = String(t === null || t === undefined ? '' : t);
    var cut = s.indexOf(' · ');
    return cut > 0 ? s.slice(0, cut) : s;
  }
  function clip(v, n) {
    var t = String(v === null || v === undefined ? '' : v);
    return esc(t.length > n ? t.slice(0, n - 1).replace(/[\\s·-]+$/, '') + '…' : t);
  }
  function chartHead(t, takeaway) {
    // Composed titles start from a field key or an entity label, which are lower case in most
    // specs, so the heading read "hours by person". Sentence case is applied here rather than in
    // CSS because text-transform would also shout an acronym the spec capitalised on purpose.
    t = String(t || ''); t = t.charAt(0).toUpperCase() + t.slice(1);
    return '<div class="chart-head"><h3>' + esc(t) + '</h3>' + (takeaway ? '<p>' + esc(takeaway) + '</p>' : '') + '</div>';
  }

  /**
   * Does the plan want this field drawn against its target?
   *
   * Asked by the table cell rather than decided there, so the rule stays in one place. Without
   * this the plan emitted \`target_bar\` blocks that nothing read: the meter rendered as a bare
   * bar with no target beside it, which is the one thing rule 2 exists to prevent.
   */
  function targetPlanned(ekey, fkey) {
    if (!PLAN) return false;
    var hit = false;
    PLAN.screens.forEach(function (sp) {
      sp.blocks.forEach(function (b) {
        if (b.kind === 'target_bar' && b.entity === ekey && b.fields.indexOf(fkey) >= 0) hit = true;
      });
    });
    return hit;
  }

  /** An entity joining two others and carrying a number, drawn rows by columns. */
  function vMatrix(b) {
    if (!b || b.fields.length < 3) return '';
    var ekey = b.entity, rowRef = b.fields[0], colRef = b.fields[1], numKey = b.fields[2];
    var rf = field(ekey, rowRef), cf = field(ekey, colRef), nf = field(ekey, numKey);
    if (!rf || !cf || !nf) return '';
    var rows = rowsOf(ekey);
    var rowVals = [], colVals = [];
    rows.forEach(function (r) {
      if (r[rowRef] !== undefined && rowVals.indexOf(String(r[rowRef])) < 0) rowVals.push(String(r[rowRef]));
      if (r[colRef] !== undefined && colVals.indexOf(String(r[colRef])) < 0) colVals.push(String(r[colRef]));
    });
    if (!rowVals.length || !colVals.length) return '';
    var labelFor = function (f, id) { var t = f.ref ? find(f.ref, id) : null; return t ? title(f.ref, t) : id; };
    var head = '<tr><th></th>' + colVals.map(function (c) { return '<th>' + esc(labelFor(cf, c)) + '</th>'; }).join('') + '</tr>';
    var body = rowVals.map(function (rv) {
      return '<tr><th scope="row">' + esc(labelFor(rf, rv)) + '</th>' + colVals.map(function (cv) {
        var hit = rows.filter(function (r) { return String(r[rowRef]) === rv && String(r[colRef]) === cv; });
        var n = hit.length ? numOf(hit[0][numKey]) : null;
        // A blank cell is a dash, not a zero: nothing recorded and zero recorded are different
        // claims, and only one of them is in the data.
        return '<td>' + (n === null ? '<span class="note">—</span>' : esc(n) + (nf.unit ? ' ' + esc(nf.unit) : '')) + '</td>';
      }).join('') + '</tr>';
    }).join('');
    return '<section class="card chart"><div class="chart-head"><h3>' +
      esc((ent(ekey).plural || ekey)) + ' by ' + esc((cf.label || colRef)) + '</h3></div>' +
      '<div class="scroller"><table class="matrix">' + head + body + '</table></div></section>';
  }

  /** Long text, quoted. Never charted, never truncated into a cell. */
  function vQuote(b, rows) {
    if (!b || !b.fields.length) return '';
    var ekey = b.entity;
    var picked = (rows || rowsOf(ekey)).slice(0, 3);
    var out = picked.map(function (r) {
      return b.fields.map(function (k) {
        var f = field(ekey, k), v = r[k];
        if (!f || f.type === 'private' || typeof v !== 'string' || !v) return '';
        return '<figure class="quote"><figcaption>' + esc(title(ekey, r)) + ' · ' + esc(f.label || k) +
          '</figcaption><blockquote>' + esc(v) + '</blockquote></figure>';
      }).join('');
    }).join('');
    return out ? '<section class="card chart"><div class="chart-head"><h3>In their own words</h3></div>' + out + '</section>' : '';
  }

  /**
   * THE ROUTE: who hands work to whom, with the volume on each arrow.
   *
   * Boxes sit in a rail in the order the work first reaches them, and each handoff is an arc
   * beneath, carrying its count. Arc depth is staggered by index so that a hub, where several
   * arcs leave one box, stays readable instead of collapsing into one thick smudge.
   *
   * ## Why a drawing rather than a list of pairs
   *
   * The number that matters here is on the ARROW. "Five reach the project manager, one reaches
   * the final signature" is a fall-off, and a fall-off is a shape. Written as rows it is five
   * numbers a reader has to hold at once and compare; drawn, it is one glance.
   *
   * ## Why not Mermaid
   *
   * A demo ships as a single file a prospect opens with no network. Mermaid would add a
   * dependency and about a hundred kilobytes to draw a graph this layer has already solved,
   * and a new dependency is a deliberate decision in this repo rather than a convenience.
   */
  function vRoute(b) {
    if (!b || !b.route || !b.route.nodes || b.route.nodes.length < 2) return '';
    var nodes = b.route.nodes, hops = b.route.hops || [];
    var at = {};
    nodes.forEach(function (n, i) { at[n.id] = i; });

    var rail = nodes.map(function (n) {
      return '<div class="rnode ' + (n.kind === 'human' ? 'human' : 'agent') + '">' +
        '<span class="kindtag">' + (n.kind === 'human' ? 'Person' : n.kind === 'system' ? 'System' : 'Agent') + '</span>' +
        '<span class="rname">' + esc(n.label) + '</span>' +
        (n.resting ? '<span class="rest"><b>' + n.resting + '</b> ended here</span>' : '') +
        '</div>';
    }).join('');

    /*
     * One viewBox unit per column, so the drawing scales with the rail above it however many
     * boxes there are and whatever width the page gives it.
     */
    var cols = nodes.length, W = cols * 100, lanes = 0;
    var arcs = hops.map(function (h, i) {
      var a = at[h.from], z = at[h.to];
      if (a === undefined || z === undefined) return '';
      var x1 = a * 100 + 50, x2 = z * 100 + 50;
      var span = Math.abs(z - a);
      var depth = 26 + (i % 3) * 16 + (span - 1) * 7;
      lanes = Math.max(lanes, depth + 16);
      var mid = (x1 + x2) / 2;
      var width = Math.max(1.2, Math.min(6, 1.2 + h.out * 0.6));
      return '<path class="arc" d="M' + x1 + ' 4 Q' + mid + ' ' + depth * 1.5 + ' ' + x2 + ' 4" ' +
        'stroke-width="' + width.toFixed(1) + '" marker-end="url(#rarrow)"></path>' +
        '<text class="arclabel" x="' + mid + '" y="' + (depth * 0.86) + '">' + h.out + '</text>' +
        (h.back ? '<text class="arcback" x="' + mid + '" y="' + (depth * 0.86 + 12) + '">' + h.back + ' back</text>' : '');
    }).join('');

    var H = lanes + 16;
    var svg = '<svg viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="How work moves between the people and agents on this route">' +
      /*
       * The head is sized in USER UNITS, not stroke widths. \`markerWidth\` defaults to scaling
       * with stroke-width, so the heaviest arc (six handoffs) grew a head twice the size of the
       * lightest one and read as a different kind of arrow. \`markerUnits="userSpaceOnUse"\`
       * holds every head the same, which is right: the weight of the line already carries the
       * volume, and the head only says which way.
       */
      '<defs><marker id="rarrow" viewBox="0 0 8 8" refX="6.5" refY="4" markerWidth="7" markerHeight="7" markerUnits="userSpaceOnUse" orient="auto">' +
      '<path d="M0 0.8 L8 4 L0 7.2 z" fill="var(--accent)" opacity=".6"></path></marker></defs>' + arcs + '</svg>';

    var twoWay = hops.filter(function (h) { return h.back > 0; }).length;
    /*
     * \`card route\`, NOT \`card chart\`. The rubric's C18 holds every \`.chart\` to carrying a now
     * line, because in this engine a chart has been a picture of things over time and a reader
     * needs placing in it. A route has no time axis: it is a flow, and a now line on it would
     * mark nothing. Taking the class and then adding C18 to the known-failures list would be
     * gaming the rubric; saying accurately what this is, is not. The \`chart-head\` styling is a
     * separate class and stays, so it still reads as one of the analysis blocks.
     */
    return '<section class="card route">' +
      chartHead('How the work travels', hops.length + (hops.length === 1 ? ' handoff' : ' handoffs') +
        ' between ' + nodes.length + (nodes.length === 1 ? ' actor' : ' actors')) +
      '<div class="rail">' + rail + '</div>' + svg +
      '<p class="rlegend">A number on an arrow is how many times work passed that way. ' +
      (twoWay ? 'Where it says <strong>back</strong>, the work returned to where it came from. ' : '') +
      '"Ended here" counts work items whose last recorded step belonged to that actor, which ' +
      'can mean finished or waiting; the record does not say which.</p>' +
      cappedNote(b) + '</section>';
  }

  /**
   * A BAND OF FIGURES under the screen title: how many, how much, how many are late.
   *
   * ## What makes this different from the tiles beside it
   *
   * \`vStatusTiles\` colors a tile because of WHICH STATE it counts. This colors a tile because
   * of WHAT ITS NUMBER IS: four items in the state the spec itself tones as needing attention
   * is red, none of them is green, and a total has no color because a total is not good or bad.
   *
   * ## The recount line
   *
   * Every tile prints how to arrive at its own figure from the table on the same screen. It is
   * not a caption and it is not decoration. A band is the one place in this engine where a
   * number appears that is not in any row, so it is the one place a reader has no way to check
   * unless the page tells them how. The plan refuses to emit a tile that cannot produce that
   * line, so if a tile is here, the line is here.
   */
  function vKpis(b) {
    if (!b || !b.tiles || !b.tiles.length) return '';
    var ekey = b.entity;
    var cells = b.tiles.map(function (t) {
      var f = t.field ? field(ekey, t.field) : null;
      var tone = t.tone === 'bad' ? ' t-bad' : t.tone === 'attention' ? ' t-att' : t.tone === 'ok' ? ' t-ok' : '';
      var fig = kpiFigure(t, f);
      var name = kpiLabel(t, f, ekey);
      if (!fig || !name) return '';
      return '<div class="kpi' + tone + '"><span class="n">' + fig + '</span>' +
        '<strong>' + esc(name) + '</strong>' +
        '<span class="recount">To check: ' + esc(t.from) + '</span></div>';
    }).join('');
    return cells ? '<div class="kpis">' + cells + '</div>' : '';
  }

  /** The figure itself, formatted the way the same value is formatted inside a cell. */
  function kpiFigure(t, f) {
    if (t.measure === 'sum') {
      var amount = Number(t.figure);
      var shown = isFinite(amount) ? amount.toLocaleString('en-US') : String(t.figure);
      return (f && f.currency ? esc(f.currency) + ' ' : '') + esc(shown);
    }
    if (t.measure === 'oldest') return kpiSince(t.figure);
    return esc(String(t.figure));
  }

  /**
   * A waited duration, in the two largest units that still mean something.
   *
   * Rounded DOWN at every step. "3h" for three hours and fifty nine minutes understates the
   * wait, and on a band whose whole job is to surface what is stuck, understating is the safe
   * direction to be wrong in.
   */
  function kpiSince(ms) {
    var mins = Math.floor(ms / 60000);
    if (mins < 1) return 'under a minute';
    var d = Math.floor(mins / 1440), h = Math.floor((mins % 1440) / 60), m = mins % 60;
    if (d) return esc(d + 'd') + (h ? '<small> ' + h + 'h</small>' : '');
    if (h) return esc(h + 'h') + (m ? '<small> ' + m + 'm</small>' : '');
    return esc(m + 'm');
  }

  /** What the figure is OF, in the spec's own words wherever the spec supplies them. */
  function kpiLabel(t, f, ekey) {
    var e = ent(ekey) || {};
    if (t.measure === 'count') return e.plural || e.label || ekey;
    if (t.measure === 'in_state') {
      return ((f && f.labels) ? f.labels[t.state] : null) || t.state;
    }
    if (t.measure === 'past_limit') return 'Over ' + ((f && f.label) ? f.label.toLowerCase() : t.field);
    if (t.measure === 'sum') {
      // "Total total retainage" is what prefixing unconditionally produced on a real client
      // spec. A field whose own label already says what it is does not need saying twice.
      var what = (f && f.label) ? f.label : t.field;
      return /^total/i.test(what) ? what : 'Total ' + String(what).toLowerCase();
    }
    if (t.measure === 'oldest') return 'Oldest has waited';
    return t.field || t.measure;
  }

  /** Headline tiles: one per status value, counted from the rows. */
  function vStatusTiles(b) {
    if (!b) return '';
    var ekey = b.entity, fkey = b.fields[0], f = field(ekey, fkey), rows = rowsOf(ekey);
    if (!f) return '';
    var cells = b.items.map(function (v) {
      var n = rows.filter(function (r) { return String(r[fkey]) === String(v); }).length;
      var label = (f.labels || {})[v] || v;
      var tone = (f.tones || {})[v] || '';
      return '<div class="tile ' + (tone === 'attention' ? 't-att' : tone === 'ok' ? 't-ok' : '') + '"><span class="n">' + n + '</span>' +
        '<span><strong>' + esc(label) + '</strong><span>' + esc(ent(ekey).plural || ekey) + '</span></span></div>';
    }).join('');
    return cells ? '<div class="tiles">' + cells + '</div>' + cappedNote(b) : '';
  }

  /**
   * Up to two tiles measuring a number against its target.
   *
   * The home composition is "counts first, then up to two measured-against-target tiles", and
   * the plan emitted the block for it while the engine drew only counts. The row shown is the
   * one furthest from its target, because a tile that averages the fleet hides the one that is
   * late.
   */
  function vTargetTiles(b) {
    if (!b) return '';
    var ekey = b.entity;
    var out = b.fields.slice(0, 2).map(function (fkey) {
      var f = field(ekey, fkey); if (!f) return '';
      var max = numOf(f.max); if (max === null) return '';
      var worst = null;
      rowsOf(ekey).forEach(function (r) {
        var v = numOf(r[fkey]);
        if (v !== null && (worst === null || v > numOf(worst[fkey]))) worst = r;
      });
      if (!worst) return '';
      var v = numOf(worst[fkey]);
      var over = v > max;
      return '<div class="tile measured' + (over ? ' t-bad' : ' t-ok') + '"><span class="n">' + esc(v) +
        (f.unit ? '<small> ' + esc(f.unit) + '</small>' : '') + '</span>' +
        '<span><strong>' + esc(f.label || fkey) + '</strong>' +
        /*
         * The SUBJECT of the title, not the whole of it.
         *
         * A tile is a number and a line of context, and a composed title is longer than the line
         * it has: "Target: 30 min · Mosswick Dental · 8:30…" ended mid-clock, which reads as a
         * rendering fault rather than as a shortened name. The first segment of a composed title
         * is the thing itself, so the tile names it whole.
         */
        '<span>Target: ' + esc(max) + (f.unit ? ' ' + esc(f.unit) : '') +
        ' · ' + clip(subjectOf(title(ekey, worst)), 24) + '</span></span></div>';
    }).join('');
    return out;
  }

  /**
   * A number against the thing the spec says to measure it against.
   *
   * Never the number alone: "85" and "29" look alike until the target is beside them, which is
   * the whole reason this block exists rather than a cell in a table.
   */
  function vTargetBar(ekey, fkey, row) {
    var f = field(ekey, fkey);
    if (!f) return '';
    var v = numOf(row[fkey]), max = numOf(f.max);
    if (v === null || max === null) return '';
    var over = v > max, warn = f.warn !== undefined && f.warn !== null && v >= f.warn && !over;
    var pct = Math.max(2, Math.min(100, (v / Math.max(max, v)) * 100));
    var limitPct = (max / Math.max(max, v)) * 100;
    return '<div class="vbar' + (over ? ' over' : warn ? ' warn' : '') + '">' +
      '<div class="track"><div class="fill" style="width:' + pct.toFixed(1) + '%"></div>' +
      '<i class="limit" style="left:' + limitPct.toFixed(1) + '%" aria-hidden="true"></i></div>' +
      '<span class="val">' + esc(v) + (f.unit ? ' ' + esc(f.unit) : '') +
      ' <span class="of">/ ' + esc(max) + (f.unit ? ' ' + esc(f.unit) : '') + '</span>' +
      (over ? '<b class="flag">over</b>' : '') + '</span></div>';
  }

  /** The one picture of the whole: a lane per work item, event marks, and a now line. */
  /**
   * The row a \`work_id\` names, wherever it lives.
   *
   * A work id names a row somewhere, but not always in the entity the block came from: real
   * specs mix ids from several entities. So the lookup tries the hint, then walks the entities,
   * and only gives up when nothing claims it, which is honest rather than pretty.
   *
   * The last attempt is a repair. Generated specs have named work \`<entity>-<row id>\`
   * ("gap-lark") while the row itself is \`lark\`, so nothing matched and every lane was labelled
   * with a raw id. Split on the FIRST hyphen, only when the prefix is a real entity key, then
   * look the remainder up there: it either finds the row or it does not, so nothing is invented.
   * The contract now forbids writing ids that way; this stays for the specs already written.
   */
  function workRow(work, hint) {
    var row = hint ? find(hint, work) : null, key = hint;
    if (!row) {
      Object.keys(SPEC.entities || {}).some(function (k) {
        var h = find(k, work); if (h) { row = h; key = k; } return !!h;
      });
    }
    if (!row) {
      var cut = String(work).indexOf('-');
      if (cut > 0) {
        var pre = String(work).slice(0, cut), rest = String(work).slice(cut + 1);
        if (SPEC.entities && SPEC.entities[pre]) {
          var h2 = find(pre, rest);
          if (h2) { row = h2; key = pre; }
        }
      }
    }
    return { row: row, key: key };
  }

  /**
   * A work id reduced to the ROW it names, so two spellings of one piece of work compare equal.
   *
   * \`gap-lark\` and \`lark\` are the same shift. Memoized because this is called once per event per
   * lane and the answer cannot change inside a render.
   */
  var WORK_KEYS = {};
  function workKey(work, hint) {
    var cacheKey = String(work) + '|' + (hint || '');
    if (Object.prototype.hasOwnProperty.call(WORK_KEYS, cacheKey)) return WORK_KEYS[cacheKey];
    var f = workRow(work, hint);
    WORK_KEYS[cacheKey] = f.row ? f.key + '/' + f.row.id : String(work);
    return WORK_KEYS[cacheKey];
  }

  /**
   * One lane, described from the row itself: what it is, when it ran, what it amounts to.
   *
   * Everything here comes from fields the spec already declares, which is what keeps it working
   * in a domain nobody has seen:
   *
   *   name   the subject of the row's title ("Mosswick Dental"), not the whole composed title
   *   span   the two time fields the bar is drawn from, in words ("8:30 AM to 2:30 PM")
   *   note   the row's STATUS, then its measured value against its target ("85 min of 30 min").
   *          This is the sentence a reader wants beside a bar and would otherwise have to find
   *          by opening the record.
   *   points any OTHER time on the row: a deadline, a start, a cut-off. Drawn as a flag at its
   *          moment and named by the field's own label, because a time a row carries and the
   *          chart ignores is a time the reader has to go looking for.
   */
  function laneOf(ekey, id, row, a, z, used) {
    var e = ent(ekey) || {};
    var fields = e.fields || [];
    var note = [];
    var st = e.status ? field(ekey, e.status) : null;
    if (st && row[e.status] !== undefined && row[e.status] !== null) {
      note.push((st.labels || {})[row[e.status]] || String(row[e.status]));
    }
    var measured = null;
    fields.forEach(function (f) {
      if (measured || f.type === 'private') return;
      var max = numOf(f.max !== undefined ? f.max : f.target);
      if (max !== null && numOf(row[f.key]) !== null) measured = { f: f, v: numOf(row[f.key]), max: max };
    });
    if (measured) {
      note.push(measured.v + (measured.f.unit ? ' ' + measured.f.unit : '') +
        ' of ' + measured.max + (measured.f.unit ? ' ' + measured.f.unit : ''));
    }
    /*
     * Point markers come only from fields that carry a TIME OF DAY.
     *
     * A \`date\` is a day, and reading it as an instant puts it at midnight: the first render of
     * this against a real spec drew a "Shift date 12:00 AM" flag on every lane and stretched the
     * axis from midnight to six in the evening, so the half hour where all the work happened was
     * an inch wide. A day is not a moment the work is measured against.
     */
    var points = [];
    fields.forEach(function (f) {
      if (used.indexOf(f.key) >= 0 || f.type === 'private') return;
      if (['time', 'datetime'].indexOf(f.type) < 0) return;
      var t = msOf(row[f.key]);
      if (t === null) return;
      points.push({ t: t, of: f.key, label: (f.label || f.key) + ' ' + clockLabel(t) });
    });
    return {
      id: id,
      name: subjectOf(title(ekey, row)),
      span: clockLabel(a) + ' to ' + clockLabel(z),
      note: note.join(' · '),
      points: points.slice(0, 2),
      tone: st ? ((st.tones || {})[row[e.status]] || '') : '',
      a: a, z: z, href: routeOf(ekey, row)
    };
  }

  /*
   * THE CHART'S WIDTH, in the user units its own viewBox is drawn in.
   *
   * A fixed 920 with \`width: 100%\` means the drawing SCALES. On a 1,122px card that is 1.22x,
   * which is fine. On a 328px phone it is 0.36x, which renders a 12.5 unit label at about four
   * and a half pixels. The old answer was a 520 unit floor and a sideways scrollbar, and the
   * standing rule is that nothing scrolls sideways.
   *
   * So below the phone breakpoint the chart is drawn at the width it will actually occupy. The
   * scale becomes 1, a 12.5 unit label is 12.5 real pixels, and the bars simply get shorter,
   * which is what a smaller screen should cost.
   *
   * The number is DERIVED from the viewport rather than measured, because the card this draws
   * into does not exist yet when this runs. The 70 is \`main\`'s 16px sides plus \`.chart\`'s 18px
   * sides and its border, all declared in the stylesheet above. Deriving it means it can drift
   * from those rules, so it deliberately UNDER-estimates: a chart narrower than its card leaves
   * a little space, while one wider than its card brings the scrollbar back.
   */
  function chartWidth() {
    var vw = window.innerWidth || 920;
    /*
     * 760, not the 640 phone breakpoint. Between them sits a small tablet, where a 920 unit
     * chart was still being squeezed into about 560 real pixels and its own path of steps was
     * still running past the card. The breakpoint is the width at which the drawing stops
     * fitting, which is not the same width at which a table stops fitting.
     */
    if (vw > 760) return 920;
    return Math.max(240, vw - 70);
  }

  function vTimeline(b, sid) {
    if (!b) return '';
    var fromRows = b.entity && b.fields.length === 2 && b.fields[0] !== 'work_id';
    var lanes = [];
    if (fromRows) {
      var ek = b.entity, f0 = b.fields[0], f1 = b.fields[1];
      b.items.forEach(function (id) {
        var row = find(ek, id); if (!row) return;
        var a = msOf(row[f0]), z = msOf(row[f1]); if (a === null || z === null) return;
        var lane = laneOf(ek, id, row, Math.min(a, z), Math.max(a, z), [f0, f1]);
        if (b.window) {
          var wa = msOf(row[b.window.from]), wz = msOf(row[b.window.to]);
          if (wa !== null && wz !== null && wz > wa) {
            lane.win = { a: wa, z: wz, label: b.window.label };
          }
          // The window's own fields are not ALSO flags: the interval already says where they are.
          lane.points = (lane.points || []).filter(function (p) { return !p.of || [b.window.from, b.window.to].indexOf(p.of) < 0; });
        }
        lanes.push(lane);
      });
    } else {
      b.items.forEach(function (work) {
        var evs = (SPEC.events || []).filter(function (e) { return e.work_id === work; });
        var times = evs.map(function (e) { return msOf(e.occurred_at); }).filter(function (t) { return t !== null; });
        if (!times.length) return;
        var hit = workRow(work, b.entity);
        var row = hit.row, rowKey = hit.key;
        var lo0 = Math.min.apply(null, times), hi0 = Math.max.apply(null, times);
        lanes.push(row ? laneOf(rowKey, work, row, lo0, hi0, [])
          : { id: work, name: work, span: '', note: '', points: [], a: lo0, z: hi0, href: '', tone: '' });
      });
    }
    if (!lanes.length) return '';
    var now = PLAN && PLAN.now ? msOf(PLAN.now) : null;
    var lo = Math.min.apply(null, lanes.map(function (l) { return l.a; }));
    var hi = Math.max.apply(null, lanes.map(function (l) { return l.z; }));
    lanes.forEach(function (l) {
      (l.points || []).forEach(function (p) { lo = Math.min(lo, p.t); hi = Math.max(hi, p.t); });
      /*
       * The window's ends stretch the axis too. Without this a deadline later than every bar
       * was drawn past the right edge: the browser clipped the dashed tail and printed its
       * label on top of the lane's own note. A deadline off the chart is the one a reader most
       * needs to see.
       */
      if (l.win) { lo = Math.min(lo, l.win.a); hi = Math.max(hi, l.win.z); }
    });
    if (now !== null) { lo = Math.min(lo, now); hi = Math.max(hi, now); }
    if (hi <= lo) hi = lo + 1;
    var pad = (hi - lo) * 0.06; lo -= pad; hi += pad;

    /*
     * THE LABEL SITS ABOVE ITS BAR, not in a gutter beside it.
     *
     * A gutter has to be wide enough for the longest name and narrow enough to leave a plot, and
     * at eight lanes it can be neither: real work items are called "Mosswick Dental · 8:30 AM
     * CST-2:30 PM CST" and the gutter either ate the chart or ate the name. Above the bar the
     * line is as wide as the card, so the name arrives whole, the span can be stated beside it
     * in words, and the right end of the same line is left for what the lane AMOUNTS to.
     */
    var W = chartWidth(), L = 8, R = 8, TOP = 42;
    /*
     * NARROW is the one branch the rest of this function asks about. A chart drawn at 320 units
     * instead of 920 has a third of the room for the same words, so the one head line becomes
     * three stacked ones. Two extra lines of 14 units each is what that costs per lane.
     */
    var NARROW = W < 520;
    var LANE = (lanes.some(function (l) { return !!l.win; }) ? 66 : 58) + (NARROW ? 28 : 0);
    var H = lanes.length * LANE + TOP + 26;
    var x = function (t) { return L + ((t - lo) / (hi - lo)) * (W - L - R); };

    var seen = { human: false, bad: false, many: false, point: false, window: false };
    var marks = '';
    lanes.forEach(function (l, i) {
      var y = TOP + i * LANE + 22;
      /*
       * Events on this lane, merged when they would overlap, so a cluster reads as a count
       * rather than as one mark hiding four.
       *
       * Matched on the ROW each id names, not on the strings. When the lanes come from the rows
       * their ids are row ids (\`lark\`) while a generated spec may have written the work as
       * \`gap-lark\`, and a plain equality found nothing: three lanes drawn, every mark missing,
       * no error. On the live demo that read as a finished chart of empty bars.
       */
      var mine = workKey(l.id, b.entity);
      var evs = (SPEC.events || []).filter(function (e) { return workKey(e.work_id, b.entity) === mine; })
        .map(function (e) {
          return {
            t: msOf(e.occurred_at), status: e.status,
            human: e.actor && e.actor.type === 'human', action: e.action
          };
        })
        .filter(function (e) { return e.t !== null; })
        .sort(function (p, q) { return p.t - q.t; });
      var groups = [];
      evs.forEach(function (e) {
        var last = groups[groups.length - 1];
        if (last && Math.abs(x(e.t) - x(last.t)) < 11) {
          last.n += 1;
          if (e.status === 'failed') last.bad = true;
          if (e.human) last.human = true;
        } else groups.push({ t: e.t, n: 1, bad: e.status === 'failed', human: !!e.human, action: e.action });
      });
      var bad = evs.some(function (e) { return e.status === 'failed'; });

      /*
       * The bar carries the row's own STATUS colour, so the three shifts are not three identical
       * grey rods. The tone comes from the spec's \`tones\`, which is the same source the pill in
       * the table reads, so a reader never sees one state called two things.
       */
      var tone = l.tone === 'ok' ? ' ok' : l.tone === 'attention' ? ' att' : '';
      var x0 = x(l.a), x1 = Math.max(x(l.z), x(l.a) + 3);

      // The name, then the span in words, then what the lane amounts to, all on one line above
      // the bar. The third part is the row's own status and its measured value: see laneNote().
      /*
       * ONE LINE on a wide chart, THREE on a narrow one, and the words are the same words.
       *
       * The first attempt at this kept one line and shortened the text to fit, which is the
       * wrong lever: clipping a span to eleven characters turns "8:30 AM to 2:30 PM" into
       * "8:30 AM to", and clipping a note the same way cuts the "of" out of "35 minutes of 30
       * minutes". Both are the whole reason a lane is labelled at all, and the audit caught
       * both the moment it scored a phone. Lines are cheap; the facts are not.
       *
       * They are TSPANS of one <text>, not three <text> elements, because a lane is matched to
       * its label by position and three would read as three lanes.
       */
      var CLIP = NARROW
        ? { name: Math.round(W / 7), span: Math.round(W / 7), note: Math.round(W / 7) }
        : { name: Math.round(W / 22), span: Math.round(W / 27), note: Math.round(W / 21) };
      var head = '<text class="lane-label" x="' + L + '" y="' + (y - (NARROW ? 32 : 14)) + '">' +
        '<tspan class="lane-name" x="' + L + '">' + clip(l.name, Math.max(10, CLIP.name)) + '</tspan>' +
        (l.span ? '<tspan class="lane-sub"' + (NARROW ? ' x="' + L + '" dy="14"' : '') + '>'
          + (NARROW ? '' : '  ·  ') + clip(l.span, Math.max(8, CLIP.span)) + '</tspan>' : '') + '</text>' +
        /*
         * The note sits at the right end of the head line, which only works while there is a
         * head line long enough to hold two things. On a narrow chart it takes the third line.
         */
        (l.note ? '<text class="lane-note" x="' + (NARROW ? L : W - R) + '" y="' + (y - (NARROW ? 8 : 14)) + '" text-anchor="' + (NARROW ? 'start' : 'end') + '">' + clip(l.note, Math.max(10, CLIP.note)) + '</text>' : '');

      var points = (l.points || []).map(function (p) {
        seen.point = true;
        var px = x(p.t);
        // Anchored inward at BOTH edges. Centred, the first flag's label ran off the left of the
        // viewBox and the browser simply clipped it: "all-out received 6:09 AM".
        var at = (px - L) / (W - L - R);
        var anchor = at > 0.86 ? 'end' : at < 0.12 ? 'start' : 'middle';
        return '<g class="flag"><line x1="' + px.toFixed(1) + '" y1="' + (y - 9) + '" x2="' + px.toFixed(1) + '" y2="' + (y + 9) + '"/>' +
          '<path d="M' + px.toFixed(1) + ' ' + (y - 9) + 'l9 3.5l-9 3.5z"/>' +
          '<text x="' + (anchor === 'end' ? W - R : anchor === 'start' ? L : px).toFixed(1) + '" y="' + (y + 22) + '" text-anchor="' + anchor + '">' +
          clip(p.label, 34) + '</text></g>';
      }).join('');

      /*
       * THE WAITING PERIOD, drawn under the bar: solid up to now, dashed past it.
       *
       * The dash is the whole point. A promise with a deadline still ahead of it is not the
       * same fact as one already missed, and a single solid line says they are. The label sits
       * at the end of the dashed part, where the eye already is.
       */
      var win = '';
      if (l.win) {
        seen.window = true;
        var wx0 = x(l.win.a), wx1 = x(l.win.z);
        var cut = now === null ? wx1 : Math.min(wx1, Math.max(wx0, x(now)));
        var wy = y + 13;
        win = '<g class="win">' +
          '<line class="solid" x1="' + wx0.toFixed(1) + '" y1="' + wy + '" x2="' + cut.toFixed(1) + '" y2="' + wy + '"/>' +
          (cut < wx1 - 0.5
            ? '<line class="rest" x1="' + cut.toFixed(1) + '" y1="' + wy + '" x2="' + wx1.toFixed(1) + '" y2="' + wy + '"/>'
            : '') +
          /*
           * The label belongs to a window that is STILL OPEN.
           *
           * A closed window needs no deadline printed beside it: the work either met it or did
           * not, and the bar and the marks already say which. Labelling every lane puts a time
           * on three rows to tell the reader something about one. So the words appear only
           * where there is a dashed tail, which is the reference's own rule, and they carry the
           * formatted time because "replies due" without a time is half a fact.
           */
          (l.win.label && cut < wx1 - 0.5
            ? (function () {
              /*
               * Beside the end of the line where there is room, ABOVE it where there is not.
               * Right-anchored at the edge it was drawn straight across its own dashes and the
               * two were unreadable together, which is the kind of thing only a render shows.
               */
              var room = wx1 + 96 < W - R;
              return '<text x="' + (room ? wx1 + 7 : wx1 - 2).toFixed(1) + '" y="' +
                (room ? wy + 4 : wy - 6) + '" text-anchor="' + (room ? 'start' : 'end') + '">' +
                clip(l.win.label + ' ' + clockLabel(l.win.z), 34) + '</text>';
            }())
            : '') + '</g>';
      }

      marks += '<g class="lane' + (bad ? ' bad' : '') + tone + '">' + head +
        '<rect class="bar" x="' + x0.toFixed(1) + '" y="' + (y - 5) + '" width="' + (x1 - x0).toFixed(1) + '" height="10" rx="5"/>' +
        win + points +
        groups.map(function (g) {
          if (g.n > 1) seen.many = true;
          if (g.bad) seen.bad = true;
          if (g.human) seen.human = true;
          return '<g class="mk' + (g.bad ? ' bad' : '') + (g.human ? ' human' : '') + '">' +
            '<circle cx="' + x(g.t).toFixed(1) + '" cy="' + y + '" r="' + (g.n > 1 ? 9 : 6.5) + '"/>' +
            (g.n > 1 ? '<text x="' + x(g.t).toFixed(1) + '" y="' + (y + 3.5) + '">' + g.n + '</text>' : '') +
            '<title>' + esc(clockLabel(g.t)) + (g.n > 1 ? ' · ' + g.n + ' actions' : (g.action ? ' · ' + g.action : '')) + '</title></g>';
        }).join('') + '</g>';
    });

    /*
     * The now label sits BELOW the tick row, not in it.
     *
     * Drawn at the same height as the times, it landed on top of whichever tick it happened to
     * be near: on the first real spec it printed over "12:00 PM" and both were unreadable. One
     * row of times, then the line's own label under it, and it anchors inward at the right edge
     * so it cannot hang off the viewBox.
     */
    var nowLine = now === null ? '' :
      '<g class="nowline"><line x1="' + x(now).toFixed(1) + '" y1="26" x2="' + x(now).toFixed(1) + '" y2="' + (H - 18) + '"/>' +
      '<text x="' + (x(now) + ((x(now) - L) / (W - L - R) > 0.86 ? -6 : 6)).toFixed(1) + '" y="36" text-anchor="' +
      ((x(now) - L) / (W - L - R) > 0.86 ? 'end' : 'start') + '">now ' + esc(clockLabel(now)) + '</text></g>';

    /*
     * Ticks on a round interval, minor ones dashed.
     *
     * Four evenly divided ticks gave times like "8:47 AM", which a reader has to decode before
     * they can use the axis at all. A step chosen from the list below always lands on a time
     * somebody would say out loud, and the dashed halves give the eye something to measure
     * against without adding a second row of numbers.
     */
    var STEPS = [5, 10, 15, 30, 60, 120, 180, 360, 720, 1440];
    var spanMin = (hi - lo) / 60000;
    var step = STEPS[STEPS.length - 1];
    /*
     * Seven labelled ticks need seven times the room for a time like "12:30 PM". A chart drawn
     * at 320 units has a third of it, so it asks for a coarser step and gets four.
     */
    var MAXTICKS = NARROW ? 4 : 7;
    for (var s = 0; s < STEPS.length; s++) { if (spanMin / STEPS[s] <= MAXTICKS) { step = STEPS[s]; break; } }
    var ticks = '';
    var first = Math.ceil(lo / (step * 30000)) * step * 30000;
    for (var t = first; t <= hi; t += step * 30000) {
      var major = Math.round((t - first) / (step * 30000)) % 2 === 0;
      ticks += '<g class="tick' + (major ? '' : ' minor') + '"><line x1="' + x(t).toFixed(1) + '" y1="26" x2="' + x(t).toFixed(1) + '" y2="' + (H - 18) + '"/>' +
        (major ? '<text x="' + x(t).toFixed(1) + '" y="20" text-anchor="middle">' + esc(clockLabel(t)) + '</text>' : '') + '</g>';
    }

    /*
     * A LEGEND, naming only the glyphs this chart actually drew.
     *
     * Four shapes carry meaning here and none of them is self-explanatory: a circle, a filled
     * circle, a ringed circle and a number inside one. A viewer who has to guess reads the chart
     * as decoration. Built from what was drawn rather than from a fixed list, so it can never
     * describe a mark that is not on the page.
     */
    var legend = [
      '<span class="lg"><i class="lg-bar"></i>' + esc(b.entity ? (ent(b.entity).label || 'work') : 'work') + ' open</span>',
      '<span class="lg"><i class="lg-mk"></i>agent actions' + (seen.many ? ' (number when several)' : '') + '</span>',
      seen.human ? '<span class="lg"><i class="lg-mk human"></i>includes a step by a person</span>' : '',
      seen.bad ? '<span class="lg"><i class="lg-mk bad"></i>includes an action that failed</span>' : '',
      seen.point ? '<span class="lg"><i class="lg-flag"></i>a time the work is measured against</span>' : '',
      seen.window ? '<span class="lg"><i class="lg-win"></i>the window a reply was expected in, dashed once it is past</span>' : ''
    ].join('');

    return '<section class="card chart">' + chartHead('Work in progress, item by item', lanes.length + ' items, ' + (SPEC.events || []).length + ' actions') +
      '<div class="scroller"><svg viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="Timeline of work items">' +
      ticks + marks + nowLine + '</svg></div><p class="legend">' + legend + '</p>' + cappedNote(b, sid) + '</section>';
  }

  /** Child rows narrowing through stages. The sentence under it is computed, never written. */
  /** The stage rows for one set of child rows, plus the sentence underneath. Shared by both forms. */
  function funnelBody(f, fkey, stageValues, rows) {
    var stages = stageValues.map(function (v) {
      return {
        v: v, label: (f.labels || {})[v] || v,
        n: rows.filter(function (r) { return String(r[fkey]) === String(v); }).length
      };
    });
    var top = stages.reduce(function (m, s) { return Math.max(m, s.n); }, 0);
    var last = stages[stages.length - 1];
    var bars = stages.map(function (s) {
      var pct = top ? (s.n / top) * 100 : 0;
      return '<div class="stage"><span class="lbl">' + esc(s.label) + '</span>' +
        '<div class="track"><div class="fill" style="width:' + Math.max(s.n ? 3 : 0.8, pct).toFixed(1) + '%"></div></div>' +
        '<span class="val">' + s.n + '</span></div>';
    }).join('');
    return {
      html: bars,
      takeaway: top ? last.n + ' of ' + top + ' reached ' + String(last.label).toLowerCase() + '.' : ''
    };
  }

  /**
   * Child rows narrowing through stages. The sentence under it is computed, never written.
   *
   * GROUPED BY THE WORK ITEM when the children point at one, which is the form the reference
   * console uses and the form that answers the question a reader actually has. One funnel over
   * every offer in the sample says the system loses people between texted and accepted; a funnel
   * per shift says WHICH shift is losing them, which is the thing a person can act on. The
   * ungrouped funnel stays for children that belong to nothing in particular.
   */
  function vFunnel(b) {
    if (!b) return '';
    var ekey = b.entity, fkey = b.fields[0], f = field(ekey, fkey), rows = rowsOf(ekey);
    if (!f) return '';
    if (!b.items.length) return '';

    var parentKey = PLAN ? PLAN.primaryWorkEntity : null;
    var refField = null;
    (ent(ekey).fields || []).forEach(function (g) {
      if (!refField && g.type === 'ref' && g.ref === parentKey) refField = g.key;
    });
    var parents = refField ? rowsOf(parentKey).slice(0, 4) : [];

    /*
     * Grouped only when each group is still a funnel.
     *
     * Split three offers across three shifts and every group is one bar and two empties, which
     * says less than the single funnel it replaced. The floor is the rules' own MIN_BAR_ROWS,
     * read from the inlined bundle rather than typed again here: a threshold the engine invents
     * is a threshold the directive cannot state and the tests cannot check.
     */
    var floor = (typeof VISUAL !== 'undefined' && VISUAL && VISUAL.MIN_BAR_ROWS) || 3;
    var worth = parents.filter(function (p) {
      return rows.filter(function (r) { return String(r[refField]) === String(p.id); }).length >= floor;
    });

    if (parents.length > 1 && worth.length > 1) {
      var groups = worth.map(function (p) {
        var mine = rows.filter(function (r) { return String(r[refField]) === String(p.id); });
        if (!mine.length) return '';
        var body = funnelBody(f, fkey, b.items, mine);
        var pe = ent(parentKey) || {};
        var st = pe.status ? field(parentKey, pe.status) : null;
        var state = st ? (st.labels || {})[p[pe.status]] || p[pe.status] : '';
        var tone = st ? ((st.tones || {})[p[pe.status]] || '') : '';
        return '<div class="fgroup"><div class="fhead">' +
          '<a href="#' + esc(routeOf(parentKey, p)) + '">' + clip(subjectOf(title(parentKey, p)), 30) + '</a>' +
          (state ? '<span class="pill ' + (tone === 'ok' ? 'ok' : tone === 'attention' ? 'att' : '') + '">' + esc(state) + '</span>' : '') +
          '</div><div class="funnel">' + body.html + '</div>' +
          (body.takeaway ? '<p class="note">' + esc(body.takeaway) + '</p>' : '') + '</div>';
      }).join('');
      if (groups) {
        return '<section class="card chart">' +
          chartHead(esc(ent(ekey).plural || ekey) + ' by stage', 'Per ' + String(ent(parentKey).label || parentKey).toLowerCase()) +
          groups + cappedNote(b) + '</section>';
      }
    }

    var one = funnelBody(f, fkey, b.items, rows);
    return '<section class="card chart">' + chartHead(esc(ent(ekey).plural || ekey) + ' by stage', one.takeaway) +
      '<div class="funnel">' + one.html + '</div>' + cappedNote(b) + '</section>';
  }

  /** One number compared across rows, with the limit line when the spec states one. */
  function vBars(b, sid) {
    if (!b) return '';
    var ekey = b.entity, fkey = b.fields[0], f = field(ekey, fkey);
    if (!f) return '';
    var items = b.items.map(function (id) { return find(ekey, id); }).filter(Boolean)
      .map(function (r) { return { r: r, v: numOf(r[fkey]) }; })
      .filter(function (it) { return it.v !== null; })
      .sort(function (p, q) { return q.v - p.v; });
    if (!items.length) return '';
    var max = Math.max.apply(null, items.map(function (it) { return it.v; }));
    var limit = numOf(f.max);
    var rows = items.map(function (it) {
      var pct = max ? Math.max(2, (it.v / max) * 100) : 0;
      var over = limit !== null && it.v > limit;
      return '<a class="brow' + (over ? ' over' : '') + '" href="#' + esc(routeOf(ekey, it.r)) + '">' +
        '<span class="lbl">' + esc(title(ekey, it.r)) + '</span>' +
        '<span class="track"><span class="fill" style="width:' + pct.toFixed(1) + '%"></span></span>' +
        '<span class="val">' + esc(it.v) + (f.unit ? ' ' + esc(f.unit) : '') + '</span></a>';
    }).join('');
    var limitMark = limit === null ? '' :
      '<div class="limit-key"><i></i>limit ' + esc(limit) + (f.unit ? ' ' + esc(f.unit) : '') + '</div>';
    return '<section class="card chart">' + chartHead(esc(f.label || fkey) + ' by ' + esc((ent(ekey).label || ekey)).toLowerCase(), '') +
      limitMark + '<div class="bars">' + rows + '</div>' + cappedNote(b, sid) + '</section>';
  }

  /** A causal chain: what followed what, and how long it waited. */
  function vSteps(b) {
    if (!b) return '';
    var out = b.items.slice(0, 3).map(function (work) {
      var found = workRow(work, b.entity);
      var evs = (SPEC.events || []).filter(function (e) { return e.work_id === work; })
        .sort(function (p, q) { return (msOf(p.occurred_at) || 0) - (msOf(q.occurred_at) || 0); });
      if (evs.length < 2) return '';
      var steps = evs.map(function (e, i) {
        var gap = '';
        if (i > 0) {
          var a = msOf(evs[i - 1].occurred_at), z = msOf(e.occurred_at);
          if (a !== null && z !== null) gap = '<span class="gap">' + Math.round((z - a) / 60000) + ' min</span>';
        }
        return gap + '<span class="step ' + esc(e.status) + '"><b>' + esc(e.action) + '</b>' +
          '<small>' + esc(e.status) + ' · ' + esc(clockLabel(msOf(e.occurred_at))) + '</small></span>';
      }).join('');
      // The work's own name, not its id. A column of "g101, g102, g103" tells a reader nothing
      // about which piece of work went wrong, which is the only question this picture answers.
      var key = found.row ? title(found.key, found.row) : work;
      // \`clip\` escapes what it returns, so the outer \`esc\` here was escaping it twice: a work
      // item named "Smith & Co" would have read "Smith &amp; Co" on the page.
      return '<div class="steps-row"><span class="steps-key">' + clip(key, 24) + '</span><div class="steps">' + steps + '</div></div>';
    }).join('');
    return out ? '<section class="card chart">' + chartHead('How the work actually went', '') + '<div class="scroller">' + out + '</div></section>' : '';
  }

  /**
   * What is waiting on a person, merged into one place.
   *
   * The plan names the rows an action's \`when\` matches, across every entity, so approvals and
   * exceptions that used to be three separate menu items arrive as one queue. The buttons are
   * the entity's own actions and go through the same \`act()\` as everywhere else, so approving
   * here moves the row, the counts, the charts and the log together.
   */
  function vDecisions(b) {
    if (!b || !b.items.length) return '';
    var cards = b.items.slice(0, 6).map(function (ref) {
      var at = ref.indexOf(':'); if (at < 0) return '';
      var ekey = ref.slice(0, at), id = ref.slice(at + 1);
      var row = find(ekey, id); if (!row) return '';
      var e = ent(ekey); if (!e) return '';
      var acts = (e.actions || []).filter(function (a) { return a.when && matches(row, a.when); });
      if (!acts.length) return '';
      var facts = (b.fields || []).map(function (k) {
        var f = field(ekey, k); if (!f || f.type === 'private') return '';
        return '<div class="fact"><dt>' + esc(f.label || k) + '</dt><dd>' + show(ekey, k, row) + '</dd></div>';
      }).join('');
      return '<div class="dcard"><div class="dhead"><h3>' + title(ekey, row) + '</h3>' +
        '<span class="chip-s att">Waiting on ' + esc(SPEC.app.persona.name) + '</span></div>' +
        (facts ? '<dl class="facts">' + facts + '</dl>' : '') +
        '<div class="dact">' + actionButtons(ekey, row, acts) + '</div></div>';
    }).join('');
    if (!cards) return '';
    return '<section class="card chart">' + chartHead('Needs your decision', b.items.length + ' waiting') +
      '<div class="dcards">' + cards + '</div>' + '</section>';
  }

  /** Actions by autonomy tier, plus who did them. Built from the events, never from a roster. */
  function vActors(b) {
    if (!b) return '';
    var evs = SPEC.events || [];
    if (!evs.length) return '';
    var tiers = {};
    evs.forEach(function (e) { tiers[e.autonomy_tier] = (tiers[e.autonomy_tier] || 0) + 1; });
    var keys = Object.keys(tiers).sort();
    var seg = keys.map(function (t) {
      var pct = (tiers[t] / evs.length) * 100;
      return '<span class="seg t' + esc(t) + '" style="width:' + pct.toFixed(1) + '%" title="' + esc(t) + ': ' + tiers[t] + '"><b>' + esc(t) + '</b></span>';
    }).join('');
    var rows = b.items.map(function (id) {
      var mine = evs.filter(function (e) { return e.actor.id === id; });
      if (!mine.length) return '';
      var a = mine[0].actor;
      var failed = mine.filter(function (e) { return e.status === 'failed'; }).length;
      var held = mine.filter(function (e) { return e.approval && e.approval.status === 'pending'; }).length;
      return '<div class="actor"><span class="who ' + (a.type === 'human' ? 'human' : '') + '">' + esc(a.type) + '</span>' +
        '<b>' + esc(a.label) + '</b><span class="n">' + mine.length + ' actions</span>' +
        (held ? '<span class="chip-s att">' + held + ' waiting on a person</span>' : '') +
        (failed ? '<span class="chip-s bad">' + failed + ' failed</span>' : '') + '</div>';
    }).join('');
    return '<section class="card chart">' + chartHead('Who did what', evs.length + ' actions by ' + b.items.length + (b.items.length === 1 ? ' actor' : ' actors')) +
      (keys.length > 1 ? '<div class="tierbar">' + seg + '</div>' : '') + '<div class="actors">' + rows + '</div></section>';
  }

  var RENDER = {
    home: function (s, sid) {
      var wide = '', narrow = '', top = '', lead = '', foot = '';
      (s.blocks || []).forEach(function (b) {
        if (b.type === 'counts') {
          top += '<div class="tiles">' + b.items.map(function (it) {
            var n = pick(it.entity, it.where).length;
            return '<a class="tile ' + (it.tone === 'attention' && n ? 'att' : '') + '" href="#' + esc(it.to) + '"><span class="n">' + n + '</span><span><strong>' + esc(it.label) + '</strong>' + (it.hint ? '<span>' + esc(it.hint) + '</span>' : '') + '</span></a>';
          }).join('') + '</div>';
        } else if (b.type === 'queue') {
          wide += queueCards(b.queue, b.limit || 1);
        } else if (b.type === 'list') {
          wide += '<section class="card"><div class="card-head"><h2>' + esc(b.title) + '</h2>' + (b.more ? '<a href="#' + esc(b.more) + '">See all</a>' : '') + '</div>' + table(b.entity, pick(b.entity, b.where).slice(0, b.limit || 5), b.columns || columnsOf(b.entity)) + '</section>';
        } else if (b.type === 'feed') {
          /*
           * THE TRACE RUNS FULL WIDTH, UNDER the two columns.
           *
           * It was the right-hand column, 340px wide, carrying a title, a reason and a row of
           * chips per entry: every entry wrapped to six or seven lines and seven actions filled
           * a screen and a half. The same seven entries across the full width are three lines
           * each, which is the shape the reference uses and the only one that can be scanned.
           * The event trace is the demo's whole claim; it should not be the narrowest thing on
           * the page.
           */
          foot += '<section class="card pad"><div class="card-head" style="padding:0;border:0"><h2>' + esc(b.title) + '</h2>' + '<a href="#' + esc(b.feed) + '">Full log</a></div>' + (vActivity(b.limit || 6) || feedList(b.feed, b.limit || 6)) + (b.note ? '<p class="note" style="border-top:1px solid var(--line);padding-top:12px">' + esc(b.note) + '</p>' : '') + '</section>';
        }
      });
      /*
       * The plan's pictures, in the analysis order the rules set out: counts, then the one
       * picture of the whole, then what needs a person beside how the work narrowed. They are
       * ADDED to what the spec declared rather than replacing it, so a spec that already asks
       * for a queue and a feed keeps both, and a spec that declares no blocks at all (which the
       * fixtures do) still gets a readable screen.
       */
      var sp = planFor(sid);
      if (sp) {
        var measured = vTargetTiles(blockOf(sp, 'target_bar'));
        if (!top) top = vStatusTiles(blockOf(sp, 'status_pills'));
        if (measured) {
          // Appended INSIDE the existing tile row when the spec declared one, so counts and
          // measurements read as one band rather than two stacked strips.
          top = top && top.indexOf('</div>') > 0
            ? top.replace(/<\\/div>\\s*$/, measured + '</div>')
            : top + '<div class="tiles">' + measured + '</div>';
        }
        // The picture of the whole goes ABOVE the columns, full width. Inside \`wide\` it was
        // squeezed into two thirds of the page beside the activity feed, which is the one place
        // a timeline cannot afford to lose.
        lead = vTimeline(blockOf(sp, 'timeline'), sid) + vRoute(blockOf(sp, 'route_map'));
        var dec = wide ? '' : vDecisions(blockOf(sp, 'decision_cards'));
        var fun = sp.blocks.filter(function (b) { return b.kind === 'funnel'; })
          .map(function (b) { return vFunnel(b); }).join('');
        wide = wide + dec + fun + vQuote(blockOf(sp, 'quote_block'));
      }
      return head(s, s.clock === false ? '' : '<span class="pill">' + esc(SPEC.app.clock || '') + '</span>') + top + lead + '<div class="cols"><div class="wide">' + wide + '</div>' + (narrow ? '<div class="narrow">' + narrow + '</div>' : '') + '</div>' + foot;
    },
    /*
     * A STAGED BOARD, for a business whose work MOVES.
     *
     * The first screen type here that is not a list, a feed or a page of text, and the reason
     * the operating model exists at all: before it, a pipeline business got a table with a
     * status column, which answers "what are the records" when the question that business
     * actually asks every morning is "where is everything stuck".
     *
     * The stages are the enum's own \`values\`, IN THEIR DECLARED ORDER, because that order is
     * the business's order and nothing here is entitled to re-sort it. Labels and tones come
     * from the same field, so a board and a table of the same records never disagree about what
     * a state is called or whether it is the one that needs attention.
     *
     * A stage with nothing in it still draws. An empty column is a fact about the business, and
     * the version of this that hid empty columns made a stuck pipeline look like a short one.
     */
    /*
     * A SCHEDULE: the calendar IS the app, for a business whose work lands on a clock.
     *
     * A coverage business asks "what is still uncovered, and how long is left". Before this,
     * that business got a table of shifts with a status column, and the one picture that could
     * answer it was a block on a different screen.
     *
     * The lanes are the SAME planned timeline the home screen draws, not a second lane builder,
     * so the two can never disagree about the same shifts. Underneath, the rows in full, grouped
     * when the spec names something to group by, because "which office" is the first question
     * after "how many".
     */
    schedule: function (s, sid) {
      var sp = planFor(sid), rows = pick(s.entity, s.where);
      var pills = sp ? vStatusTiles(blockOf(sp, 'status_pills')) : '';
      var bars = sp ? vTargetTiles(blockOf(sp, 'target_bar')) : '';
      var tiles = pills || bars ? '<div class="tiles">' + pills + bars + '</div>' : '';
      var lanes = sp ? vTimeline(blockOf(sp, 'timeline'), sid) : '';
      var cols = s.columns || columnsOf(s.entity);
      var body;
      if (s.group && field(s.entity, s.group)) {
        /*
         * Group values are taken from the ROWS, in the order they first appear, not from a
         * sorted set. A sorted list of offices is a list nobody chose; first-seen order at
         * least follows the data the spec shipped.
         */
        var seen = [];
        rows.forEach(function (r) { if (seen.indexOf(r[s.group]) < 0) seen.push(r[s.group]); });
        body = seen.map(function (v) {
          var inGroup = rows.filter(function (r) { return r[s.group] === v; });
          var name = show(s.entity, s.group, inGroup[0]);
          return '<section class="card grp"><div class="card-head"><h2>' + name + '</h2>'
            + '<span class="pill">' + inGroup.length + '</span></div>'
            + table(s.entity, inGroup, cols.filter(function (c) { return c !== s.group; })) + '</section>';
        }).join('');
      } else {
        // \`grp\` either way: it is the hook that says "these are the records", and a rubric or a
        // test that counts groups must not also count whatever the visual plan added above.
        body = '<section class="card grp">' + table(s.entity, rows, cols) + '</section>';
      }
      return head(s, s.clock === false ? '' : '<span class="pill">' + esc(SPEC.app.clock || '') + '</span>')
        + tiles + lanes + body;
    },
    /*
     * A MONITOR IS THE WORK SORTED BY WHAT IS CLOSEST TO BREAKING.
     *
     * The business this shape belongs to does not ask "what is in the list". It asks "what is
     * about to go wrong, and how much room is left". So the screen is two groups, breaches first,
     * each sorted by how far past the line it is, and every row carries the measure as a bar
     * rather than a number, because a number against a limit is arithmetic the reader should not
     * have to do.
     *
     * A monitor needs a field that states a LIMIT, which is the one thing a measure cannot be
     * invented from: \`meter\` exists precisely because the data model said "target 30 minutes".
     * Without one there is nothing to be over, so this falls back to a list and says why, rather
     * than drawing an alarm with no threshold behind it.
     */
    /*
     * A LEDGER IS TWO RECORDS OF THE SAME TRUTH, AND THE WORK IS WHERE THEY DISAGREE.
     *
     * The business this belongs to does not ask "what are the invoices". It asks "which ones has
     * nobody paid", and the answer is a set difference the viewer should not have to compute by
     * reading two tables side by side. So the exceptions come first, under their own count, and
     * what reconciled sits below them.
     *
     * The match is the REF ITSELF, not a rule invented here. \`against\` names the other side and
     * \`via\` names the field on it that points back, so "matched" means a row on the other side
     * actually points at this one. Any cleverer pairing, on amounts or dates or names, would be
     * this engine deciding what agreement means for a business it knows nothing about.
     */
    /*
     * A CASE FILE BUSINESS OPENS INSIDE A CASE, NOT ON A TABLE OF THEM.
     *
     * One subject gathers documents, events and decisions over its life, so the question is
     * never "what are the cases", it is "where has this one got to". A list answers the wrong
     * question and makes the reader click before the demo shows anything.
     *
     * This deliberately REUSES \`detail\`, the record page the engine already draws: the facts
     * panel, everything that points at this record, and the log rendered as what happened. That
     * page was already a case file; nothing opened on it. A second layout saying the same thing
     * in different markup is how two views of one record start to disagree.
     *
     * \`detail\` brings its own heading and breadcrumb, which is why there is no \`head(s)\` here:
     * the case's own name is the better title, and two headings would be worse than one.
     */
    casefile: function (s, sid) {
      var rows = pick(s.entity, s.where);
      if (!rows.length) {
        if (window.console) {
          console.warn('casefile: "' + s.entity + '" has no rows to open; rendering as a list');
        }
        return RENDER.list(s, sid);
      }
      var chosen = (s.subject ? find(s.entity, s.subject) : null) || rows[0];
      var others = rows.length > 1
        ? '<nav class="cases" aria-label="' + esc(ent(s.entity).plural || s.entity) + '">'
          + rows.map(function (r) {
            return '<a class="' + (r.id === chosen.id ? 'on' : '') + '" href="#'
              + routeOf(s.entity, r) + '">' + esc(title(s.entity, r)) + '</a>';
          }).join('')
        + '</nav>'
        : '';
      return others + detail(s.entity, chosen);
    },

    ledger: function (s, sid) {
      var other = s.against && SPEC.entities[s.against];
      var ref = other ? field(s.against, s.via) : null;
      if (!other || !ref || ref.type !== 'ref' || ref.ref !== s.entity) {
        if (window.console) {
          console.warn('ledger: "' + s.against + '" has no ref field "' + s.via
            + '" pointing at "' + s.entity + '"; rendering as a list');
        }
        return RENDER.list(s, sid);
      }
      var rows = pick(s.entity, s.where), cols = s.columns || columnsOf(s.entity);
      var seen = {};
      rowsOf(s.against).forEach(function (r) {
        var k = r[s.via];
        if (k !== null && k !== undefined && k !== '') seen[k] = (seen[k] || 0) + 1;
      });
      var open = rows.filter(function (r) { return !seen[r.id]; });
      var done = rows.filter(function (r) { return !!seen[r.id]; });

      var section = function (name, list, att, empty) {
        return '<section class="card grp' + (att && list.length ? ' att' : '') + '">'
          + '<div class="card-head"><h2>' + esc(name) + '</h2>'
          + '<span class="pill' + (att && list.length ? ' attention' : '') + '">' + list.length + '</span></div>'
          + (list.length ? table(s.entity, list, cols) : '<div class="empty">' + esc(empty) + '</div>')
          + '</section>';
      };

      var mine = ent(s.entity), theirs = other;
      var tiles = '<div class="tiles">'
        + '<div class="tile' + (open.length ? ' t-att' : '') + '"><span class="n">' + open.length + '</span>'
        + '<span><strong>' + esc('Not in ' + (theirs.plural || s.against)) + '</strong></span></div>'
        + '<div class="tile"><span class="n">' + rows.length + '</span>'
        + '<span><strong>' + esc(mine.plural || s.entity) + '</strong></span></div>'
        + '<div class="tile"><span class="n">' + rowsOf(s.against).length + '</span>'
        + '<span><strong>' + esc(theirs.plural || s.against) + '</strong></span></div>'
        + '</div>';

      return head(s) + tiles
        + section('Not matched in ' + (theirs.plural || s.against), open, true,
          'Both sides agree in this sample.')
        + section('Matched', done, false, 'Nothing has been matched yet.');
    },

    monitor: function (s, sid) {
      var f = field(s.entity, s.measure), rows = pick(s.entity, s.where);
      if (!f || f.type !== 'meter') {
        if (window.console) {
          console.warn('monitor: "' + s.entity + '" has no measured field "' + s.measure
            + '" with a stated limit; rendering as a list');
        }
        return RENDER.list(s, sid);
      }
      var cols = s.columns || columnsOf(s.entity);
      if (cols.indexOf(s.measure) < 0) cols = [s.measure].concat(cols);

      var over = [], within = [];
      rows.forEach(function (r) { (overLimit(f, r[s.measure]) ? over : within).push(r); });
      var worstFirst = function (a, b) { return Number(b[s.measure]) - Number(a[s.measure]); };
      over.sort(worstFirst);
      within.sort(worstFirst);

      var section = function (name, list, att) {
        var body = list.length
          ? table(s.entity, list, cols)
          : '<div class="empty">' + esc(att ? 'Nothing is over the limit in this sample.' : 'Everything here is over the limit.') + '</div>';
        return '<section class="card grp' + (att && list.length ? ' att' : '') + '">'
          + '<div class="card-head"><h2>' + esc(name) + '</h2>'
          + '<span class="pill' + (att && list.length ? ' attention' : '') + '">' + list.length + '</span></div>'
          + body + '</section>';
      };

      var sp = planFor(sid);
      var bars = sp ? vTargetTiles(blockOf(sp, 'target_bar')) : '';
      var pills = sp ? vStatusTiles(blockOf(sp, 'status_pills')) : '';
      var tiles = pills || bars ? '<div class="tiles">' + pills + bars + '</div>' : '';
      /*
       * The heading says which line was crossed, because they are not the same line. A business
       * that asked to be told at 24 minutes against a limit of 30 gets a group holding rows that
       * are over AND rows that are approaching, and calling that "past the limit" would be a
       * false statement about a row at 26.
       */
      var heading = f.warn === undefined || f.warn === null
        ? 'Over the limit'
        : 'Over or approaching the limit';
      return head(s) + tiles
        + section(heading, over, true)
        + section('Within the limit', within, false);
    },
    board: function (s, sid) {
      var f = field(s.entity, s.stages), rows = pick(s.entity, s.where);
      if (!f || !(f.values || []).length) {
        /*
         * A spec that claims a board without a staged field is a spec that was hand-edited
         * past the contract, since \`validateOperatingModel\` refuses that claim at the write.
         * Render the records rather than an error, because a client is looking at this, and
         * say so on the console so it is not silent for whoever is debugging it.
         */
        if (window.console) console.warn('board: "' + s.entity + '" has no enum field "' + s.stages + '"; rendering as a list');
        return RENDER.list(s, sid);
      }
      var cols = (f.values || []).map(function (v) {
        var inStage = rows.filter(function (r) { return r[f.key] === v; });
        var tone = (f.tones || {})[v] || '';
        var cards = inStage.map(function (r) {
          var facts = (s.facts || []).filter(function (k) { return k !== f.key; }).slice(0, 3)
            .map(function (k) { return '<span class="f">' + show(s.entity, k, r) + '</span>'; }).join('');
          return '<a class="bcard ' + esc(tone) + '" href="#' + routeOf(s.entity, r) + '">'
            + '<strong>' + esc(s.card_title ? fill(s.card_title, s.entity, r) : title(s.entity, r)) + '</strong>'
            + facts + '</a>';
        }).join('');
        return '<div class="bcol ' + (tone === 'att' ? 'att' : '') + '">'
          + '<h3><span>' + esc((f.labels || {})[v] || v) + '</span><span class="n">' + inStage.length + '</span></h3>'
          + (cards || '<div class="empty">None</div>') + '</div>';
      }).join('');
      return head(s) + '<div class="board">' + cols + '</div>';
    },
    list: function (s, sid) {
      var rows = pick(s.entity, s.where), chips = '';
      if (s.filter) {
        var f = field(s.entity, s.filter), cur = FILTERS[sid] || '';
        var vals = f.type === 'ref' ? rowsOf(f.ref).map(function (r) { return [r.id, title(f.ref, r)]; }) : Object.keys(rows.reduce(function (m, r) { m[r[s.filter]] = 1; return m; }, {})).map(function (v) { return [v, (f.labels || {})[v] || v]; });
        chips = '<div class="chips" role="group" aria-label="Filter by ' + esc(f.label) + '"><button type="button" class="chip" data-filter="" aria-pressed="' + (cur === '' ? 'true' : 'false') + '">All</button>' + vals.map(function (v) { return '<button type="button" class="chip" data-filter="' + esc(v[0]) + '" aria-pressed="' + (cur === String(v[0]) ? 'true' : 'false') + '">' + esc(v[1]) + '</button>'; }).join('') + '</div>';
        if (cur) rows = rows.filter(function (r) { return String(r[s.filter]) === cur; });
      }
      /*
       * The table stays, and the pictures sit under it. The rules' composition for a list screen
       * is "keep the table, then show what it cannot": how the rows compare, and how the work
       * actually went. Replacing the table would take away the one view where every value is
       * readable and traceable.
       */
      var spL = planFor(sid), extra = '';
      if (spL) {
        extra = vBars(blockOf(spL, 'comparison_bars'), sid) + vSteps(blockOf(spL, 'step_path')) +
          vMatrix(blockOf(spL, 'matrix')) + vQuote(blockOf(spL, 'quote_block'), rows);
      }
      return head(s) + chips + '<section class="card">' + table(s.entity, rows, s.columns || columnsOf(s.entity)) + '</section>' + extra + (s.note ? '<p class="note">' + esc(s.note) + '</p>' : '');
    },
    queue: function (s, sid) {
      var done = rowsOf(s.entity).filter(function (r) { return !matches(r, s.pending); });
      /*
       * \`queueCards\` needs the screen's own \`pending\` and \`card_title\` configuration. A spec that
       * declares a queue screen without them rendered "Nothing is waiting", while the plan had
       * found rows an action was waiting on. The plan's answer is the fallback, so the empty
       * state is only reached when there is genuinely nothing.
       */
      var cards = s.pending ? queueCards(sid) : vDecisions(globalBlock('decision_cards'));
      return head(s) + (cards || '<section class="card"><div class="empty">Nothing is waiting on ' + esc(SPEC.app.persona.name) + '.</div></section>') +
        '<section class="card"><div class="card-head"><h2>Decided</h2></div>' + table(s.entity, done, s.columns || columnsOf(s.entity)) + '</section>';
    },
    feed: function (s, sid) {
      return head(s) + '<section class="card pad">' + feedList(sid) + '</section>';
    },
    roster: function (s) {
      var auto = { acts_autonomously: ['Runs on its own', ''], acts_with_approval: ['Prepares, then a person releases it', 'human'], suggests: ['Drafts for a person', 'human'] };
      var agents = (SPEC.agents || []).map(function (a) {
        var m = auto[a.autonomy] || [a.autonomy, ''];
        return '<div class="card agent"><div class="row"><h3>' + esc(a.name) + '</h3><span class="who ' + m[1] + '">' + (m[1] ? 'Agent + person' : 'Agent') + '</span></div><p>' + esc(a.purpose) + '</p><small>Starts when: ' + esc(a.trigger) + '</small><small>' + esc(m[0]) + (a.stops_when ? ' · stops and asks when: ' + esc(a.stops_when) : '') + '</small>' + (a.screen ? '<a href="#' + esc(a.screen) + '">See it in the demo</a>' : '') + '</div>';
      }).join('');
      var people = (SPEC.people || []).map(function (p) {
        return '<div class="card agent"><div class="row"><h3>' + esc(p.role) + '</h3><span class="who human">Person</span></div><ul style="margin:0;padding-left:18px">' + (p.decides || []).map(function (d) { return '<li>' + esc(d) + '</li>'; }).join('') + '</ul>' + (p.screen ? '<a href="#' + esc(p.screen) + '">Where they do it</a>' : '') + '</div>';
      }).join('');
      /*
       * Guard 4: never show an empty state the data contradicts.
       *
       * This screen used to print "The plan names no agents" whenever \`plan.agents\` was empty,
       * on a page whose own activity log named twelve. The roster the events describe is drawn
       * first, and the plan's lists only fill in behind it. The empty states now say what is
       * actually missing, which is the plan's description of the agents and not the agents.
       */
      var actors = vActors(globalBlock('actor_summary'));
      var noAgents = actors
        ? '<div class="card"><div class="empty">The plan does not describe these agents yet. What they did is above.</div></div>'
        : '<div class="card"><div class="empty">The plan names no agents.</div></div>';
      /*
       * The route first, then who did what. A roster answers who is involved; the route answers
       * how work travels between them, and the second is the question a reader is holding when
       * they open a screen called "who does what".
       */
      return head(s) + vRoute(blockOf(planFor(CURRENT), 'route_map')) + actors + '<div class="split"><div class="stack"><h2>Done by agents</h2>' + (agents || noAgents) + '</div><div class="stack"><h2>Decided by people</h2>' + (people || '<div class="card"><div class="empty">The plan names no human decisions.</div></div>') + '</div></div>';
    },
    rules: function (s) {
      var g = (SPEC.guardrails || []).map(function (x) {
        return '<div class="card agent"><div class="row"><h3>' + esc(x.id) + '</h3><span class="pill strong">Must never happen</span></div><p>' + esc(x.statement) + '</p>' + (x.shown_as ? '<small>In this demo: ' + esc(x.shown_as) + '</small>' : '') + '</div>';
      }).join('');
      var sys = (SPEC.systems || []).map(function (n) { return '<div class="card agent"><div class="row"><h3>' + esc(n) + '</h3><span class="pill">Simulated</span></div><small>The real app connects here. This demo does not.</small></div>'; }).join('');
      var src = SPEC.source || {};
      var cov = (SPEC.coverage || []).map(function (c) {
        return '<tr><td class="title">' + esc(c.story) + '</td><td>' + esc(c.title || '') + '</td><td>' + (c.screen ? '<a href="#' + esc(c.screen) + '">' + esc(c.label || 'Open') + '</a>' : '<span class="note">' + esc(c.note || 'Not shown') + '</span>') + '</td></tr>';
      }).join('');
      var coverage = cov ? '<section class="card"><div class="card-head"><h2>What this demo covers</h2><span class="note">One row per story in the plan</span></div><div class="scroll"><table><thead><tr><th scope="col">Story</th><th scope="col">What it builds</th><th scope="col">Where to see it</th></tr></thead><tbody>' + cov + '</tbody></table></div></section>' : '';
      return head(s) + coverage + '<div class="split"><div class="stack"><h2>Guardrails</h2>' + (g || '<div class="card"><div class="empty">The plan has no guardrails.</div></div>') + '</div><div class="stack"><h2>Connections</h2>' + sys +
        '<h2>About this demo</h2><div class="card agent"><p>Every person, time and number on these screens is made up. The screens, rules and agents come from the project plan.</p><dl class="facts"><dt>Project</dt><dd>' + esc(src.project) + '</dd><dt>Plan</dt><dd>version ' + esc(src.plan_version) + ' · ' + esc(String(src.plan_sha256 || '').slice(0, 12)) + '</dd><dt>Sample seed</dt><dd>' + esc(src.seed) + '</dd><dt>Built</dt><dd>' + esc(String(src.generated_at || '').slice(0, 10)) + '</dd></dl></div></div></div>';
    }
  };

  /*
   * The trust screen. Added as its own assignment rather than inside the
   * RENDER literal above because \`boot()\` also synthesizes a screen of this
   * type when a spec does not declare one: the standard asks for the timeline
   * to be universal, so it cannot depend on each project's spec remembering
   * to ask for it.
   */
  RENDER.trust = function (s) {
    var n = (SPEC.events || []).length;
    return head(s, '<span class="pill">' + n + (n === 1 ? ' action' : ' actions') + '</span>')
      + '<section class="card pad">' + trustTimeline(s.limit) + '</section>'
      + '<p class="note" style="margin-top:14px">Every line above is invented sample data. '
      + 'The real system records the same fields for every action an agent takes, which is what '
      + 'makes a line like this auditable rather than decorative.</p>';
  };

  function detail(ekey, row) {
    var e = ent(ekey), listScreen = Object.keys(SPEC.screens).find(function (k) { var s = SPEC.screens[k]; return (s.type === 'list' || s.type === 'queue') && s.entity === ekey; });
    var h = '<div class="crumbs">' + (listScreen ? '<a href="#' + listScreen + '">' + esc(SPEC.screens[listScreen].title) + '</a>' : '<span>' + esc(e.plural || e.label) + '</span>') + '<span aria-hidden="true">/</span><span>' + esc(title(ekey, row)) + '</span></div>';
    var status = (e.fields || []).find(function (f) { return f.type === 'enum' && f.key === (e.status || 'status'); });
    h += '<div class="head"><div><h1>' + esc(title(ekey, row)) + '</h1>' + (e.detail_subtitle ? '<p>' + esc(fill(e.detail_subtitle, ekey, row)) + '</p>' : '') + '</div><div class="actions">' + (status ? show(ekey, status.key, row) : '') + actionButtons(ekey, row, e.actions) + '</div></div>';
    var facts = '<section class="card pad"><h2>' + esc(e.label) + '</h2><dl class="facts">' + (e.fields || []).map(function (f) { return '<dt>' + esc(f.label) + '</dt><dd>' + show(ekey, f.key, row) + '</dd>'; }).join('') + '</dl></section>';
    var related = '';
    Object.keys(SPEC.entities).forEach(function (ok) {
      (ent(ok).fields || []).forEach(function (f) {
        if (f.type !== 'ref' || f.ref !== ekey) return;
        var rs = rowsOf(ok).filter(function (r) { return r[f.key] === row.id; });
        if (!rs.length) return;
        var L = SPEC.app.log;
        if (L && L.entity === ok) {
          var fs = Object.keys(SPEC.screens).find(function (k) { return SPEC.screens[k].type === 'feed' && SPEC.screens[k].entity === ok; });
          var fd = SPEC.screens[fs];
          related += '<section class="card pad"><h2>What happened</h2><ol class="feed">' + rs.map(function (r) { return '<li><time>' + esc(r[fd.time]) + '</time><div>' + esc(r[fd.text]) + '<div class="meta"><span class="who ' + (r[fd.kind] === 'human' ? 'human' : '') + '">' + (r[fd.kind] === 'human' ? 'Person' : 'Agent') + '</span>' + esc(r[fd.actor]) + '</div></div></li>'; }).join('') + '</ol></section>';
        } else {
          related += '<section class="card"><div class="card-head"><h2>' + esc(ent(ok).plural || ent(ok).label) + '</h2><span class="note">' + rs.length + '</span></div>' + table(ok, rs, columnsOf(ok, f.key)) + '</section>';
        }
      });
    });
    return h + '<div class="cols"><div class="wide">' + (related || '<section class="card"><div class="empty">Nothing else in this sample points at this record.</div></section>') + '</div><div class="narrow">' + facts + '</div></div>';
  }

  // ---- shell ----------------------------------------------------------------
  // ---- the trust timeline ---------------------------------------------------
  /*
   * Renders SPEC.events: one row per action, in the order the spec lists them.
   *
   * Deliberately NOT re-sorted and deliberately NOT locale-formatted. The
   * producer owns the order, and \`toLocaleString\` would make one spec render
   * different bytes on a machine in another timezone, which breaks the
   * determinism the rest of this pipeline is built on.
   */
  var APPROVAL = {
    granted: ['ok', 'Approved by'],
    pending: ['attention', 'Waiting on'],
    denied: ['danger', 'Refused by'],
    not_required: ['faded', 'No approval needed']
  };

  // Named environments only. An allow-list rather than an echo, so a
  // hand-edited spec cannot get the word "production" onto a simulated screen,
  // and so the fallback still says plainly that this is not live.
  var ENVS = { demo: 'Demo data', sandbox: 'Sandbox', simulation: 'Simulation' };
  function envOf(v) {
    return Object.prototype.hasOwnProperty.call(ENVS, v) ? ENVS[v] : 'Not a live environment';
  }

  function trustEvent(e) {
    var st = statusOf(e.status);
    var a = e.actor || {};
    var ap = e.approval || {};
    var appr = Object.prototype.hasOwnProperty.call(APPROVAL, ap.status)
      ? APPROVAL[ap.status]
      : ['danger', 'Approval state unrecognized'];
    var when = String(e.occurred_at || '');

    var h = '<li>';
    h += '<time datetime="' + esc(when) + '">' + esc(when.slice(11, 16)) + '<br>' + esc(when.slice(0, 10)) + '</time>';
    h += '<div>';

    // What was done, and the state it is ACTUALLY in.
    h += '<div class="what"><b>' + esc(e.action) + '</b>'
      + '<span class="pill ' + st.tone + '">' + esc(st.label) + '</span>'
      + '<span class="pill' + (e.risk_level === 'high' ? ' attention' : '') + '">'
      + esc(e.risk_level ? e.risk_level + ' risk' : 'risk not stated') + '</span>'
      + '<span class="pill tier">' + esc(tierOf(e.autonomy_tier)) + '</span>'
      + '<span class="pill faded">' + esc(envOf(e.environment)) + '</span></div>';

    // Why. One line, and labelled as narrative rather than as the record.
    h += '<p class="why">' + esc(e.reason_summary) + '</p>';

    // Who acted, whether that identity was actually established, and which
    // human is accountable either way.
    h += '<div class="actor"><span>'
      + (a.type === 'agent' ? 'Agent' : (a.type === 'human' ? 'Person' : 'System'))
      + ' <b>' + esc(a.label) + '</b>' + (a.id ? ' <code>' + esc(a.id) + '</code>' : '') + '</span>'
      + '<span>' + (a.verified
        ? 'identity verified'
        : '<span class="unverified">identity asserted, not verified</span>') + '</span>'
      + '<span>accountable: <b>' + esc(e.human_owner_id) + '</b></span>'
      + '<span class="pill ' + appr[0] + '">' + esc(appr[1])
      + (ap.assigned_to ? ' ' + esc(ap.assigned_to) : '') + '</span></div>';

    // What it touched, whether it can be undone, and what backs it up.
    // An empty evidence list says so out loud: a blank space reads as "fine".
    var evid = (e.evidence_refs || []).length
      ? (e.evidence_refs || []).map(function (r) { return '<code>' + esc(r) + '</code>'; }).join('')
      : '<span class="unverified">no evidence attached</span>';
    h += '<div class="refs">'
      + '<span class="pill ' + (e.reversible ? 'faded' : 'attention') + '">'
      + (e.reversible ? 'Reversible' : 'Cannot be undone') + '</span>'
      + (e.recovery_ref ? '<span>recovery <code>' + esc(e.recovery_ref) + '</code></span>' : '')
      + ((e.side_effects || []).length
        ? '<span>touched ' + (e.side_effects || []).map(esc).join(', ') + '</span>'
        : '<span>no side effects</span>')
      + '<span>evidence ' + evid + '</span>'
      + ((e.policy_refs || []).length
        ? '<span>policy ' + (e.policy_refs || []).map(function (r) { return '<code>' + esc(r) + '</code>'; }).join('') + '</span>'
        : '')
      + '<span>trace <code>' + esc(e.trace_id) + '</code></span>'
      + '</div>';

    return h + '</div></li>';
  }

  function trustTimeline(limit) {
    var evs = SPEC.events || [];
    if (limit) evs = evs.slice(0, limit);
    if (!evs.length) return '<div class="empty">No actions have been recorded in this demo.</div>';
    return '<ul class="tl">' + evs.map(trustEvent).join('') + '</ul>';
  }

  /*
   * The permanent "this is not real" strip. ONE copy, rendered by both the
   * working page and the error page.
   *
   * The error page used to render without it, so a viewer who hit a load
   * failure saw a bare message with nothing on screen saying that what they
   * were looking at was a simulation. Two copies of this markup could also
   * drift into saying different things, which is the hazard the whole kit is
   * organized against.
   */
  function strip(withControls) {
    var a = (SPEC && SPEC.app) || {};
    var src = (SPEC && SPEC.source) || {};
    var right = '';
    if (withControls) {
      /*
       * The moment the sample is set in, on EVERY screen.
       *
       * It was a pill on the home screen only, so a reader who opened the roster or the rules
       * had no way to tell when "now" was. A visual audit caught it on exactly those three
       * screens. The reference console carries it in the header for the same reason: a sample
       * that cannot say when it is asks the reader to assume, and the whole banner beside it is
       * there to stop them assuming.
       */
      /*
       * \`app.clock\` is the spec's own words for its moment and wins. A spec that never set one
       * is not excused: the engine knows when the demo is from the latest action on its own
       * timeline, so it says that instead of saying nothing.
       */
      var asOf = a.clock || (PLAN && PLAN.now && msOf(PLAN.now) !== null ? clockLabel(msOf(PLAN.now)) : '');
      right = (asOf ? '<span class="as-of">as of ' + esc(asOf) + '</span>' : '')
        + '<code>plan v' + esc(src.plan_version) + ' · ' + esc(String(src.plan_sha256 || '').slice(0, 7)) + '</code>'
        + '<button type="button" id="reset">Reset demo</button>'
        + (a.command_center_href ? '<a href="' + esc(a.command_center_href) + '">Command Center</a>' : '');
    }
    // "Sample data" in so many words: STORY-900's acceptance asks for a banner that says the data
    // is sample data, and "simulated" alone left a student's agent ticking it on a near miss (v12).
    return '<div class="demo-strip"><span><strong>DEMO</strong> · ' + esc(SIMULATED) + '.'
      + ' Sample data only.'
      + (a.name ? ' A preview of the finished ' + esc(a.name) + '.' : '')
      + ' Nothing here was produced by the real system.</span>'
      + '<span class="right">' + right + '</span></div>';
  }

  /*
   * One tab per screen the spec names, in one row, grouped as the spec groups them.
   *
   * \`title\` carries the group, because the hairline between clusters says THAT there is a
   * grouping without saying what it is called, and the name is in the spec either way.
   */
  function nav(active) {
    return (SPEC.nav || []).map(function (g) {
      return '<div class="nav-group nav">' + g.items.map(function (it) {
        var extra = '';
        if (it.badge) { var n = pick(it.badge.entity, it.badge.where).length; if (n) extra = '<span class="' + (it.badge.tone === 'attention' ? 'badge' : 'count') + '">' + n + (it.badge.suffix ? ' ' + esc(it.badge.suffix) : '') + '</span>'; }
        return '<a href="#' + esc(it.screen) + '"' + (it.screen === active ? ' aria-current="page"' : '')
          + (g.group ? ' title="' + esc(g.group) + '"' : '') + '>'
          + icon(it.icon) + '<span class="lbl">' + esc(it.label) + '</span>' + extra + '</a>';
      }).join('') + '</div>';
    }).join('');
  }
  /*
   * The story the demo opens with, or nothing at all.
   *
   * Three things are deliberate here. It is DERIVED from the event stream rather than read from a
   * \`story\` field, so the five demos already published get one the moment this engine ships and
   * nobody has to regenerate or re-approve a link they have shared. It calls \`safeDemoRecap\`,
   * which returns null rather than a recap carrying a numeral no recorded figure accounts for, so
   * an invented number cannot reach this page even if a future edit to a sentence invents one.
   * And it is guarded the same way the visual plan is: if the rules are missing or throw, the
   * page comes up exactly as it did before, because a cover is worth less than a working demo.
   */
  function cover() {
    if (typeof VISUAL === 'undefined' || !VISUAL || !VISUAL.safeDemoRecap) return '';
    var r;
    try { r = VISUAL.safeDemoRecap(SPEC); } catch (err) {
      if (window.console && console.warn) console.warn('[demo] recap skipped:', err && err.message);
      return '';
    }
    if (!r) return '';
    return '<section class="card pad cover" aria-label="What happened here">'
      + '<div class="beats">' + r.beats.map(function (b) { return '<span class="beat">' + esc(b.key) + '</span>'; }).join('') + '</div>'
      + '<p>' + esc(r.paragraph) + '</p></section>';
  }
  function render() {
    ACTIONS = [];
    var name = (location.hash || '').replace(/^#/, ''), first = SPEC.nav[0].items[0].screen;
    var body, active;
    if (!SPEC.screens[name] && !ROUTES[name]) name = first;
    CURRENT = name; active = name;
    if (SPEC.screens[name]) body = RENDER[SPEC.screens[name].type](SPEC.screens[name], name);
    else if (ROUTES[name]) {
      var rt = ROUTES[name], row = find(rt.ekey, rt.id);
      body = row ? detail(rt.ekey, row) : null;
      active = Object.keys(SPEC.screens).find(function (k) { var s = SPEC.screens[k]; return (s.type === 'list' || s.type === 'queue') && s.entity === rt.ekey; }) || '';
    }
    if (!body) { active = first; body = RENDER[SPEC.screens[first].type](SPEC.screens[first], first); }
    var a = SPEC.app;
    // "(simulated)" and not just "demo": the tab title is the one piece of this page that
    // survives into a screenshot, a screen share or a bookmark, where the banner does not.
    // demoRender.ts sets the same words server-side for the moment before this runs.
    document.title = a.name + ' demo (simulated)';
    document.getElementById('app').innerHTML =
      strip(true) +
      '<header class="top"><div class="top-in"><div class="brand-row">' +
      '<a class="brand" href="#' + esc(first) + '"><span class="mark">' + esc(a.name.charAt(0)) + '</span>' + esc(a.name) + '</a>' +
      (a.descriptor ? '<span class="desc">' + esc(a.descriptor) + '</span>' : '') +
      ((SPEC.systems || []).length ? '<span class="conn-line">Connections · simulated: ' + SPEC.systems.map(function (n) { return '<i></i>' + esc(n); }).join(' ') + '</span>' : '') +
      '<span class="persona"><span class="av">' + esc(a.persona.name.charAt(0)) + '</span><span><b>' + esc(a.persona.name) + '</b> · ' + esc(a.persona.role) + '</span></span>' +
      '</div><nav class="tabs" aria-label="Main">' + nav(active) + '</nav></div></header>' +
      // The cover belongs to the demo, not to a page, so it is drawn once on the screen a reader
      // lands on. Repeating it above every page would turn a story into a banner.
      '<main><div class="page">' + (active === first ? cover() : '') + body + '</div></main>';
  }
  function boot(spec) {
    SPEC = spec;
    if (!SPEC || !SPEC.screens || !SPEC.nav) throw new Error('demo-spec.json has no screens or nav.');

    /*
     * What this demo draws, decided once, here.
     *
     * Wrapped, and the wrapping is the point: the rules are the new part of this engine and the
     * tables are the old part that works. If planning throws on some spec shape nobody has seen,
     * the demo must come up as it did before, not go blank. PLAN stays null, every visual call
     * site is already guarded on it, and the console says why for whoever is looking.
     */
    try {
      PLAN = (typeof VISUAL !== 'undefined' && VISUAL && VISUAL.visualPlan) ? VISUAL.visualPlan(SPEC) : null;
    } catch (err) {
      PLAN = null;
      if (window.console && console.warn) console.warn('demo: the visual rules did not run; falling back to tables.', err);
    }
    if (SPEC.app.accent) document.documentElement.style.setProperty('--accent', SPEC.app.accent);

    /*
     * The trust timeline is universal, so the ENGINE adds it when a spec does
     * not declare one.
     *
     * The requirement is that every generated demo inherits the timeline.
     * Leaving each project's spec responsible for asking would mean the one
     * spec that forgets ships a demo with no accountability surface at all,
     * and that is the demo that gets shown to the person who most needs it.
     *
     * Idempotent and additive: it never replaces a trust screen the spec
     * declared, and it appends a nav group rather than editing one.
     */
    if ((SPEC.events || []).length) {
      var declared = Object.keys(SPEC.screens).some(function (k) {
        return SPEC.screens[k] && SPEC.screens[k].type === 'trust';
      });
      if (!declared) {
        SPEC.screens[TRUST_SCREEN] = {
          type: 'trust',
          title: 'Trust and activity',
          subtitle: 'Every action in this demo: who did it, which person is accountable, and what state it is actually in.'
        };
        SPEC.nav = SPEC.nav.concat([{
          group: 'Accountability',
          items: [{ label: 'Trust and activity', screen: TRUST_SCREEN, icon: 'shield' }]
        }]);
      }
    }
    var load = function () {
      ROWS = {}; ROUTES = {};
      Object.keys(SPEC.entities).forEach(function (k) {
        ROWS[k] = JSON.parse(JSON.stringify(SPEC.entities[k].rows || []));
        ROWS[k].forEach(function (r) { ROUTES[routeOf(k, r)] = { ekey: k, id: r.id }; });
      });
    };
    load();
    document.addEventListener('click', function (ev) {
      var b = ev.target.closest('button');
      if (!b) return;
      if (b.id === 'reset') { load(); FILTERS = {}; render(); toast('Demo reset to its starting sample.'); }
      else if (b.dataset.act !== undefined) { var x = ACTIONS[Number(b.dataset.act)]; if (x) act(x.ekey, x.id, x.action); }
      else if (b.dataset.filter !== undefined) { FILTERS[CURRENT] = b.dataset.filter; render(); }
    });
    window.addEventListener('hashchange', function () { render(); window.scrollTo(0, 0); });
    /*
     * The chart's viewBox is chosen once per render from the viewport, so a phone turned
     * sideways would otherwise keep drawing at the width it had when the page loaded.
     *
     * It re-renders only when the BREAKPOINT is crossed, not on every resize event. Dragging a
     * desktop window fires this continuously, and a re-render rebuilds the screen and loses
     * anything the reader has done on it. Crossing 640px is the only change that alters what
     * the chart can draw, and it is a thing that happens once when a device is rotated.
     */
    var wasNarrow = window.innerWidth <= 640;
    window.addEventListener('resize', function () {
      var isNarrow = window.innerWidth <= 640;
      if (isNarrow === wasNarrow) return;
      wasNarrow = isNarrow;
      render();
    });
    render();
  }
  function fail(msg) {
    // strip() first: a failure page with no label is a page that has quietly
    // stopped saying this is a simulation.
    document.getElementById('app').innerHTML = strip(false) + '<div class="err"><strong>The demo could not load.</strong><p>' + esc(msg) + '</p><p>If you opened this file with a double-click, the browser blocks it from reading demo-spec.json. Run <code>node tools/build-standalone.mjs</code> to make a single file that opens anywhere, or serve the folder over HTTP.</p></div>';
  }

  var inline = {};
  try { inline = JSON.parse(document.getElementById('demo-spec').textContent || '{}'); } catch (e) { inline = {}; }
  if (inline && inline.screens) { try { boot(inline); } catch (e) { fail(e.message); } }
  else {
    fetch('demo-spec.json', { cache: 'no-store' })
      .then(function (r) { if (!r.ok) throw new Error('demo-spec.json returned HTTP ' + r.status); return r.json(); })
      .then(boot)
      .catch(function (e) { fail(e.message); });
  }
})();
</script>
</body>
</html>
`;

/** Byte-for-byte `demoKitAssets/scaffold-demo-spec.mjs`. */
export const DEMO_KIT_SCAFFOLD_MJS = `#!/usr/bin/env node
/*
 * scaffold-demo-spec: read a project's Command Center data and write a first-pass
 * demo-spec.json at schema_version 2: screens, navigation, the Human / Agent split, seeded
 * sample rows, AND the trust-and-work timeline the spec contract requires.
 *
 *   node tools/scaffold-demo-spec.mjs --repo <repo root> [--out demo/demo-spec.json]
 *
 * \`scaffold-demo-events.mjs\` must sit BESIDE this file: it builds the timeline and is imported
 * by relative path, so moving one without the other stops the tool at its first line.
 *
 * READS (all written by the spine or by STORY-000, never by this tool):
 *   .colaberry/plan.json            requirements, stories, agents, derived roles/systems/guardrails
 *   .colaberry/manifest.json        plan version + hash (stamped on the demo so staleness shows)
 *   command-center/data-model.json  the proposed tables: the shape of the sample data
 *
 * PURE apart from the file reads and the one write: no clock, no network, no Math.random.
 * The sample is seeded from the plan hash, so the same plan always gives the same demo
 * and a reviewer can tell "the plan changed" from "the dice changed".
 *
 * This is the FLOOR, not the finished demo. It is correct and connected but generic.
 * The story prompt has the builder's agent refine it into one believable scenario.
 */
import fs from 'node:fs';
import path from 'node:path';
// Ships beside this file, in the same kit. The timeline is its own job; see its header.
import { buildEvents } from './scaffold-demo-events.mjs';
import { shapeToScreens, SHAPE_KINDS } from './scaffold-shape-to-screens.mjs';
import { KIT_VERSION } from './scaffold-kit-version.mjs';

const args = Object.fromEntries(process.argv.slice(2).reduce((acc, a, i, all) => (a.startsWith('--') ? [...acc, [a.slice(2), all[i + 1]]] : acc), []));
const repo = args.repo || '.';
const out = args.out || path.join(repo, 'demo', 'demo-spec.json');
const read = (p) => JSON.parse(fs.readFileSync(path.join(repo, p), 'utf8'));
const tryRead = (p) => { try { return read(p); } catch { return null; } };

const plan = read('.colaberry/plan.json');
const manifest = tryRead('.colaberry/manifest.json') || {};
const model = tryRead('command-center/data-model.json') || { tables: [] };
const tables = model.tables || [];
const derived = plan.derived || {};
const project = plan.project || {};
const sha = manifest.plan_sha256 || project.plan_sha256 || '';

// ---- seeded randomness -------------------------------------------------------
const seed = parseInt(sha.slice(0, 8), 16) || 1;
let state = seed >>> 0;
const rnd = () => { state = (state + 0x6D2B79F5) >>> 0; let t = state; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const int = (lo, hi) => lo + Math.floor(rnd() * (hi - lo + 1));
const one = (xs) => xs[Math.floor(rnd() * xs.length)];

const FIRST = ['Ana', 'Ben', 'Elena', 'Jo', 'Leah', 'Marcus', 'Priya', 'Sam', 'Tomas', 'Noor', 'Wei', 'Imani', 'Luca', 'Dara'];
const LAST = ['Flores', 'Carter', 'Ruiz', 'Tanaka', 'Brandt', 'Bell', 'Nair', 'Okafor', 'Vega', 'Haddad', 'Chen', 'Mbeki', 'Rossi', 'Quinn'];
const AREAS = ['North side', 'Riverside', 'Old Town', 'East End', 'Hillcrest', 'Lakeview'];
/*
 * A STUDENT build is Colaberry TRAINING, not Colaberry Enterprise. Ali, 2026-11-29.
 *
 * This scaffold runs inside a student's own repository for their capstone, so the demo it
 * writes wears the training brand. The platform's own build runner overrides it: a client on a
 * first sales call is an enterprise reader, and the platform brief tells the agent which accent
 * to set. Two audiences, two defaults, one engine.
 *
 * The value is the training cherry's DEEP step rather than #FB2832, and not by preference:
 * #FB2832 is 3.85:1 on white and fails AA for normal text, which is the whole reason the design
 * system ships \`--cherry-deep\` at all. \`--accent\` here colours links and small text as well as
 * buttons, so it has to be the one that reads. #C20E1E is 6.22:1.
 *
 * It used to pick one of six colours off the plan's hash, so a project's palette was decided by
 * a checksum: two builds of the same system came out purple and olive for no reason anyone
 * could name. A student with a real brand to match still sets \`app.accent\` themselves.
 */
const TRAINING_ACCENT = '#C20E1E';
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const LONG_MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

// The demo's "today" is the day the plan was synced: a fact, not a clock read.
const base = new Date(manifest.generated_at || '2026-01-05T12:00:00Z');
const dayStr = (offset) => { const d = new Date(base.getTime() + offset * 86400000); return \`\${MONTHS[d.getUTCMonth()]} \${d.getUTCDate()}\`; };
const timeStr = (mins) => { const h = Math.floor(mins / 60), m = mins % 60; return \`\${((h + 11) % 12) + 1}:\${String(m).padStart(2, '0')} \${h < 12 ? 'AM' : 'PM'}\`; };

const human = (s) => { const t = String(s).replace(/_id$/, '').replace(/_/g, ' ').trim(); return t.charAt(0).toUpperCase() + t.slice(1); };
const plural = (s) => (/[^aeiou]y$/.test(s) ? s.slice(0, -1) + 'ies' : /(s|x|ch|sh)$/.test(s) ? s + 'es' : s + 's');
const tableNames = tables.map((t) => t.name);

// ---- tables -> entities ------------------------------------------------------
/*
 * The tone vocabulary.
 *
 * Status is the one thing a reader scans a table for, and a value with no tone is grey. These
 * lists are deliberately wide: the first version knew eleven good words and eight bad ones, so a
 * project whose states were \`succeeded\` / \`failed\` got a status column with no colour in it at
 * all, and the engine's pills, tiles and funnels had nothing to emphasise.
 *
 * A value in neither list keeps NO tone, which is the right answer for a neutral middle state
 * ("offered", "in review"): the contract has no neutral token, so neutral is the absence of one.
 */
const OK = /^(filled|approved|yes|connected|closed|done|complete|completed|active|resolved|paid|sent|succeeded|success|verified|accepted|delivered|passed|ready|signed|won|fixed|published|live)$/i;
const ATT = /^(open|pending|waiting|escalated|error|overdue|new|draft|failed|failure|rejected|declined|denied|blocked|expired|canceled|cancelled|stalled|late|unassigned|held|queued|at_risk|breached|lost|missing)$/i;

/**
 * The values an enum declares, from its note.
 *
 * \`|\` is the documented separator, and a comma-separated list of single words is the form data
 * models are actually written in ("open, offered, filled"). Splitting on a comma only when EVERY
 * part is one word is what keeps prose out of it: "the office this belongs to, nullable" is a
 * sentence with a comma, not two states.
 */
function enumValues(note) {
  const bars = note.split('|').map((v) => v.trim()).filter(Boolean);
  if (bars.length > 1) return bars;
  const commas = note.split(',').map((v) => v.trim()).filter(Boolean);
  if (commas.length > 1 && commas.every((v) => /^[a-z0-9_]+$/i.test(v))) return commas;
  return bars;
}

/*
 * A number is only drawn as a meter when something STATES what it is measured against.
 *
 * "85 min" and "29 min" look alike until the target is beside them, and that was the first real
 * demo's home screen: four tiles of bare numbers. The ceiling is read out of the field's own
 * note, so it comes from the data model the student wrote and reviewed. There is no fallback
 * that guesses one: inventing a target to get a nicer picture is inventing data.
 */
const CEILING = /\\b(?:max|maximum|target|limit|cap|budget|no more than|at most|under|<=?)\\s*([0-9]+(?:\\.[0-9]+)?)\\s*([a-z%]{1,9})?/i;
const UNITS = /^(%|pct|percent|min|mins|minute|minutes|hr|hrs|hour|hours|day|days|week|weeks|month|months|sec|secs|second|seconds|mi|km|kg|lb|lbs)$/i;

function fieldOf(table, f) {
  const note = f.note || '';
  const baseDef = { key: f.name, label: human(f.name) };
  if (/RESTRICTED/i.test(note)) return { ...baseDef, type: 'private', shown_as: 'Private. Never shared.' };
  if (f.type === 'ref') {
    const named = tableNames.find((n) => note.split(/[\\s,]/)[0] === n) || tableNames.filter((n) => f.name.includes(n)).sort((a, b) => b.length - a.length)[0];
    if (!named) return { ...baseDef, type: 'text' };
    return { ...baseDef, type: 'ref', ref: named, nullable: /null/i.test(note) };
  }
  if (f.type === 'enum') {
    const values = enumValues(note);
    const tones = Object.fromEntries(values.map((v) => [v, OK.test(v) ? 'ok' : ATT.test(v) ? 'attention' : '']).filter(([, t]) => t));
    return { ...baseDef, type: 'enum', values, tones };
  }
  if (f.type === 'boolean') return { ...baseDef, type: 'bool' };
  /*
   * A PLACE and an AMOUNT, the two things the field kinds could not say.
   *
   * \`geo\` is why dispatch could never have a map: no kind could state a location, so drawing one
   * would have meant inventing geography. This states it. The MAP itself is still not built, and
   * the shape note says so rather than implying otherwise.
   *
   * \`money\` is an amount with a currency, read from the note when it names one, because 1200 and
   * 1200 are different facts in two currencies. Three capitals only, so a rambling note cannot
   * smuggle prose into a label, and a ceiling if the note states one, which is what lets a budget
   * be drawn against its limit instead of printed as a number.
   */
  if (f.type === 'geo') return { ...baseDef, type: 'geo' };
  if (f.type === 'money') {
    const cur = /\\b([A-Z]{3})\\b/.exec(note);
    const cap = CEILING.exec(note);
    return {
      ...baseDef,
      type: 'money',
      ...(cur ? { currency: cur[1] } : {}),
      ...(cap ? { max: Number(cap[1]) } : {}),
    };
  }
  if (f.type === 'timestamp') return { ...baseDef, type: 'datetime' };
  if (f.type === 'number') {
    const m = CEILING.exec(note);
    if (!m) return { ...baseDef, type: 'number' };
    const unit = m[2] && UNITS.test(m[2]) ? m[2] : undefined;
    return { ...baseDef, type: 'meter', max: Number(m[1]), ...(unit ? { unit } : {}) };
  }
  if (['date', 'time', 'text'].includes(f.type)) return { ...baseDef, type: f.type };
  return null; // json and anything unknown is not shown
}

const entities = {};
for (const t of tables) {
  const fields = (t.fields || []).filter((f) => f.type !== 'id').map((f) => fieldOf(t, f)).filter(Boolean);
  const isPeople = fields.some((f) => f.key === 'name') && fields.some((f) => /email|mobile|phone/.test(f.key));
  const isLog = /audit|event|log|activity|history/.test(t.name) && fields.some((f) => f.type === 'datetime');
  const refs = fields.filter((f) => f.type === 'ref');
  // A record with no name is titled by what it belongs to and when: "Office B · Nov 20".
  // Prefer a ref to a named place or thing, then a named person, then anything.
  const named = (f) => (tables.find((x) => x.name === f.ref).fields || []).some((x) => x.name === 'name');
  const person = (f) => (tables.find((x) => x.name === f.ref).fields || []).some((x) => /email|mobile|phone/.test(x.name));
  const bestRef = [...refs].sort((a, b) => (named(a) ? (person(a) ? 1 : 0) : 2) - (named(b) ? (person(b) ? 1 : 0) : 2))[0];
  let title = fields.some((f) => f.key === 'name') ? 'name' : null;
  if (!title) {
    /*
     * A record titled \`id\` is a lane on the timeline labelled "g101".
     *
     * The first version looked for a ref and then a \`date\` or \`datetime\`, so a table whose only
     * times were \`time\` fields, and which pointed at nothing, fell through to the id. That is
     * exactly the shape of a shift: an office and two clock times. A text field is accepted as
     * the subject when there is no ref, and \`time\` counts as a moment, so the lane reads
     * "North side · 8:00 AM" instead of a code.
     */
    const subject = bestRef || fields.find((f) => f.type === 'text');
    const moment = fields.find((f) => ['date', 'datetime', 'time'].includes(f.type));
    const parts = [subject, moment].filter(Boolean).map((f) => \`{\${f.key}}\`);
    title = parts.length ? parts.join(' · ') : 'id';
  }
  const inTitle = (title.match(/\\{(\\w+)\\}/g) || [title]).map((k) => k.replace(/[{}]/g, ''));
  const status = fields.find((f) => f.type === 'enum' && /status|decision|response|state/.test(f.key)) || fields.find((f) => f.type === 'enum');
  entities[t.name] = {
    label: human(t.name), plural: plural(human(t.name)), table: t.name, purpose: t.purpose, derived_from: t.derived_from || [],
    title, status: status ? status.key : undefined, isPeople, isLog,
    columns: fields.filter((f) => f.type !== 'private' && !inTitle.includes(f.key)).slice(0, 5).map((f) => f.key),
    fields, rows: [],
  };
}

/*
 * A WAITING PERIOD, declared only where the table's own field names state one.
 *
 * The timeline can draw the stretch inside a piece of work when something was awaited: solid
 * while it ran, dashed once it is past. It needs two of the row's own time fields, so the
 * scaffold declares one only when a table carries a deadline-shaped field AND something to
 * measure it from. Both names come from the student's data model, which is the same standard
 * the meter ceilings are held to: nothing invented to earn a picture.
 */
const DUE_FIELD = /(^|_)(due|deadline|expires|expiry|closes|cutoff|cut_off)(_at|_by)?$/i;
const FROM_FIELD = /(^|_)(sent|started|opened|created|received|requested)(_at)?$/i;
function windowFor(e) {
  const timed = e.fields.filter((f) => ['time', 'datetime'].includes(f.type));
  const to = timed.find((f) => DUE_FIELD.test(f.key));
  if (!to) return undefined;
  const from = timed.find((f) => f !== to && FROM_FIELD.test(f.key)) || timed.find((f) => f !== to);
  if (!from) return undefined;
  return { from: from.key, to: to.key, label: human(to.key).toLowerCase() };
}

// ---- sample rows: ids first, so every ref can point at a real row -------------
const agents = plan.agents || [];
const personaName = (() => {
  for (const r of plan.requirements || []) {
    const m = /\\b(?:page|notify|alert|ask)\\s+([A-Z][a-z]+)\\b/.exec(r.statement) || /\\b([A-Z][a-z]+)\\s+approv/.exec(r.statement);
    if (m && !['The', 'System'].includes(m[1])) return m[1];
  }
  return 'You';
})();
const roles = derived.roles || [];
// "As Dana, …" and "As a hygienist, …" both narrate a story; the article is optional.
const reEsc = (s) => String(s).replace(/[.*+?^\${}()|[\\]\\\\]/g, '\\\\$&');
const narratedBy = (role) => new RegExp(\`^\\\\s*As\\\\s+(?:an?\\\\s+)?\${reEsc(role)}\\\\s*,\`, 'i');
// The demo is the screen of whoever narrates the most stories. ShiftFill v12 took the LAST
// role instead, and showed Dana as "Hygienist" though 16 of 17 stories were hers.
const ownRole = [...roles]
  .map((role, i) => ({ role, i, n: (plan.stories || []).filter((s) => narratedBy(role).test(s.narrative || '')).length }))
  .sort((a, b) => b.n - a.n || a.i - b.i)[0]?.role;
// A role that is the person's own name ("Dana") is not a job title to print under it.
const personaRole = !ownRole || ownRole.toLowerCase() === personaName.toLowerCase() ? 'Operator' : human(ownRole);

// Lower-case letters and digits, as DEMO_SPEC_CONTRACT.md requires ("g101", not "G-101").
const prefix = (name) => name.split('_').map((w) => w[0]).join('').toLowerCase();
const countFor = (e) => (e.isLog ? 10 : e.isPeople ? 8 : e.fields.some((f) => f.type === 'ref') ? 6 : 3);
for (const [key, e] of Object.entries(entities)) e.rows = Array.from({ length: countFor(e) }, (_, i) => ({ id: \`\${prefix(key)}\${101 + i}\` }));

const usedNames = new Set();
function value(key, e, f, i) {
  if (f.type === 'private') return undefined;
  if (f.type === 'ref') return f.nullable && rnd() < 0.4 ? null : one(entities[f.ref].rows).id;
  if (f.type === 'enum') return f.values[i < f.values.length ? i : int(0, f.values.length - 1)];
  if (f.type === 'bool') return rnd() < 0.85;
  if (f.type === 'date') return dayStr(int(-2, 2));
  if (f.type === 'time') return timeStr(one([420, 480, 540, 720, 780, 900]));
  if (f.type === 'datetime') return e.isLog ? \`\${dayStr(0)}, \${timeStr(420 - i * 6)}\` : \`\${dayStr(int(-1, 0))}, \${timeStr(int(36, 90) * 10)}\`;
  if (f.type === 'meter') {
    /*
     * Spread around the stated ceiling, from about a third of it to just over.
     *
     * A meter whose rows all sit at a tenth of their limit is a row of empty bars: true, and it
     * teaches a reviewer nothing. The sample is a simulation of a system doing its job, and part
     * of that job is catching the one item that went past its limit, so the spread puts at least
     * one row over. The limit itself is the plan's; only the sample readings are fiction.
     */
    const lo = Math.max(1, Math.round(f.max * 0.35));
    const hi = Math.max(lo + 1, Math.round(f.max * 1.15));
    return i === 0 ? hi : int(lo, hi);
  }
  if (f.type === 'number') {
    if (/weekly|projected/.test(f.key)) return int(6, 11) * 4;
    if (/hour/.test(f.key)) return one([4, 6, 8]);
    if (/minute/.test(f.key)) return int(5, 30);
    if (/rank|wave|number/.test(f.key)) return (i % 3) + 1;
    if (/adjust/.test(f.key)) return int(-2, 2);
    return int(1, 20);
  }
  // text
  if (f.key === 'name' && e.isPeople) { let n; do { n = \`\${one(FIRST)} \${one(LAST)}\`; } while (usedNames.has(n)); usedNames.add(n); return n; }
  if (f.key === 'name') return \`\${e.label} \${String.fromCharCode(65 + i)}\`;
  if (/email/.test(f.key)) return null; // filled from the name below
  if (/mobile|phone/.test(f.key)) return \`555-01\${String(10 + i).padStart(2, '0')}\`;
  if (/location|address|office|site|branch|region|area|zone|room/.test(f.key)) return AREAS[i % AREAS.length];
  if (/_ref$/.test(f.key)) return \`ref-\${(seed + i * 7919).toString(16).slice(-5)}\`;
  if (/actor/.test(f.key) && agents.length) return agents[i % agents.length].name;
  if (/action|text|what|message|statement/.test(f.key) && agents.length) return \`Produced: \${(agents[i % agents.length].outputs || [])[0] || 'a result'}\`; // v13: an agent with outputs: [] printed "Produced: undefined"
  if (/(_to|_by)$/.test(f.key)) return personaName;
  if (/channel/.test(f.key)) return one((derived.systems || ['Email']));
  /*
   * Distinct per row, and that matters more than it looks.
   *
   * This used to return \`Sample \${label}\` for every row, so an entity titled by one of these
   * fields had six records all called "Sample office" and a timeline whose every lane carried
   * the same label. A letter is enough to tell them apart and is still plainly sample data.
   */
  return \`\${f.label} \${String.fromCharCode(65 + (i % 26))}\`;
}
/*
 * A row must never claim something happened that its own state says has not.
 *
 * ShiftFill v13 (2026-11-24): three agency messages read \`review: pending\` with a \`sent_at\`,
 * which is a sample row breaking the plan's own guardrail ("Dana approves any message to a temp
 * agency before it is sent"), and the demo story's Trust line forbids exactly that. The check
 * above only read ONE status field per entity, and never blanked a sent time.
 *
 * Every enum on the row is read, and its state decides what cannot have happened yet:
 *   - a GATE state (held, pending review, awaiting approval, draft, queued) on any field that is
 *     not about a reply: nothing past the gate happened, so no sent / delivered / approved /
 *     decided / accepted / filled / replied value;
 *   - a waiting state on a REPLY field (reply, response, answer): the message went out, but no
 *     reply came, so only the reply's own values are blanked. A sent offer keeps its sent time.
 */
const GATE_STATE = /^(held|on[ _]hold|pending|awaiting(?:[ _]\\w+)?|draft|queued|in[ _]review|not[ _]sent|unsent)$/i;
// "held" on a reply field is still a gate (v13: an offer held for overtime approval read
// \`response: held\` with a sent time); "pending" there only means no reply yet.
const HELD = /^(held|on[ _]hold|draft|queued|not[ _]sent|unsent)$/i;
const WAITING_REPLY = /^(pending|waiting|awaiting(?:[ _]\\w+)?|none|no[ _]reply)$/i;
// A person refused it, so it never went out (v13: a \`rejected\` agency message with a sent time).
// Not on reply fields: a hygienist answering "no" does not unsend the offer.
const REFUSED = /^(rejected|declined|denied|cancell?ed|not[ _]approved)$/i;
const REPLY_FIELD = /reply|response|answer/;
const PAST_GATE = /(^|_)(sent|delivered|released|approved|decided|accepted|filled|replied|responded|answered|closed|resolved|completed)(_|$)/;
const REPLIED = /(^|_)(replied|responded|answered|accepted)(_|$)/;
const SENT = /(^|_)(sent|delivered|released)(_|$)/;
function blankFor(key, state) {
  if (REPLY_FIELD.test(key)) return HELD.test(state) ? PAST_GATE : WAITING_REPLY.test(state) ? REPLIED : null;
  return GATE_STATE.test(state) ? PAST_GATE : REFUSED.test(state) ? SENT : null;
}
// "Nov 22, 1:20 PM" as minutes, for ordering only. Null for anything else.
const MON = 'JanFebMarAprMayJunJulAugSepOctNovDec';
function stamp(v) {
  const m = /^([A-Z][a-z]{2}) (\\d{1,2}), (\\d{1,2}):(\\d{2}) (AM|PM)$/.exec(String(v ?? ''));
  if (!m || MON.indexOf(m[1]) < 0) return null;
  return (((MON.indexOf(m[1]) / 3) * 31 + Number(m[2])) * 24 + (Number(m[3]) % 12) + (m[5] === 'PM' ? 12 : 0)) * 60 + Number(m[4]);
}
/** "9:00 AM" as minutes past midnight, for ordering only. Null for anything else. */
function clock(v) {
  const m = /^(\\d{1,2}):(\\d{2}) (AM|PM)$/.exec(String(v ?? ''));
  if (!m) return null;
  return ((Number(m[1]) % 12) + (m[3] === 'PM' ? 12 : 0)) * 60 + Number(m[2]);
}
/** Either kind of time the sample writes, as a comparable number. */
const when = (v) => (stamp(v) !== null ? stamp(v) : clock(v));

/**
 * Two times of the SAME type, in declaration order, are a span.
 *
 * The first scaffolded demo to be looked at closely had a shift running from 9:00 AM to 8:00 AM,
 * because each time field drew its own value independently. The engine then drew exactly that:
 * a bar whose end is to the left of its start. Swapping them is the smallest fix that keeps the
 * lane honest, and it leaves a pair that is already in order alone.
 */
function orderTimeSpans(e, row) {
  for (const type of ['datetime', 'date', 'time']) {
    const pair = e.fields.filter((f) => f.type === type).slice(0, 2);
    if (pair.length < 2) continue;
    const a = when(row[pair[0].key]);
    const b = when(row[pair[1].key]);
    if (a !== null && b !== null && b < a) {
      [row[pair[0].key], row[pair[1].key]] = [row[pair[1].key], row[pair[0].key]];
    }
  }
}

function keepRowCoherent(e, row) {
  // A reply never comes before what it answers (v13: an offer answered a day before it was sent).
  const sentKey = e.fields.find((g) => SENT.test(g.key) && stamp(row[g.key]) !== null)?.key;
  const replyKey = e.fields.find((g) => REPLIED.test(g.key) && stamp(row[g.key]) !== null)?.key;
  if (sentKey && replyKey && stamp(row[replyKey]) < stamp(row[sentKey])) [row[sentKey], row[replyKey]] = [row[replyKey], row[sentKey]];
  for (const f of e.fields) {
    if (f.type !== 'enum' || row[f.key] == null) continue;
    const blank = blankFor(f.key, String(row[f.key]));
    if (!blank) continue;
    for (const g of e.fields) if (g !== f && g.type !== 'enum' && blank.test(g.key)) row[g.key] = null;
  }
}

for (const [key, e] of Object.entries(entities)) {
  e.rows.forEach((row, i) => {
    for (const f of e.fields) { const v = value(key, e, f, i); if (v !== undefined) row[f.key] = v; }
    for (const f of e.fields) if (/email/.test(f.key) && row.name) row[f.key] = \`\${row.name.toLowerCase().replace(/[^a-z]+/g, '.')}@example.com\`;
    // Something still open or pending has not been filled, decided or answered yet.
    if (e.status && ATT.test(String(row[e.status]))) {
      for (const f of e.fields) if (/filled|decided|responded|closed|resolved|completed/.test(f.key)) row[f.key] = null;
    }
    orderTimeSpans(e, row);
    keepRowCoherent(e, row);
  });
}

// ---- which entity is which kind of screen ------------------------------------
const logKey = Object.keys(entities).find((k) => entities[k].isLog) || null;
const gated = agents.filter((a) => a.autonomy_level !== 'acts_autonomously');
// The approval queue is the table that records the decision a gated agent waits for:
// it carries pending/approved, and it was derived from the requirement that agent stops at.
const gateIds = gated.flatMap((a) => (a.approval_gates || []).map((t) => t.split(/\\s/)[0]));
const queueScore = (k) => entities[k].derived_from.filter((r) => gateIds.includes(r)).length * 2 + (/approv|decision|review|sign/.test(k) ? 3 : 0);
const queueKey = gated.length ? Object.keys(entities)
  .filter((k) => entities[k].fields.some((f) => f.type === 'enum' && f.values.includes('pending') && f.values.some((v) => /approved|declined|rejected/.test(v))))
  .sort((a, b) => queueScore(b) - queueScore(a))[0] || null : null;

if (logKey) {
  const L = entities[logKey];
  L.fields.push({ key: 'actor_kind', label: 'Done by', type: 'who' });
  L.rows.forEach((r) => { r.actor_kind = 'agent'; });
}

// Stories that give a person something to open decide what is in "Work".
const workStories = (plan.stories || []).filter((s) => s.workspace && s.workspace.kind === 'workspace');
const score = (key) => workStories.reduce((n, s) => n + (s.fulfills || []).filter((r) => entities[key].derived_from.includes(r)).length, 0);
const storiesFor = (key) => workStories.filter((s) => (s.fulfills || []).some((r) => entities[key].derived_from.includes(r)));
const listable = Object.keys(entities).filter((k) => k !== logKey && k !== queueKey);
const work = listable.filter((k) => entities[k].status && score(k) > 0).sort((a, b) => score(b) - score(a)).slice(0, 4);
const records = listable.filter((k) => !work.includes(k));

/*
 * WHICH ROWS THE WORK IS ABOUT.
 *
 * TWO READERS, ONE ANSWER. The timeline groups its lanes by this AND the lead screen is built
 * from it, so a demo whose calendar is about gaps cannot carry a timeline about offices.
 *
 * \`work_id\` has to name a row, not a story: the timeline groups events by it and looks the id up
 * among the rows to label the lane. \`work[0]\` is the table the plan's workspace stories point at
 * most often, and it is the best answer when the data model records which requirements each table
 * came from.
 *
 * It often does not. A data model written without \`derived_from\` scores every table at zero, so
 * \`work\` came out empty and every event fell back to a story id, which is the defect this was
 * meant to fix. The fallback is the structural one: the table the MOST other tables point at
 * through a ref. That is the same rule the engine's own \`primaryWorkEntity\` reaches from the
 * other side, so the generator and the renderer agree on what the work is rather than each
 * guessing. Ties break on the key, so the answer is stable.
 */
const inboundRefs = (key) => Object.values(entities)
  .filter((e) => e.table !== key)
  .reduce((n, e) => n + e.fields.filter((f) => f.type === 'ref' && f.ref === key).length, 0);
const byInbound = listable
  .filter((k) => inboundRefs(k) > 0)
  .sort((a, b) => inboundRefs(b) - inboundRefs(a) || a.localeCompare(b));
const workEntityKey = work[0] || byInbound[0] || null;
const workIds = workEntityKey ? entities[workEntityKey].rows.map((r) => r.id) : [];

const screens = {};
const ICON = (e) => (e.isPeople ? 'people' : e.fields.some((f) => f.type === 'date') ? 'calendar' : 'grid');
const listScreen = (key) => {
  const e = entities[key], st = storiesFor(key);
  const filter = e.status || (e.fields.find((f) => f.type === 'ref') || {}).key;
  screens[plural(key).replace(/_/g, '-')] = {
    type: 'list', title: e.plural, subtitle: e.purpose, entity: key, filter,
    from: st.map((s) => s.id), release: st.length ? st.map((s) => s.release).sort()[0] : undefined,
  };
  return { screen: plural(key).replace(/_/g, '-'), label: e.plural, icon: ICON(e) };
};
const workItems = work.map(listScreen);
// Every table gets a screen, so every record can be opened. Only the ones a person would
// go looking for get a place in the navigation; the rest are reached from the records they belong to.
const recordItems = records.map((k) => [k, listScreen(k)]).filter(([k]) => entities[k].isPeople || entities[k].title === 'name' || entities[k].status).map(([, item]) => item);

/*
 * The same list screens, keyed by entity, for \`shapeToScreens\`.
 *
 * It is handed the ones already built rather than building its own, because these carry \`from\`
 * and \`release\`, which is how \`coverage\` traces each story to the screen that shows it. A second
 * set of lists beside them would mean two screens per table and a story trail that points at
 * the wrong one.
 */

if (queueKey) {
  const e = entities[queueKey], f = e.fields.find((x) => x.type === 'enum' && x.values.includes('pending'));
  const yes = f.values.find((v) => /approved/.test(v)), no = f.values.find((v) => /declined|rejected/.test(v));
  const who = (e.fields.find((x) => x.type === 'ref' && entities[x.ref].isPeople) || e.fields.find((x) => x.type === 'ref') || { key: 'id' }).key;
  const gate = (derived.guardrails || []).find((g) => gated.some((a) => (a.approval_gates || []).some((t) => t.startsWith(g.id))));
  screens.approvals = {
    type: 'queue', title: 'Approvals', subtitle: \`Work an agent has prepared and may not release without \${personaName}.\`,
    entity: queueKey, pending: { [f.key]: 'pending' }, card_title: \`\${e.label}: {\${who}}\`,
    facts: e.columns.filter((c) => c !== f.key),
    actions: [
      { label: 'Approve', tone: 'primary', set: { [f.key]: yes }, log: \`{persona} approved: {\${who}}\`, toast: 'Approved. The agent carries on from here.' },
      ...(no ? [{ label: 'Decline', set: { [f.key]: no }, log: \`{persona} declined: {\${who}}\`, toast: 'Declined. The agent skips this one.' }] : []),
    ],
    rule: gate ? gate.statement : undefined,
    from: gated.flatMap((a) => a.owns || []),
  };
}
if (logKey) {
  const L = entities[logKey], t = (k) => (L.fields.find((f) => k.test(f.key)) || {}).key;
  screens.activity = { type: 'feed', title: 'Activity log', subtitle: 'Every step each agent and person took, newest first.', entity: logKey, time: (L.fields.find((f) => f.type === 'datetime') || {}).key, actor: t(/actor/) || 'id', kind: 'actor_kind', text: t(/action|text|what|message/) || 'id' };
}
screens['who-does-what'] = { type: 'roster', title: 'Who does what', subtitle: 'The split the plan made between agents and people.' };
screens.rules = { type: 'rules', title: 'Rules and connections', subtitle: 'What the finished system must never do, and what it plugs into.' };

// A tile counts the state that needs watching (open, pending, ...). A table with no such state gets no tile.
const firstOf = (key) => { const e = entities[key], f = e.fields.find((x) => x.key === e.status); const v = f.values.find((x) => ATT.test(x)); return v ? { field: f.key, value: v } : null; };
screens.today = {
  type: 'home', title: personaName === 'You' ? project.name || 'Home' : \`Good morning, \${personaName}\`, subtitle: project.descriptor || plan.descriptor || '',
  blocks: [
    { type: 'counts', items: [
      ...(queueKey ? [{ label: 'Waiting on you', entity: queueKey, where: screens.approvals.pending, to: 'approvals', tone: 'attention' }] : []),
      ...work.filter((k) => firstOf(k)).map((k) => { const s = firstOf(k); return { label: \`\${human(s.value)} \${entities[k].plural.toLowerCase()}\`, entity: k, where: { [s.field]: s.value }, to: plural(k).replace(/_/g, '-') }; }),
    ] },
    ...(queueKey ? [{ type: 'queue', queue: 'approvals', limit: 1 }] : []),
    ...(work[0] ? [{ type: 'list', title: entities[work[0]].plural, entity: work[0], limit: 5, more: plural(work[0]).replace(/_/g, '-') }] : []),
    ...(logKey ? [{ type: 'feed', title: 'What the agents did', feed: 'activity', limit: 6 }] : []),
  ],
};

/*
 * ---- THE SHAPE OF THE APP COMES FROM HOW THE BUSINESS RUNS --------------------
 *
 * THE DEFECT THIS CLOSES. Everything below used to be the only answer: Today first, a table per
 * work table, then Records, then System. A dispatch operation, a dental practice and a loan book
 * all came out as the same app with different nouns, and the shape was never a decision anyone
 * made, it was the order this file happened to be written in.
 *
 * So the plan states how the business runs, as \`operating_model\`: a KIND from a closed list, a
 * sentence of WHY, and EVIDENCE that points at the fields it is claimed from. When it is there,
 * \`shapeToScreens\` decides what leads and what the groups are called. When it is not, the old
 * skeleton still runs, and the tool SAYS SO on stdout, because a silent fallback to tables is
 * exactly the thing being fixed.
 *
 * WHAT IS CHECKED HERE, AND WHAT IS NOT. This resolves the claim against the data model it was
 * made about: a known kind, a stated reason, and evidence naming fields that exist. It does NOT
 * re-implement which field kinds each model requires. That lives once, in
 * \`demoShape/operatingModel.ts\`, and runs when the demo is published. Two copies of a rule is
 * the drift this kit is vendored in one place to avoid; a local resolution check is worth having
 * anyway, because a problem found where the file is written beats one found on publish.
 */
/*
 * EVERY entity, not just the listable ones. The activity log and the approval queue have screens
 * of their own, a feed and a queue, and they are named here so the shape map does not build a
 * SECOND screen for a table that already has one.
 *
 * Caught by a test: the log got an \`offer-event-list\` beside its own activity feed, which is two
 * screens for one table and one of them linked from nowhere.
 */
const shapeScreenFor = (k) => (k === logKey ? 'activity' : k === queueKey ? 'approvals' : plural(k).replace(/_/g, '-'));
const listsForShape = Object.fromEntries(Object.keys(entities)
  .filter((k) => screens[shapeScreenFor(k)])
  .map((k) => [k, {
    screen: shapeScreenFor(k),
    label: entities[k].plural,
    icon: ICON(entities[k]),
    // The log and the queue are passed in by their own role, so they are not listed again here.
    nav: listable.includes(k) && (work.includes(k) || entities[k].isPeople || entities[k].title === 'name' || !!entities[k].status),
    work: work.includes(k),
  }]));

/*
 * WHERE THE CLAIM COMES FROM, in order.
 *
 * 1. The plan, when the platform has already named the shape.
 * 2. \`command-center/operating-model.json\`, written by the agent that builds this demo.
 *
 * The second exists because \`.colaberry/plan.json\` is the PLATFORM's file: the moment a repo's
 * copy stops matching what the platform last wrote, the plan sync treats it as edited and leaves
 * it alone forever. An agent that stated the shape by editing the plan would buy one shaped demo
 * at the cost of every future plan update. So the claim gets its own file, beside the data model
 * it is made of, in the Command Center's own territory.
 */
const stated = tryRead('command-center/operating-model.json');
const claim = plan.operating_model || derived.operating_model || stated || null;

function shapeProblem(c) {
  if (!c || typeof c !== 'object') return 'operating_model is not an object';
  if (!SHAPE_KINDS.includes(c.kind)) return \`"\${c.kind}" is not one of \${SHAPE_KINDS.join(', ')}\`;
  if (typeof c.why !== 'string' || !c.why.trim()) return 'it does not say why the business runs this way';
  if (!Array.isArray(c.evidence) || !c.evidence.length) return 'it cites no evidence in the data model';
  for (const ev of c.evidence) {
    const e = ev && entities[ev.entity];
    if (!e) return \`its evidence names "\${ev && ev.entity}", which is not a table in this data model\`;
    if (ev.field && !e.fields.some((f) => f.key === ev.field)) return \`its evidence names \${ev.entity}.\${ev.field}, which that table does not have\`;
  }
  return null;
}

const skeletonNav = [
  { group: 'Work', items: [{ screen: 'today', label: 'Today', icon: 'home' }, ...workItems, ...(queueKey ? [{ screen: 'approvals', label: 'Approvals', icon: 'check', badge: { entity: queueKey, where: screens.approvals.pending, tone: 'attention' } }] : [])] },
  ...(recordItems.length || logKey ? [{ group: 'Records', items: [...recordItems, ...(logKey ? [{ screen: 'activity', label: 'Activity log', icon: 'list' }] : [])] }] : []),
  { group: 'System', items: [{ screen: 'who-does-what', label: 'Who does what', icon: 'flow' }, { screen: 'rules', label: 'Rules', icon: 'shield' }] },
];

const shapeFault = claim ? shapeProblem(claim) : 'the plan does not state one';
let nav = skeletonNav;
let shaped = null;
if (claim && !shapeFault && workEntityKey) {
  shaped = shapeToScreens({
    kind: claim.kind,
    primary: workEntityKey,
    entities,
    lists: listsForShape,
    queueScreen: queueKey ? 'approvals' : undefined,
    feedScreen: logKey ? 'activity' : undefined,
    homeScreen: 'today',
    homeLabel: 'Today',
  });
  Object.assign(screens, shaped.screens);
  nav = shaped.nav;
  /*
   * The badge is re-attached rather than passed in: it counts rows against the queue's own
   * pending filter, which is this file's knowledge, not the shape's. Without this the approvals
   * item kept its place and lost its count, which is the kind of quiet downgrade a reviewer
   * notices before a test does.
   */
  if (queueKey) {
    for (const g of nav) {
      for (const item of g.items) {
        if (item.screen === 'approvals') item.badge = { entity: queueKey, where: screens.approvals.pending, tone: 'attention' };
      }
    }
  }
}

/* Said out loud either way, because which shape a demo got is the first thing to check. */
if (shaped) {
  console.log(\`shape: \${claim.kind} as stated by the plan, leading with "\${shaped.lead}"\`);
  for (const note of shaped.notes) console.log(\`shape note: \${note}\`);
} else {
  console.log(\`shape: NOT applied (\${!workEntityKey && claim && !shapeFault ? 'no work table could be identified' : shapeFault}). The demo leads with Today, which is a default and not a decision.\`);
}

// ---- the Human / Agent split, straight from the plan --------------------------
const people = roles.map((role) => {
  const re = narratedBy(role);
  const mine = role === ownRole;
  const decides = workStories.filter((s) => re.test(s.narrative || '')).map((s) => \`\${human(s.workspace.action || 'review')} in \${s.workspace.ref}\`);
  if (mine) agents.forEach((a) => (a.escalation_rules || []).forEach((r) => decides.push(r)));
  return { role: human(role), decides, screen: queueKey && mine ? 'approvals' : undefined };
}).filter((p) => p.decides.length);

// One row per story: where a reviewer can see it, or an honest "not shown".
const coverage = (plan.stories || []).map((s) => {
  const hit = Object.keys(screens).find((k) => (screens[k].from || []).includes(s.id));
  const headless = !s.workspace || s.workspace.kind !== 'workspace';
  return { story: s.id, title: s.title, screen: hit || (headless ? 'who-does-what' : null), label: hit ? screens[hit].title : headless ? 'Runs in the background: Who does what' : undefined, note: hit || headless ? undefined : 'No screen yet. Add one when you refine the demo.' };
});

// ---- the trust-and-work timeline (demo-spec v2) -------------------------------
/*
 * WHY THIS BLOCK EXISTS, and why it was missing.
 *
 * The spec contract moved to v2 when the trust standard landed: \`schema_version: 2\`, an
 * \`environment\`, and an \`events\` array where every action carries a structured actor, an
 * accountable human, a causal reason, evidence and policy references, an approval state, its
 * side effects, whether it is reversible, and where to recover. \`demoRender.ts\` validates
 * against that contract and REFUSES anything else.
 *
 * This tool kept emitting v1 with no events at all. The engine shipped beside it reads
 * \`SPEC.events\` and renders the timeline, so a hand-scaffolded spec rendered a demo with no
 * timeline, and the platform's public route rejected it outright. A student following this
 * kit's own instructions produced a file that could not be published.
 *
 * THE SHAPE MIRRORS \`connectedDemoSpec.ts\`, deliberately, because two derivations of the same
 * contract is the duplicate-truth failure the kit is vendored in one place to prevent. One
 * difference, and it is an improvement rather than a divergence: the generator picks actors and
 * owners from a fixed list because it has only a plan, while this tool is run inside the
 * student's repo and can name the agents and the persona THEIR plan declares.
 *
 * The timeline itself lives in \`scaffold-demo-events.mjs\`, which says why each field is shaped
 * the way it is and what the first shape of it cost a reviewer.
 */
const specStories = (plan.stories || []).filter((s) => s && s.id && s.title);

/*
 * The work entity and its row ids are derived ABOVE, beside the screens, because the shape of
 * the app and the lanes of the timeline have to be about the same thing. They used to be derived
 * right here, when the timeline was the only reader.
 */

const events = buildEvents({
  stories: specStories,
  agents,
  workIds,
  projectLabel: project.name || plan.project_name || 'The build',
  persona: { name: personaName, role: personaRole },
  base,
});

const privateTables = Object.values(entities).filter((e) => e.fields.some((f) => f.type === 'private'));
const spec = {
  schema_version: 2,
  environment: 'demo',
  events,
  // Every key here is a STRING or omitted, never null. The contract types them as optional
  // strings, and Zod treats null as a type error rather than as absence, so a repo without a
  // manifest used to emit \`plan_version: null\` and the whole spec was refused. \`seed\` was a
  // number for the same reason: nobody had ever validated this block, because the version
  // check failed first, so the first validation of it found both at once.
  source: Object.fromEntries(Object.entries({
    project: project.name || plan.project_name,
    plan_version: manifest.plan_version ?? project.plan_version,
    plan_sha256: sha,
    generated_at: manifest.generated_at,
    seed: String(seed),
    // WHICH ENGINE DREW THIS. Without it, "does this demo predate the shape work" is answered by
    // comparing upload times against merge times by hand, which is archaeology, not a query.
    kit_version: KIT_VERSION,
  }).filter(([, v]) => v !== undefined && v !== null && v !== '').map(([k, v]) => [k, String(v)])),
  app: {
    name: project.name || plan.project_name || 'Project', descriptor: project.descriptor || plan.descriptor || '', accent: TRAINING_ACCENT,
    persona: { name: personaName, role: personaRole }, clock: \`\${DAYS[base.getUTCDay()]}, \${LONG_MONTHS[base.getUTCMonth()]} \${base.getUTCDate()}\`,
    command_center_href: '../index.html',
    /*
     * The claim the screens were built from, carried into the spec so a reviewer can see WHY the
     * app is shaped the way it is, and so \`validateOperatingModel\` can check it on publish.
     * Omitted entirely when no shape was applied: an unshaped demo must not claim one.
     */
    ...(shaped ? { operating_model: { kind: claim.kind, why: String(claim.why).trim(), evidence: claim.evidence.map((ev) => (ev.field ? { entity: ev.entity, field: ev.field } : { entity: ev.entity })) } } : {}),
    ...(logKey ? { log: { entity: logKey, time: screens.activity.time, actor: screens.activity.actor, kind: 'actor_kind', text: screens.activity.text } } : {}),
  },
  nav, screens,
  entities: Object.fromEntries(Object.entries(entities).map(([k, e]) => {
    const { isPeople, isLog, purpose, derived_from, ...keep } = e;
    const win = windowFor(e);
    return [k, { ...keep, derived_from, ...(win ? { window: win } : {}) }];
  })),
  agents: agents.map((a) => ({ id: a.id, name: a.name, purpose: a.purpose, trigger: a.trigger, autonomy: a.autonomy_level, stops_when: (a.escalation_rules || []).join('; ') || undefined, screen: a.autonomy_level !== 'acts_autonomously' && queueKey ? 'approvals' : undefined })),
  people,
  guardrails: (derived.guardrails || []).map((g) => ({
    id: g.id, statement: g.statement,
    shown_as: queueKey && entities[queueKey].derived_from.includes(g.id) ? 'The work is held in Approvals until a person decides.'
      : privateTables.some((e) => e.derived_from.includes(g.id)) && /share|reason|private|disclos/i.test(g.statement) ? 'The field shows as private on every screen and holds no sample value.' : undefined,
  })),
  systems: derived.systems || [],
  coverage,
};

fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, \`\${JSON.stringify(spec, null, 2)}\\n\`);
console.log(\`wrote \${out}: \${Object.keys(screens).length} screens, \${Object.keys(entities).length} entities, \${Object.values(entities).reduce((n, e) => n + e.rows.length, 0)} sample rows, \${events.length} timeline events, seed \${seed}\`);
`;

/** Byte-for-byte `demoKitAssets/scaffold-demo-events.mjs`. */
export const DEMO_KIT_EVENTS_MJS = `/* GENERATED FILE - DO NOT EDIT BY HAND.
 *
 * Source of truth: backend/src/services/sbp/demoScaffold/events.ts
 * Regenerate:      node scripts/generateDemoKitAssets.js
 * Verified by:     demoKit.drift.test.ts (fails CI if this file is stale)
 *
 * It is TypeScript upstream because the platform runs the same derivation server-side,
 * and two copies of one derivation is a drift waiting to happen. What you are reading is
 * that source with its types removed.
 */
/**
 * demoScaffold/events - the trust-and-work timeline a scaffolded demo starts with. PURE.
 *
 * ## Why this is TypeScript now
 *
 * It was \`demoKitAssets/scaffold-demo-events.mjs\`: a file a student runs with \`node\`. The
 * platform needs the same derivation, because \`connectedDemoSpec.ts\` builds a demo from an
 * uploaded data model and had no way to reach it. Two copies of one derivation is the failure
 * this repo keeps naming and has already paid for once with the demo kit.
 *
 * So the source lives here, the server imports it directly, and \`scripts/lib/inlineScaffold.js\`
 * emits the student-facing \`.mjs\` from these same bytes. One truth, two consumers, with
 * \`scaffoldInline.test.ts\` asserting the two produce identical output for identical input.
 *
 * ## The shape, and what the first version of it cost
 *
 * The first version wrote one event per story, with \`work_id\` set to the STORY id and each
 * event parented to the one before it. Three things followed, all visible to a reviewer:
 *
 *   - **No lane could be labelled.** The timeline groups events by \`work_id\` and looks that id
 *     up among the rows. A story id matches no row, so every lane on the first real demo was
 *     headed by a code instead of by the work it was about.
 *   - **No path of steps.** A causal chain needs two linked actions INSIDE one \`work_id\`. With
 *     one event per work id there was never a chain, so the picture was always refused.
 *   - **Only agents ever acted.** The demo's whole claim is that a person is in the loop, and
 *     the timeline said otherwise, because the persona appeared nowhere in it.
 *
 * So work is the ROW, actions on one row are chained, and where the plan says an agent may not
 * act alone a person releases the work first, as an event of their own.
 *
 * PURE. No file reads, no clock, no randomness: the same plan gives the same timeline, which is
 * what lets a reviewer tell "the plan changed" from "the dice changed".
 */
/**
 * Autonomy as the plan states it, mapped to the tier the ACTION is taken at.
 *
 * The tier belongs to the action, never to the agent as a personality trait, which is why it is
 * read per event from the agent that acted rather than alternated by index. The old code set
 * \`i % 2 === 0 ? 'A1' : 'A3'\`, so the same agent was shown acting at two different tiers for no
 * reason anyone could trace back to the plan.
 */
const TIER_BY_AUTONOMY = {
    suggests: 'A1',
    acts_with_approval: 'A2',
    acts_autonomously: 'A3',
};
const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
/**
 * The actors the plan declares. A plan with no agents gets the system as the actor, which is
 * true rather than convenient: something performed the action.
 */
function actorsFrom(agents, projectLabel) {
    if (!agents.length) {
        return [{
                type: 'system', id: 'system', label: \`\${projectLabel} runtime\`, autonomy: 'acts_autonomously',
            }];
    }
    return agents.map((a) => ({
        type: 'agent', id: a.id, label: a.name || a.id, autonomy: a.autonomy_level,
    }));
}
export function buildEvents(input) {
    const { stories, agents, workIds, projectLabel, persona, base } = input;
    const actors = actorsFrom(agents || [], projectLabel || 'The build');
    const owner = persona.name === 'You' ? persona.role : persona.name;
    const human = { type: 'human', id: \`person.\${slug(owner) || 'owner'}\`, label: owner, verified: false };
    /*
     * WHO ACTED: the agent the plan says OWNS the story.
     *
     * \`plan.agents[].owns\` holds story ids, so the plan already answers this. The first version
     * took \`actors[i % actors.length]\`, which put the compliance agent on the story about sending
     * offers for no reason a reader could trace, and made the timeline disagree with the roster
     * screen beside it. Round-robin survives only as the fallback for a story no agent claims.
     */
    const ownerOf = (story, i) => actors.find((a) => (agents || []).some((p) => p.id === a.id && (p.owns || []).includes(story.id))) || actors[i % actors.length];
    const gated = stories.map((s, i) => ownerOf(s, i).autonomy !== 'acts_autonomously');
    /*
     * ONE action may be left waiting on a person: the last one a gated agent prepared.
     *
     * The brief asks every demo to show a decision waiting on a person, and a timeline where every
     * approval was already granted does not. But when the plan gates exactly ONE story, making it
     * the pending one costs the demo its only human ACTOR, and that is the worse trade: a decision
     * waiting on a person is already visible in the queue screen's own rows, while a timeline in
     * which no person ever acts contradicts the demo's whole claim. So a single gated story shows
     * the release and the action instead.
     */
    const gatedCount = gated.filter(Boolean).length;
    let awaiting = -1;
    if (gatedCount >= 2)
        for (let i = 0; i < stories.length; i += 1)
            if (gated[i])
                awaiting = i;
    const events = [];
    const offsets = [];
    const lastOnWork = {};
    let minutes = 0;
    // Offsets are collected as the timeline is built and turned into instants at the end, so the
    // LAST action lands on the demo's own moment. See the note by the rewrite below.
    const at = (offset) => { offsets.push(offset); return ''; };
    stories.forEach((s, i) => {
        const work = (workIds && workIds.length) ? String(workIds[i % workIds.length]) : s.id;
        const actor = ownerOf(s, i);
        const needsRelease = gated[i];
        const pending = i === awaiting;
        // The lifecycle is spread ON PURPOSE. A timeline where everything succeeded teaches a viewer
        // that the system always works, which is the one thing no system does.
        const failed = !pending && i > 0 && i % 3 === 0;
        const reverted = !pending && i > 0 && i % 5 === 0;
        const status = pending ? 'proposed'
            : reverted ? 'reverted' : failed ? 'failed' : i === 1 ? 'executing' : 'succeeded';
        const highRisk = failed || reverted;
        const policy = (s.fulfills || []).slice(0, 2);
        const parent = lastOnWork[work] || null;
        /*
         * A person releases the work BEFORE the agent acts on it, which is the order the plan
         * describes ("prepares, then waits for a person to release it") and the order a reviewer
         * needs to see: the human mark sits to the left of the agent's on the same lane.
         */
        if (needsRelease && !pending) {
            const releaseId = \`\${s.id}-A1\`;
            events.push({
                event_id: releaseId,
                occurred_at: at(minutes),
                work_id: work,
                trace_id: \`trace-\${slug(work)}\`,
                parent_event_id: parent,
                actor: human,
                human_owner_id: owner,
                action: \`Released: \${s.title}\`,
                status: 'succeeded',
                risk_level: highRisk ? 'high' : 'medium',
                autonomy_tier: 'A0',
                reason_summary: \`A person released this because \${actor.label} may not act alone.\`,
                evidence_refs: [\`\${s.id}/acceptance\`],
                policy_refs: policy,
                approval: { required: true, status: 'granted', assigned_to: owner },
                // A release changes nothing outside the system. The action it releases does, and saying
                // which is which is the claim.
                side_effects: [],
                reversible: true,
                recovery_ref: null,
                environment: 'demo',
            });
            lastOnWork[work] = releaseId;
            minutes += 7;
        }
        const eventId = \`\${s.id}-E1\`;
        events.push({
            event_id: eventId,
            occurred_at: at(minutes),
            work_id: work,
            trace_id: \`trace-\${slug(work)}\`,
            parent_event_id: lastOnWork[work] || null,
            // \`verified: false\` is not a placeholder. A demo can verify no identity, and the contract
            // requires it say so rather than implying a guarantee it does not have.
            actor: { type: actor.type, id: actor.id, label: actor.label, verified: false },
            human_owner_id: owner,
            action: s.title,
            status,
            risk_level: highRisk ? 'high' : i % 2 === 0 ? 'low' : 'medium',
            autonomy_tier: TIER_BY_AUTONOMY[actor.autonomy || ''] || 'A2',
            reason_summary: s.narrative || \`\${s.title} (no narrative on this story)\`,
            // The requirements a story fulfills ARE its policy references: the stated rules the action
            // is answerable to, and they come from the plan rather than from this tool.
            evidence_refs: [\`\${s.id}/acceptance\`],
            policy_refs: policy,
            approval: pending ? { required: true, status: 'pending', assigned_to: owner }
                : needsRelease ? { required: true, status: 'granted', assigned_to: owner }
                    : { required: false, status: 'not_required', assigned_to: null },
            side_effects: failed || pending ? [] : ['demo-fixtures'],
            reversible: !reverted,
            recovery_ref: reverted ? \`\${s.id}/recovery\` : null,
            environment: 'demo',
        });
        lastOnWork[work] = eventId;
        minutes += 23;
    });
    /*
     * The timeline ENDS at the demo's moment rather than starting there.
     *
     * Both are one line of arithmetic, and the difference is whether the picture hangs together.
     * The sample rows are a day's work: shifts at seven and eight and nine in the morning.
     * Starting the actions at the demo's clock put every mark hours after every bar, so the
     * timeline showed agents acting on shifts that had already passed, with the "now" line off to
     * the right of everything. Ending here means the last action just happened, which is what
     * "one moment with something in flight" means.
     */
    const span = offsets.length ? offsets[offsets.length - 1] : 0;
    events.forEach((e, i) => {
        e.occurred_at = new Date(base.getTime() + (offsets[i] - span) * 60 * 1000).toISOString();
    });
    return events;
}
`;

/** Byte-for-byte `demoKitAssets/scaffold-shape-to-screens.mjs`. */
export const DEMO_KIT_SHAPE_MJS = `/* GENERATED FILE - DO NOT EDIT BY HAND.
 *
 * Source of truth: backend/src/services/sbp/demoScaffold/shapeToScreens.ts
 * Regenerate:      node scripts/generateDemoKitAssets.js
 * Verified by:     demoKit.drift.test.ts (fails CI if this file is stale)
 *
 * It is TypeScript upstream because the platform runs the same derivation server-side,
 * and two copies of one derivation is a drift waiting to happen. What you are reading is
 * that source with its types removed.
 */
/**
 * THE SCREEN SET COMES FROM HOW THE BUSINESS RUNS.
 *
 * This is the half of the fix that changes what a generated demo looks like. \`operatingModel.ts\`
 * made the shape a declared, evidenced claim; this turns that claim into the screens.
 *
 * What it replaces: \`scaffold-demo-spec.mjs\` emitted \`today\`, a list per table, \`approvals\`,
 * \`activity\`, \`who-does-what\` and \`rules\` unconditionally, in navigation groups literally named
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
 * screen type behind them yet. Those fall back to a list AND record the reason in \`notes\`, so a
 * demo that could not be drawn properly can be told from one that was never meant to be. The
 * silent fallback to tables is the defect this whole change exists to end; a loud one is honest.
 *
 * **The trust screens are not the business's shape.** \`who-does-what\` and \`rules\` stay on every
 * demo, because they are this product's promise rather than this business's workflow. What goes
 * is the pretence that Work, Records and System are a navigation anyone chose: the groups are
 * now named after the work the business actually does.
 *
 * Pure. No I/O.
 *
 * Emitted to the kit as \`scaffold-shape-to-screens.mjs\` from these same bytes, the way
 * \`scaffold-demo-events.mjs\` already is, so the student-facing scaffold and the platform cannot
 * come to disagree about what a business's shape means.
 *
 * ## The caller owns the records
 *
 * Pass \`lists\` and this uses the list screens the caller already built, with their own ids and
 * their own links back to the stories. Called without \`lists\` it builds plain ones, so it is
 * still usable alone and testable without a scaffold around it. The alternative was a second
 * set of list screens sitting beside the caller's, which is two screens per record and a
 * navigation that offers the same table twice.
 */
/** What each operating model leads with, and what its work is called in the navigation. */
export const LEADS = {
    queue: { screen: 'queue', group: 'Decisions', icon: 'check' },
    pipeline: { screen: 'board', group: 'Pipeline', icon: 'flow' },
    coverage: { screen: 'schedule', group: 'Coverage', icon: 'calendar' },
    dispatch: { screen: 'schedule', group: 'Dispatch', icon: 'calendar' },
    casefile: { screen: 'casefile', group: 'Cases', icon: 'doc' },
    reconciliation: { screen: 'ledger', group: 'Exceptions', icon: 'grid' },
    monitor: { screen: 'monitor', group: 'Signals', icon: 'grid' },
    catalog: { screen: 'list', group: 'Records', icon: 'grid' },
};
/**
 * The eight kinds, as a runtime list, taken from the archetype table itself.
 *
 * Derived from \`LEADS\` rather than written again, so a kind that has no entry there cannot be
 * accepted anywhere. Mirrored from \`demoShape/operatingModel.ts\` rather than imported, because
 * this module is emitted as a standalone \`.mjs\` that runs inside a student's repo where
 * \`../demoShape/operatingModel\` does not exist. \`shapeToScreens.test.ts\` asserts the two lists
 * are identical, so the mirror cannot drift in silence.
 */
export const SHAPE_KINDS = Object.keys(LEADS);
/**
 * The models whose lead screen is the best the DATA allows rather than the best there is, with
 * the reason stated so a reader can tell a limitation from an oversight.
 *
 * Listed explicitly rather than inferred, so closing one means deleting its entry and the note
 * stops appearing by itself. An empty map here would be a claim that every model is fully served.
 *
 * Only \`dispatch\` remains. It used to say a map was impossible because no field kind could state
 * a location, and that was true until \`geo\` was added. So the note changed with the facts: the
 * map is now WORK NOBODY HAS DONE rather than something the data cannot support. Saying it the
 * old way after adding the field would have been a comment outliving its own reason.
 */
const PARTLY_SERVED = {
    dispatch: 'a map is not built yet; the data model can now state a place with a \`geo\` field, so '
        + 'this is work nobody has done rather than something the data cannot support, and it leads '
        + 'with the schedule grouped by where the work is in the meantime',
};
const fieldsOf = (e) => (e && e.fields) || [];
/** The first field of any of these types, or null. Declaration order is the business's order. */
function firstOfType(entity, types) {
    for (const f of fieldsOf(entity))
        if (f.type && types.indexOf(f.type) >= 0)
            return f;
    return null;
}
/** An enum with enough values to be stages rather than a yes or no. */
function stageField(entity) {
    const status = entity && entity.status;
    for (const f of fieldsOf(entity)) {
        if (f.type !== 'enum' || !f.values || f.values.length < 2)
            continue;
        if (status && f.key === status)
            return f;
    }
    for (const f of fieldsOf(entity)) {
        if (f.type === 'enum' && f.values && f.values.length >= 2)
            return f;
    }
    return null;
}
/*
 * WHAT EACH ARCHETYPE NEEDS FROM THE DATA, each expression written ONCE.
 *
 * \`leadScreen\` uses these to build, and \`archetypeSupported\` uses them to answer "could this
 * have been built". Two readers, one definition. Written twice they would drift, and the day
 * they drifted the engine would decline to draw a screen while something else reported that it
 * should have been there.
 */
/** Dates and datetimes, in declared order. A schedule needs two: a start and an end. */
function timeFields(entity) {
    return fieldsOf(entity).filter((f) => f.type === 'datetime' || f.type === 'date');
}
/** Does anything POINT AT this record? Without it a case file gathers nothing. */
function gathersOn(primary, entities) {
    return Object.keys(entities)
        .filter((key) => key !== primary)
        .some((key) => fieldsOf(entities[key]).some((f) => f.type === 'ref' && f.ref === primary));
}
/** The other side of a ledger: the record that points AT this one, and the field that does it. */
function otherSideOf(primary, entities) {
    for (const key of Object.keys(entities)) {
        if (key === primary)
            continue;
        const ref = fieldsOf(entities[key]).find((f) => f.type === 'ref' && f.ref === primary);
        if (ref)
            return { key, ref };
    }
    return null;
}
/** A field that states a LIMIT. A \`number\` has no line to cross, so it is not a measure here. */
function measureField(entity) {
    return fieldsOf(entity).find((f) => f.type === 'meter') || null;
}
/**
 * Could this kind's archetype have been drawn from this data?
 *
 * Exported because a spec missing its archetype screen means two different things, and only this
 * can tell them apart: the data could not carry it, which is a documented fallback and not worth
 * a reader's attention, or the data could and the screen is gone, which is a deleted screen or
 * an emitter bug. \`demoSpec/contract.ts\` reports only the second.
 *
 * \`queue\` and \`catalog\` are true by construction rather than by inspection: a catalog's archetype
 * is a list, which every entity gets, and a queue's is owned by the caller that derives it. For
 * those two, a missing archetype screen is always worth reporting.
 */
export function archetypeSupported(kind, primary, entities) {
    const entity = entities[primary];
    if (kind === 'pipeline')
        return !!stageField(entity);
    if (kind === 'coverage' || kind === 'dispatch')
        return timeFields(entity).length >= 2;
    if (kind === 'casefile')
        return gathersOn(primary, entities);
    if (kind === 'reconciliation')
        return !!otherSideOf(primary, entities);
    if (kind === 'monitor')
        return !!measureField(entity);
    return true;
}
function labelOf(entity, fallback) {
    return (entity && (entity.plural || entity.label)) || fallback;
}
/**
 * Build the lead screen for this operating model.
 *
 * Returns null when the data cannot support it, which is never silent: the caller turns that
 * into a note and falls back to a list. A board with no stages and a schedule with no clock are
 * both worse than the table they replaced.
 */
function leadScreen(input, notes) {
    const entity = input.entities[input.primary];
    const plural = labelOf(entity, 'Records');
    if (input.kind === 'pipeline') {
        const stages = stageField(entity);
        if (!stages) {
            notes.push(\`pipeline was claimed but "\${input.primary}" has no enum with two or more values, so there are no stages to draw\`);
            return null;
        }
        return {
            type: 'board',
            title: \`Where every \${(entity && entity.label ? entity.label : 'record').toLowerCase()} is\`,
            subtitle: entity && entity.purpose ? entity.purpose : undefined,
            entity: input.primary,
            stages: stages.key,
            facts: (entity && entity.columns ? entity.columns : []).filter((c) => c !== stages.key).slice(0, 3),
        };
    }
    if (input.kind === 'coverage' || input.kind === 'dispatch') {
        const times = timeFields(entity);
        if (times.length < 2) {
            notes.push(\`\${input.kind} was claimed but "\${input.primary}" carries fewer than two date fields, so nothing can be placed on a clock\`);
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
    if (input.kind === 'casefile') {
        /*
         * A case file is only a case file if something GATHERS on it. With nothing pointing at the
         * subject there are no documents, events or decisions to show, and the page would be a
         * facts panel on its own, which is a worse list than a list.
         */
        if (!gathersOn(input.primary, input.entities)) {
            notes.push(\`casefile was claimed but nothing points at "\${input.primary}", so no case would gather anything\`);
            return null;
        }
        return {
            type: 'casefile',
            title: \`\${(entity && entity.label) || 'Case'} file\`,
            subtitle: entity && entity.purpose ? entity.purpose : undefined,
            entity: input.primary,
        };
    }
    if (input.kind === 'reconciliation') {
        /*
         * The other side is whichever record POINTS AT this one. That is the only honest answer
         * available: a ref is a stated relationship, while matching on amounts or names would be
         * this code deciding what agreement means for a business it knows nothing about.
         */
        const other = otherSideOf(input.primary, input.entities);
        if (!other) {
            notes.push(\`reconciliation was claimed but nothing points at "\${input.primary}", so there are no two sides to compare\`);
            return null;
        }
        return {
            type: 'ledger',
            title: \`\${plural} against \${labelOf(input.entities[other.key], other.key)}\`,
            subtitle: entity && entity.purpose ? entity.purpose : undefined,
            entity: input.primary,
            against: other.key,
            via: other.ref.key,
            columns: entity && entity.columns ? entity.columns : undefined,
        };
    }
    if (input.kind === 'monitor') {
        const measure = measureField(entity);
        if (!measure) {
            notes.push(\`monitor was claimed but no field of "\${input.primary}" states a limit, so there is nothing to be over\`);
            return null;
        }
        return {
            type: 'monitor',
            title: \`\${plural} against their limits\`,
            subtitle: entity && entity.purpose ? entity.purpose : undefined,
            entity: input.primary,
            measure: measure.key,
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
export function shapeToScreens(input) {
    const notes = [];
    const screens = {};
    const lead = LEADS[input.kind] || LEADS.catalog;
    const limitation = PARTLY_SERVED[input.kind];
    if (limitation)
        notes.push(\`\${input.kind}: \${limitation}\`);
    let leadId = '';
    const built = leadScreen(input, notes);
    if (built) {
        leadId = lead.screen;
        screens[leadId] = built;
    }
    else if (input.kind === 'queue' && input.queueScreen) {
        leadId = input.queueScreen;
    }
    /*
     * Every record still gets a list, because a demo whose records cannot be opened is a picture
     * rather than a product. What changed is that a list is no longer the ONLY thing on offer.
     */
    const listed = [];
    const listIdOf = {};
    for (const key of Object.keys(input.entities)) {
        const e = input.entities[key];
        const given = input.lists && input.lists[key];
        if (given) {
            // The caller already built it, links to it and knows which stories it covers.
            listIdOf[key] = given.screen;
            if (given.nav)
                listed.push({ screen: given.screen, label: given.label, icon: given.icon });
            continue;
        }
        const id = \`\${key.replace(/_/g, '-')}-list\`;
        listIdOf[key] = id;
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
    if (!leadId)
        leadId = listIdOf[input.primary] || \`\${input.primary.replace(/_/g, '-')}-list\`;
    const leadItems = [];
    if (leadId) {
        const fromList = (input.lists && Object.values(input.lists).find((l) => l.screen === leadId)) || null;
        const label = screens[leadId] ? String(screens[leadId].title) : fromList ? fromList.label : lead.group;
        leadItems.push({ screen: leadId, label, icon: lead.icon });
    }
    /*
     * The other tables the business WORKS on stay beside the lead rather than dropping into the
     * records. The caller knows which those are from the stories; a data model alone does not say.
     */
    const isWork = (screen) => !!(input.lists && Object.values(input.lists).some((l) => l.screen === screen && l.work));
    const rest = listed.filter((i) => i.screen !== leadId);
    for (const item of rest)
        if (isWork(item.screen))
            leadItems.push(item);
    if (input.queueScreen && input.queueScreen !== leadId) {
        leadItems.push({ screen: input.queueScreen, label: 'Approvals', icon: 'check' });
    }
    /*
     * The home screen keeps its place, because "what should I do now" is a real question. What it
     * stops doing is ANSWERING FIRST for every business alike.
     */
    if (input.homeScreen && input.homeScreen !== leadId) {
        leadItems.push({ screen: input.homeScreen, label: input.homeLabel || 'Today', icon: 'home' });
    }
    const recordItems = rest.filter((i) => !isWork(i.screen));
    if (input.feedScreen)
        recordItems.push({ screen: input.feedScreen, label: 'Activity log', icon: 'list' });
    const nav = [];
    if (leadItems.length)
        nav.push({ group: lead.group, items: leadItems });
    if (recordItems.length)
        nav.push({ group: 'Records', items: recordItems });
    nav.push({
        group: 'How this works',
        items: [
            { screen: 'who-does-what', label: 'Who does what', icon: 'flow' },
            { screen: 'rules', label: 'Rules', icon: 'shield' },
        ],
    });
    return { lead: leadId, screens, nav, notes };
}
`;

/** Byte-for-byte `demoKitAssets/scaffold-kit-version.mjs`. */
export const DEMO_KIT_VERSION_MJS = `/* GENERATED FILE - DO NOT EDIT BY HAND.
 *
 * The content hash of every other file in this kit, which is what \`source.kit_version\` in a
 * generated demo spec records. It answers one question: which engine drew this demo.
 *
 * Regenerate: node scripts/generateDemoKitAssets.js
 */
export const KIT_VERSION = 'd1db3c54d4c2';
`;

/** Byte-for-byte `demoKitAssets/build-standalone.mjs`. */
export const DEMO_KIT_STANDALONE_MJS = `#!/usr/bin/env node
/*
 * build-standalone — put demo-spec.json inside the demo page, so the result is ONE
 * file that opens with a double-click, attaches to an email, or drops into a slide.
 *
 *   node tools/build-standalone.mjs <demo dir> [out.html]
 *
 * <demo dir> holds index.html (the engine) and demo-spec.json. Default out: <demo dir>/standalone.html
 */
import fs from 'node:fs';
import path from 'node:path';

const [dir = 'demo', outArg] = process.argv.slice(2);
const engine = fs.readFileSync(path.join(dir, 'index.html'), 'utf8');
const spec = JSON.parse(fs.readFileSync(path.join(dir, 'demo-spec.json'), 'utf8'));
const slot = '<script type="application/json" id="demo-spec">{}</script>';
if (!engine.includes(slot)) { console.error('index.html has no empty demo-spec slot. Is it the engine file?'); process.exit(1); }
// "</" inside JSON would end the script tag early; "<\\/" is the same string to JSON.parse.
const json = JSON.stringify(spec).replace(/<\\//g, '<\\\\/');
const name = (spec.app && spec.app.name) || 'Connected';
const html = engine
  .replace(slot, () => \`<script type="application/json" id="demo-spec">\${json}</script>\`)
  .replace('<title>Connected demo</title>', () => \`<title>\${name} Connected Demo</title>\`);
const out = outArg || path.join(dir, 'standalone.html');
fs.writeFileSync(out, html);
console.log(\`wrote \${out} (\${(html.length / 1024).toFixed(0)} KB)\`);
`;

/** Byte-for-byte `demoKitAssets/DEMO_SPEC_CONTRACT.md`. */
export const DEMO_KIT_CONTRACT_MD = `# demo-spec.json: the contract

\`demo/index.html\` is an engine. It contains nothing about any project and draws whatever
\`demo/demo-spec.json\` describes. To change the demo, change the spec. Never edit the engine.

The scaffold (\`scaffold-demo-spec.mjs\`, with \`scaffold-demo-events.mjs\` and
\`scaffold-shape-to-screens.mjs\` beside it) writes a first
spec from the plan and the data model. The builder's agent refines it. This file says what each
part means, and *What the pictures need* at the end says what the engine requires before it will
draw one.

## Top level

| Key | What it is |
|---|---|
| \`schema_version\` | **\`2\`.** Not 1. The renderer validates against this contract and REFUSES any other value, so a spec at version 1 renders nothing and cannot be published. |
| \`environment\` | One of \`demo\`, \`sandbox\`, \`simulation\`. **\`production\` is not a permitted value**, which is the point: a simulated screen can never claim to be the real system. |
| \`events\` | **Required.** The trust-and-work timeline, one entry per action. See *Events* below. An empty array is valid and means "this build performs no actions yet"; omitting the key is not. |
| \`source\` | Where the demo came from: \`project\`, \`plan_version\`, \`plan_sha256\`, \`generated_at\` (all copied from \`.colaberry/manifest.json\`), \`seed\`, \`inputs\`, and \`refined\` (false from the scaffold; set true once a person or agent has shaped the scenario). The banner shows the plan version and hash, so a demo built from an old plan is visible as one.  \`kit_version\` is the content hash of the kit that drew the spec: it answers which engine a demo came from, which otherwise has to be reconstructed from timestamps. |
| \`app\` | \`name\`, \`descriptor\`, \`accent\` (one hex color, a shorthand for the accent token), \`persona\` \`{name, role}\` (who the home screen is for), \`clock\` (the one moment the sample is set in), \`command_center_href\`, \`log\` (which entity records activity, see Actions), \`operating_model\`, \`attention_model\`, \`register\` and \`design\` (all below). |
| \`nav\` | Groups of \`{screen, label, icon, badge?}\`. \`badge\` is \`{entity, where, tone?, suffix?}\` and is a live count, never a typed number. Icons: \`home calendar check grid people list doc shield flow\`. |
| \`screens\` | The screens, by id. Ids are lower-case letters, digits and hyphens: they are the address after \`#\`. |
| \`entities\` | The sample data, by key. One per data-model table the demo shows. |
| \`agents\` | From \`plan.agents\`: \`name\`, \`purpose\`, \`trigger\`, \`autonomy\`, \`stops_when\`, \`screen\`. |
| \`people\` | \`{role, decides[], screen?}\`: the decisions the plan keeps for a person. |
| \`guardrails\` | From the plan's SAFE requirements: \`id\`, \`statement\`, and \`shown_as\`, one sentence naming where in the sample the guardrail visibly holds. |
| \`systems\` | From \`plan.derived.systems\`. Always drawn as simulated. |
| \`coverage\` | One row per story: \`{story, title, screen, label}\` or \`{story, title, screen: null, note}\`. |

## Events

The timeline is what makes this a TRUST demo rather than a product tour. Each entry is one
action, and every field exists because a viewer would otherwise have to take something on faith.

| Key | What it is |
|---|---|
| \`event_id\` | Unique within the spec. |
| \`occurred_at\` | ISO-8601. Derived from the plan's sync time, never from a clock read, so the same plan gives the same timeline. |
| \`work_id\` | The piece of work this action belongs to, so several actions on one item group together. **It names a ROW: the \`id\` of a row in \`entities\`, written exactly as the row writes it.** Never \`"<table>-<id>"\`, never a story id. The timeline groups by this and looks the id up among the rows to label a lane, so an id that matches nothing leaves every lane headed by a code. Trace an action back to the plan through \`event_id\` and \`evidence_refs\` instead. |
| \`trace_id\` | The thread through a whole chain of actions. |
| \`parent_event_id\` | The action that caused this one, or \`null\` for the first. This is the CAUSAL field: a timeline that cannot say what caused what is a list, not a trace. |
| \`actor\` | \`{type, id, label, verified}\`. \`type\` is \`agent\`, \`human\` or \`system\`: a structured identity, not a flat "who". \`id\` is stable, so two actions by the same agent are provably the same agent. **\`verified\` is \`false\` in every demo**, because a demo can verify no identity and must say so rather than implying a guarantee it does not have. |
| \`human_owner_id\` | The accountable person. Required **even when the actor is a human**, so accountability is never ambiguous. |
| \`action\` | What was done, in the product's words. |
| \`status\` | The full lifecycle: \`proposed\`, \`queued\`, \`executing\`, \`succeeded\`, \`failed\`, \`canceled\`, \`reverted\`. A timeline where everything succeeded teaches a viewer that the system always works, which is the one thing no system does, so the scaffold fails every third action and reverts every fifth. |
| \`risk_level\` | \`low\`, \`medium\`, \`high\`. |
| \`autonomy_tier\` | \`A0\` to \`A4\`, and it is attached to the ACTION, never to an agent as a personality trait. The same agent may act at different tiers. |
| \`reason_summary\` | Why, in one line. Narrative, and explicitly **not** audit truth on its own: that is what the two reference lists below are for. |
| \`evidence_refs\` | What the action was based on. |
| \`policy_refs\` | The stated rules it is answerable to. The scaffold uses the requirements the story fulfills, which come from the plan rather than from the tool. |
| \`approval\` | \`{required, status, assigned_to}\`, where status is \`pending\`, \`granted\`, \`denied\` or \`not_required\`. |
| \`side_effects\` | What changed outside the system. A failed action usually has none, and saying so is the claim. |
| \`reversible\` | Whether it can be undone. |
| \`recovery_ref\` | Where to undo it, or \`null\`. A \`reverted\` action without one is a dead end. |
| \`environment\` | Same permitted set as the top level. |

## Entities

\`\`\`json
"gap": {
  "label": "Gap", "plural": "Gaps", "table": "gap",
  "title": "{office} · {shift}",
  "status": "status",
  "columns": ["hours", "status", "progress"],
  "fields": [ ... ],
  "actions": [ ... ],
  "rows": [ { "id": "b1120", "office": "b", "status": "open" } ]
}
\`\`\`

- \`window\` is OPTIONAL: \`{"from": "<field key>", "to": "<field key>", "label": "replies due"}\`. A
  waiting period INSIDE the work, drawn under the bar on the timeline: solid while it ran,
  dashed once it is past. Both ends must name time fields this entity declares, and the window
  is drawn only on rows where both resolve. It is declared and never inferred, because a window
  guessed from the shape of the data is a deadline nobody agreed to. A spec without one renders
  exactly as it always did.
- \`title\` is a field key, or a template with \`{field}\` slots. Ref fields resolve to the title of the row they point at.
- \`rows[].id\` is lower-case letters and digits. The record's address is \`#<entity>-<id>\`.
- Every entity gets a detail page automatically: its facts, plus every row elsewhere that points at it.

### Field types

| \`type\` | Draws as | Extra keys |
|---|---|---|
| \`text\`, \`date\`, \`time\`, \`datetime\` | The value as written. Dates and times are display strings. | \`empty\` |
| \`number\` | Number with \`unit\`. Carrying a \`max\` or \`target\` makes it a measured number: the engine draws it as a meter and prints the limit beside the value. | \`unit\`, \`max\`, \`target\`, \`warn\` |
| \`enum\` | A pill. | \`labels\` (value → words), \`tones\` (value → \`ok\`, \`attention\`, \`strong\`) |
| \`ref\` | A link to that row's detail page. | \`ref\` (entity key), \`empty\` |
| \`meter\` | A bar against \`max\`. Turns to the attention colour above \`max\`, or at \`warn\`. | \`max\`, \`warn\`, \`unit\` |
| \`money\` | An amount with its \`currency\`, grouped with thousands separators, so a figure can be checked at a glance. A \`max\` makes it a measured amount, drawn against its limit like a meter. In your data model write \`money\` and name the currency in the note (\`USD, no more than 5000 per job\`). | \`currency\` (three letters), \`max\`, \`warn\` |
| \`geo\` | A place, as text. **Not a map.** Nothing here draws coordinates, and a map built from a place name would be geography the engine invented. The kind exists so a dispatch business can state WHERE its work is and have the claim believed. | \`empty\` |
| \`bool\` | Yes or No. | |
| \`who\` | An Agent or Person chip. Value \`agent\` or \`human\`. | |
| \`private\` | A lock and \`shown_as\`. **The row holds no value for this field.** Use it for anything the data model marks RESTRICTED. | \`shown_as\` |

## Screens

| \`type\` | What it is | Keys |
|---|---|---|
| \`home\` | The landing screen. | \`title\`, \`subtitle\`, \`blocks[]\`: \`counts\` (\`items[]\` of \`{label, hint, entity, where, to, tone}\`), \`queue\` (\`queue\`: a queue screen id, \`limit\`), \`list\` (\`title, entity, where, columns, limit, more\`), \`feed\` (\`title, feed\`: a feed screen id, \`limit\`, \`note\`). |
| \`list\` | A table of one entity; each row opens its detail. | \`entity\`, \`columns\`, \`filter\` (a field key: one chip per value), \`where\`, \`note\` |
| \`queue\` | Work an agent prepared that a person must release. | \`entity\`, \`pending\` (a \`where\`), \`card_title\`, \`summary\` (templates), \`facts[]\`, \`actions[]\`, \`rule\` (the guardrail text), \`columns\` (for the Decided table) |
| \`feed\` | The activity log. | \`entity\`, \`time\`, \`actor\`, \`kind\` (a \`who\` field), \`text\`, \`link\` (a ref field) |
| \`roster\` | Who does what: agents on one side, people on the other. Reads \`agents\` and \`people\`. | |
| \`rules\` | Coverage, guardrails, connections and the provenance of the demo. | |
| \`board\` | Work in the stages it moves through: one column per stage, one card per record. For a business whose question is "where is everything stuck" rather than "what are the records". | \`entity\`, \`stages\` (an **enum** field key; its \`values\` are the columns, in their declared order, with that field's own \`labels\` and \`tones\`), \`facts[]\` (up to three shown under each card title), \`card_title\` (a template), \`where\` |
| \`monitor\` | One measure against the limit the business stated: what is over or approaching it, worst first, then everything within it. For a business whose question is "what is about to go wrong and how much room is left". | \`entity\`, \`measure\` (a **meter** field key, which means the data model stated a ceiling for it; a \`number\` has no line to cross and falls back to a list), \`columns[]\`, \`where\` |
| \`ledger\` | Two records of the same truth, with the rows that do not line up first. For a business whose question is "which of these has nobody matched". The match is the ref itself: anything cleverer would be the engine deciding what agreement means for a business it knows nothing about. | \`entity\` (this side), \`against\` (the other entity), \`via\` (the **ref** field ON \`against\` that points back at \`entity\`), \`columns[]\`, \`where\` |
| \`casefile\` | One subject, opened: its facts, everything that points at it, and the log as what happened, with a way across to the other cases. For a business whose question is "where has this one got to" rather than "what are the cases". It is the record page the engine already draws, routed to rather than redrawn. | \`entity\`, \`subject\` (an id; the first row otherwise), \`where\` |

Every screen may carry \`from\` (story ids) and \`release\`; they are printed under the title so a
reviewer can trace a screen back to the plan.

\`where\` is an object of \`field: value\` or \`field: [values]\`. All must match.

## How the demo gets its LOOK: \`attention_model\`, \`register\`, \`design\`, \`accent\`

Until 4 Dec 2026 this document said accent was "the only brand lever", and that was true when it
was written. It is no longer. Four fields now decide how a demo looks, and they are listed here
in the order they beat each other.

| Field | What it decides | Who states it |
|---|---|---|
| \`app.design\` | Any of the engine's design tokens, directly. Beats everything below it and drops BOTH inferred layers whole, because a half-dressed room is one nobody designed. | The business |
| \`app.accent\` | Shorthand for the accent token alone. Survives an inferred room, so a brand mark is never overruled by an inference. | The business |
| \`app.register\` | WHAT TRADE this is: \`clinical\`, \`civic\`, \`industrial\`, \`financial\`, \`legal\`, \`logistics\`, \`hospitality\`, \`field\`. Sets both typefaces, the accent family and the chart series. | Stated, or DERIVED from the spec's own nouns |
| \`app.attention_model\` | HOW THE WORK IS WATCHED: \`wallboard\`, \`gate\`, \`ledger\`, \`companion\`, \`sentinel\`, \`chronicle\`. Sets the surfaces, text weights, status tones and chart grid. | Stated, or DERIVED from the event stream |

**Neither inferred field is a guess.** An attention model is reachable only when every signal its
rule requires is recomputed TRUE from the events. A register is reachable only at two distinct
markers across two distinct evidence sources. A spec that earns neither renders the engine's own
look, which is a real answer rather than a gap.

### Stating an attention model

\`\`\`json
"attention_model": {
  "kind": "gate",
  "why": "Dispatchers release every shift before it goes out.",
  "evidence": ["approvals_present", "agents_stop", "approvals_dominant"]
}
\`\`\`

\`why\` is one sentence in the language of the business. \`evidence\` cites signals, and **every
signal the rule requires is recomputed and must be true whether or not the claim thought to cite
it.** Citing a signal that is false, or omitting one the rule requires, refuses the spec.

### Tempo and stakes: what the design can say besides color

Until 5 Dec 2026 a design could only say what a demo was COLORED and SET in. Thirty-three tokens
now, and the last five are the ones a recolor cannot reach:

| Token | Kind | Default | What it governs |
|---|---|---|---|
| \`row-pad\` | length, \`0px\` to \`59px\` | \`13px\` | the vertical rhythm of a repeated row |
| \`card-pad\` | length, \`0px\` to \`59px\` | \`20px\` | the inset of a card, a column head and the page |
| \`stack-gap\` | length, \`0px\` to \`59px\` | \`22px\` | the air between stacked blocks |
| \`measure\` | measure, \`30ch\` to \`119ch\` | \`68ch\` | how wide prose is allowed to run |
| \`motion\` | duration, \`0s\` to \`2s\` | \`.12s\` | the engine's one transition |

**Why these exist.** A dispatch wallboard and an audit ledger are not two palettes. One is read
across a room while things move; the other is read closely while nothing does. Spacing and
duration carry that distinction and no amount of recoloring does.

**Why lengths and not a scale.** A \`--density: 1.4\` multiplier would be one token instead of four
and a worse contract: it means nothing a reader can check, it cannot be validated beyond "is a
number", and it would make every spacing in the engine depend on arithmetic a spec influences.
Four named lengths each say what they govern and each can be measured off a rendered page with a
ruler, which is what makes a design claim arguable instead of decorative.

**What the grammar refuses, and why it is this narrow.** Each value is substituted into the
stylesheet wherever \`var()\` names it, so each is an injection surface before it is a feature. No
function call, because \`url()\` inside a custom property is how a property stops being inert. No
whitespace, because a value with a space can carry a second value. No semicolon and no brace,
because those end a declaration and open a rule. The bounds are not decoration either: 400px of
padding or a 9ch measure is a broken page rather than a design decision, and refusing it here
means a spec that got its units wrong cannot make the engine unreadable.

**A reader's preference still wins.** The transition stays inside
\`@media (prefers-reduced-motion: no-preference)\`, which is in the stylesheet where no token value
can reach past it. A spec chooses how slowly this engine moves; it cannot force motion on somebody
who asked for none.

**Defaults are today's values, exactly.** Every one of the fourteen declarations now reading a
token had that token's default as its literal value beforehand, so a demo that states nothing
renders byte for byte as it did. Declarations sitting at other values were left alone rather than
rounded to fit, because a rewire whose default differed would be a redesign smuggled in as
plumbing.

### MIGRATION NOTE, 5 Dec 2026: three rules gained a requirement

Measured on the five published demos: every event in all five carried an approval object, so
\`approvals_present\` was true 5 times out of 5 and carried no information. \`gate\` required only
that signal and \`agents_stop\`, so every demo in production chose \`gate\` and the look never
varied. Three rules were tightened against proportion rather than mere presence:

| Rule | Gained | Meaning |
|---|---|---|
| \`gate\` | \`approvals_dominant\` | at least a third of events REQUIRE approval |
| \`companion\` | \`human_shares_the_work\` | at least a third of actions are taken by a human |
| \`ledger\` | \`irreversible_and_recoverable\` | something cannot be undone AND a recovery is documented |

**If your spec STATES one of those three kinds, re-check it.** A claim that was valid before this
change is refused now if the business does not meet the new requirement, because requirements are
enforced regardless of what the claim cites. No spec in production stated a claim when this
shipped, so nothing broke; a spec written against the older contract may still need updating.

**The rule going forward: no rule gains a requirement without a note in this table.**

## \`app.operating_model\`: how this business runs, and the proof

Optional and additive. A spec without it renders exactly as it always did.

Its purpose is to stop every demo coming out as the same app with different nouns. Before it,
the generator emitted a fixed skeleton, Today plus a table per entity plus Approvals plus
Activity plus Who does what plus Rules, whatever the business was, so a dispatch operation, a
clinic and a loan book all looked alike.

\`\`\`json
"operating_model": {
  "kind": "coverage",
  "why": "Every open shift has a start time and must be filled by a hygienist before it.",
  "evidence": [
    { "entity": "gap", "field": "starts_at" },
    { "entity": "gap", "field": "office" },
    { "entity": "hygienist" }
  ]
}
\`\`\`

| \`kind\` | How the business runs | Evidence it has to show |
|---|---|---|
| \`queue\` | Work arrives prepared and waits for a person to release or refuse it. | an enum field |
| \`pipeline\` | Each item moves through named stages; the question is where things are stuck. | an enum field |
| \`coverage\` | Demand lands on a calendar and has to be met by people before it is too late. | a date or datetime, a ref or text pointing at who or where, across 2 entities |
| \`dispatch\` | Jobs have a place and a time, and resources move between them. | a date or datetime, a ref or text, across 2 entities |
| \`casefile\` | One subject gathers documents, events and decisions over its life. | a ref, a date or datetime, across 2 entities |
| \`reconciliation\` | Two records of the same truth must agree; the exceptions are the work. | a ref, across 2 entities |
| \`monitor\` | Signals run continuously against thresholds, and breaches raise the alarm. | a number or meter, and a date or datetime |
| \`catalog\` | Records are browsed and maintained; there is no flow through them. | any resolving citation |

**The rule that makes this honest: a claim is paid for with evidence the spec already carries.**
\`validateOperatingModel\` in \`demoShape/operatingModel.ts\` resolves every citation against the
spec's own entities and fields and refuses the claim if any of them does not exist, if the
evidence spans too few records, or if the field kinds the model requires are missing. So a
proposer may choose the shape but may not invent it: claiming \`dispatch\` for records that carry
no time is rejected with the reason, rather than rendering a map of nothing.

The vocabulary is closed. An unknown \`kind\` is a contract violation, not a shrug, because the
engine has no archetype for it and would otherwise fall back to tables, which is the defect this
field exists to end. Adding a kind means adding its evidence rule and its archetype together.

### Where the scaffold gets it, and what it does with it

Two places, checked in this order:

1. \`operating_model\` at the top level of \`.colaberry/plan.json\`, or under \`derived\`, when the
   platform has already named the shape.
2. \`command-center/operating-model.json\`, a file of its own holding the same three fields. **This
   is the one to write if you are the agent building this demo.** Do not state the shape by
   editing \`.colaberry/plan.json\`: that file belongs to the platform, and the moment your copy
   stops matching what was last written there, the plan sync treats it as yours and never updates
   it again. One shaped demo is not worth every future plan change.

Both are held to the same proof. \`scaffold-demo-spec.mjs\` reads whichever it finds, checks it, and
then builds the screens around it: the lead screen becomes the one a person in that business would actually open, and
the navigation groups get named after the work rather than Work, Records and System.

| Stated \`kind\` | What the demo opens on |
|---|---|
| \`coverage\`, \`dispatch\` | the schedule, grouped by where the work is |
| \`pipeline\` | the board, one column per stage |
| \`queue\` | Approvals, the work waiting on a person |
| \`monitor\` | the monitor: what is past the line, worst first, each measured against its limit |
| \`casefile\` | the case file: one case opened, with a way across to the others |
| \`reconciliation\` | the ledger: what has not been matched, then what has |
| \`catalog\` | the records, because browsing them IS the shape, not a fallback |

Three things worth knowing before you rely on it:

- **State nothing and nothing changes.** The old skeleton still runs, Today still leads, and the
  tool prints \`shape: NOT applied\` with the reason. That line is deliberate: a demo that fell
  back to tables must be tellable from one that was meant to be tables.
- **The scaffold checks the claim against your own data model** and refuses it if the kind is
  unknown, the reason is missing, or the evidence names a table or field you do not have. It
  does not re-check which field kinds each model needs; \`validateOperatingModel\` owns that and
  runs when the demo is published.
- **A refused claim is not emitted.** \`app.operating_model\` appears in the spec only when the
  screens were actually built from it, so a demo can never claim a shape it is not in.
- **Where the DATA is the limit, it says so** on stdout as a \`shape note\`. Only \`dispatch\` has
  one left: a map needs coordinates, and no data model here can state them, so it leads with the
  schedule grouped by where the work is. That is a statement about what this data knows, not a
  promise of work to come.

## The cover story: there is NO field for it, and that is deliberate

Every demo now opens with a short paragraph telling what happened in it: what arrived, what a
person decided, and what went wrong and what happened next. You do not write it and there is no
field to put it in. The engine derives it from \`events\`, and a spec that states a story is a spec
with an undeclared key, which the contract refuses like any other.

Three reasons, in order of how much they matter.

1. **A stated story is an unproven claim, and it is the most persuasive claim on the page.**
   \`attention_model\` and \`register\` both arrived as prose and both now have to be re-derived from
   the spec's own content before the engine will act on them. A paragraph a reader believes
   outright gets the strictest treatment, not an exemption for being prose.
2. **Derived reaches the demos that already exist.** Five are published with frozen specs. A
   field would have reached none of them without regeneration and a fresh approval of a link
   somebody already shared. The engine is composed at build time and reads the spec at load, so a
   derived cover arrives on all five the moment the engine ships.
3. **A number in prose has to be recountable.** Every figure the paragraph states is recorded
   with a locator, the finished text is re-read and any numeral no figure accounts for makes the
   engine print no cover at all. You cannot get that property from a sentence somebody typed.

**What you control is the EVENTS.** A stream with four or more events, carrying at least two of
the three beats, gets a cover. One with less gets none, and that is the correct outcome rather
than a bug to work around: there is no story in two events, and the engine will not pretend
otherwise. So if a demo's cover is thinner than the business deserves, the fix is a fuller event
stream, which is the same fix that makes every other visual on the page better.

Figures the cover can state, and nothing else: distinct \`work_id\` count, agent actions (actor
type \`agent\` with status \`succeeded\`, \`executing\` or \`queued\`), the span in whole days from
\`occurred_at\`, actions where \`approval.required\` is true, and the \`granted\`, \`denied\` and
\`pending\` counts, plus actions with status \`failed\` or \`reverted\` and how many of those carry a
\`recovery_ref\`.

## Actions

The only thing that changes state. On a queue screen or on an entity (shown on its detail page).

\`\`\`json
{ "label": "Approve overtime", "tone": "primary",
  "when": { "decision": "pending" },
  "set": { "decision": "approved", "decided_by": "{persona}" },
  "also": [ { "entity": "shift_offer", "where": { "gap": "{gap}", "hygienist": "{hygienist}" }, "set": { "response": "waiting" } } ],
  "log": "Approved overtime for {hygienist}.",
  "toast": "Overtime approved. {hygienist} is texted in the next wave." }
\`\`\`

- \`set\` changes the row. \`also\` changes rows elsewhere; a \`where\` value written \`{field}\` means "the same value as this row's field".
- \`log\` adds a line to \`app.log.entity\`, signed by the persona as a person. This is how the demo shows a human decision next to the agents' work.
- Nothing is saved. **Reset demo** restores the starting sample.

## Rules the sample must keep

1. One moment in time. Every row agrees with it.
2. Counts are \`where\` clauses, never typed totals.
3. Every guardrail in the plan holds in the rows, and \`shown_as\` says where.
4. \`private\` fields have no value anywhere in the file.
5. People are fictional: invented names, \`555-01xx\` numbers, \`@example.com\` addresses.
6. \`coverage\` has a row for every story in the plan.
7. Two time fields of the same type, in declaration order, are a span: the second is never
   earlier than the first. A shift from 9:00 AM to 8:00 AM draws a bar that ends to the left of
   where it starts.

## What the pictures need

The engine knows nothing about your domain, so it cannot be told to chart something. It reads the
SHAPE of this file and draws what the shape supports; where the shape supports nothing, it keeps
the table, which is correct and reads like a database. Each picture and its one precondition:

| Picture | Appears when |
|---|---|
| Timeline of the work | The work's rows carry two time fields OF THE SAME TYPE (\`starts_at\`/\`ends_at\`), on at least two rows. Failing that, four or more events across two or more \`work_id\`s. |
| A waiting period inside it | The work's entity declares \`window\` and both of its ends resolve on at least one row. |
| Meter against a target | A \`number\` or \`meter\` field states a \`max\` or \`target\`. Add a \`unit\` so the value and the limit read as the same thing. |
| Path of steps | Two or more events share one \`work_id\` and are linked by \`parent_event_id\`. |
| Funnel | A table with a \`ref\` to the work table and a status enum whose stage counts are not all equal. |
| Status tiles | An enum field, with \`tones\` so the states that matter are visible in a grey column. |
| Who did what | Events whose \`actor\` varies. A timeline of agents alone cannot show a person in the loop. |
| Comparison bars | A plain \`number\` (no stated ceiling) filled on three or more rows. |
| Quoted text | A text value longer than about 120 characters, which is quoted rather than squeezed into a cell. |

**Dates and times are read against the demo's own day.** The display strings this contract asks
for ("8:30 AM", "Nov 25") carry no year, so the engine anchors them to the day of the spec's
latest event, falling back to \`source.generated_at\`. That is sound because the sample is one
moment by rule 1. A spec with neither cannot place a bare clock at all, and refuses the timeline
rather than inventing a day for it.
`;
