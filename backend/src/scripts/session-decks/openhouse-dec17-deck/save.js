/**
 * save.js — attach the Dec 17 Open House deck + teaching guide (built by transform.js) to tonight's
 * Open House session as KitConfig.customDeck. Run inside the backend container:
 *
 *   node /tmp/oh17-save.js /tmp/oh17-deck.html /tmp/oh17-guide.html [--dry]
 *
 * Tonight's session (2f89f267-...) is the one every registrant's reminder links to, so the deck goes
 * onto it rather than onto a new copy: a second session would split the room. A JSONB merge over the
 * existing config, like openhouse-nov2026-deck/save.js. Idempotent: the same files give the same row.
 * Prints the previous deck size for rollback; full rollback is
 *   UPDATE live_sessions SET kit_config_json = kit_config_json - 'customDeck' WHERE id = SID.
 */
const fs = require('fs');

const SID = '2f89f267-6541-4d55-962c-99a9d0abd544';
const [deckPath, guidePath] = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const dry = process.argv.includes('--dry');

const LiveSession = require('/app/dist/models/LiveSession').default;

(async () => {
  const html = fs.readFileSync(deckPath, 'utf8');
  const guideHtml = fs.readFileSync(guidePath, 'utf8');
  if (!/<section class="slide/.test(html) || !/Teaching Guide/.test(guideHtml) || !html.includes(SID)) {
    throw new Error('input files do not look like the Dec 17 deck + guide');
  }
  const s = await LiveSession.findByPk(SID);
  if (!s) throw new Error('session not found ' + SID);
  const cfg = s.get('kit_config_json') || {};
  console.error(`BEFORE title="${s.get('title')}" date=${s.get('session_date')} ${s.get('start_time')}-${s.get('end_time')} customDeck=${cfg.customDeck ? cfg.customDeck.html.length + 'B' : 'none'}`);
  if (dry) { console.error(`DRY: would save deck ${html.length}B guide ${guideHtml.length}B`); process.exit(0); }
  await s.update({ kit_config_json: { ...cfg, customDeck: { html, guideHtml } } });
  const after = await LiveSession.findByPk(SID);
  const c2 = after.get('kit_config_json') || {};
  const ok = c2.customDeck && c2.customDeck.html === html && c2.customDeck.guideHtml === guideHtml;
  console.error(`SAVED deck=${c2.customDeck ? c2.customDeck.html.length : 0}B guide=${c2.customDeck && c2.customDeck.guideHtml ? c2.customDeck.guideHtml.length : 0}B verify=${ok ? 'OK' : 'FAIL'}`);
  process.exit(ok ? 0 : 1);
})().catch((e) => { console.error('FAIL ' + e.message); process.exit(1); });
