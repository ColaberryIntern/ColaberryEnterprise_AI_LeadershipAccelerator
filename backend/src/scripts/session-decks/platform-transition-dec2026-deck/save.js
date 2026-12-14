/**
 * save.js — create the "Saturday Session: The Transition Plan" class as a COPY of
 * the most recent Open House session, and attach the built deck + teaching guide
 * as kit_config_json.customDeck. Run inside the backend container:
 *
 *   node /app/tr-save.js /tmp/tr-deck.html /tmp/tr-guide.html --date 2026-12-19 --start 10:00 --end 11:00 [--source <sessionId>] [--dry]
 *
 * What is copied from the Open House row: cohort_id, session_type, meeting_link,
 * meeting_provider (so it lands in the same cohort, on the same meeting room).
 * What is NOT copied, on purpose:
 *  - open_house_event_id: that id is how the hourly Open House sync and the
 *    Open House reminders find their row; copying it would make this class an
 *    Open House to both of them.
 *  - "Open House" in the title, for the same reason.
 *  - the Open House deck itself: this class carries its own deck.
 * guest_access is set TRUE so students without a new-platform account can vote
 * with name + email through the class QR check-in.
 *
 * Idempotent: keyed on (cohort_id, title). A second run updates the same row
 * (date, times, deck) instead of inserting another. Prints BEFORE/AFTER for
 * rollback; full rollback is  DELETE FROM live_sessions WHERE id = '<printed id>'.
 */
const fs = require('fs');
const { randomUUID } = require('crypto');

const TITLE = 'Saturday Session: The Transition Plan (Forward Deployed AI Engineer)';
const argv = process.argv.slice(2);
const flag = (k) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : null; };
const VALUED = ['--date', '--start', '--end', '--source'];
const files = argv.filter((a, i) => !a.startsWith('--') && !VALUED.includes(argv[i - 1]));
const [deckPath, guidePath] = files;
const DATE = flag('--date'), START = flag('--start'), END = flag('--end'), SOURCE = flag('--source');
const dry = argv.includes('--dry');

if (!deckPath || !guidePath || !/^\d{4}-\d{2}-\d{2}$/.test(DATE || '') || !/^\d{2}:\d{2}$/.test(START || '') || !/^\d{2}:\d{2}$/.test(END || '')) {
  console.error('usage: node tr-save.js <deck.html> <guide.html> --date YYYY-MM-DD --start HH:MM --end HH:MM [--source <id>] [--dry]');
  process.exit(2);
}

const LiveSession = require('/app/dist/models/LiveSession').default;
const { sequelize } = require('/app/dist/config/database');

(async () => {
  const html = fs.readFileSync(deckPath, 'utf8');
  const guideHtml = fs.readFileSync(guidePath, 'utf8');
  if (!/<section class="slide/.test(html) || !/Transition Plan/.test(guideHtml)) throw new Error('input files do not look like the built transition deck + guide');

  let srcId = SOURCE;
  if (!srcId) {
    const rows = await sequelize.query(
      `SELECT id FROM live_sessions WHERE title ILIKE '%open house%' AND session_date <= CURRENT_DATE ORDER BY session_date DESC, start_time DESC LIMIT 1`,
      { type: sequelize.QueryTypes.SELECT },
    );
    srcId = rows[0] && rows[0].id;
  }
  const src = srcId ? await LiveSession.findByPk(srcId) : null;
  if (!src) throw new Error('source Open House session not found');
  const cohortId = src.get('cohort_id');
  console.error(`SOURCE id=${src.get('id')} title="${src.get('title')}" date=${src.get('session_date')} cohort=${cohortId}`);

  const existing = await LiveSession.findOne({ where: { cohort_id: cohortId, title: TITLE } });
  const fields = {
    session_date: DATE, start_time: START, end_time: END, guest_access: true,
    session_type: src.get('session_type') || 'core',
    meeting_link: src.get('meeting_link'), meeting_provider: src.get('meeting_provider'),
  };
  if (existing) console.error(`BEFORE id=${existing.get('id')} date=${existing.get('session_date')} ${existing.get('start_time')}-${existing.get('end_time')} customDeck=${(existing.get('kit_config_json') || {}).customDeck ? 'yes' : 'none'}`);
  else console.error('BEFORE none (will create)');
  if (dry) { console.error(`DRY: would ${existing ? 'update' : 'create'} "${TITLE}" ${DATE} ${START}-${END}, deck ${html.length}B guide ${guideHtml.length}B`); process.exit(0); }

  let row;
  if (existing) {
    const cfg = existing.get('kit_config_json') || {};
    await existing.update({ ...fields, kit_config_json: { ...cfg, customDeck: { html, guideHtml } } });
    row = existing;
  } else {
    row = await LiveSession.create({
      id: randomUUID(), cohort_id: cohortId, session_number: 0, title: TITLE,
      description: 'Saturday Session for existing Colaberry students: the move from app.colaberry.com to the new platform, the Forward Deployed Engineer role, and the three transition options.',
      status: 'scheduled', ...fields, kit_config_json: { customDeck: { html, guideHtml } },
    });
  }
  const after = await LiveSession.findByPk(row.get('id'));
  const c2 = after.get('kit_config_json') || {};
  const ok = c2.customDeck && c2.customDeck.html === html && c2.customDeck.guideHtml === guideHtml && after.get('guest_access') === true;
  console.error(`SAVED id=${after.get('id')} date=${after.get('session_date')} ${after.get('start_time')}-${after.get('end_time')} guest_access=${after.get('guest_access')} verify=${ok ? 'OK' : 'FAIL'}`);
  process.exit(ok ? 0 : 1);
})().catch((e) => { console.error('FAIL ' + e.message); process.exit(1); });
