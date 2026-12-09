// gmailReplied.js: answer "has this already been answered?" without a false negative.
// Read-only. Run inside the prod backend container (it holds the Gmail credential):
//   ssh root@95.216.199.47 "docker exec -i -e TID=<threadId[,threadId]> accelerator-backend node -" < gmailReplied.js
//   ssh root@95.216.199.47 "docker exec -i -e Q='<gmail query>' accelerator-backend node -" < gmailReplied.js
// Env: TID (thread ids, comma separated - the authoritative mode) OR Q (search terms), MAX (default 25).
//
// WHY THIS SCRIPT EXISTS (2026-12-08). Several tabs work ali@colaberry.com at once, so before
// replying to anything a tab must check whether a peer already did. A plain Gmail search is the
// wrong instrument for that question and returns a confident false negative:
//
//   A DEFAULT GMAIL SEARCH EXCLUDES TRASH AND SPAM. Ali bins his own BCC receipts within
//   minutes of a send (see the trashed-mail note in the memory index: ali@colaberry.com is the
//   single most-trashed sender in the mailbox). So the steady state is that a sent reply IS in
//   Trash, and a search that does not reach Trash reports that nobody ever answered.
//
// Measured on 2026-12-08: every one of the 5 outbound messages to one correspondent, and both
// replies sent to another 20 minutes earlier, were already in TRASH. A plain search found none.
// That nearly produced a duplicate reply from Ali to the same person on the same day.
//
// So: `includeSpamTrash: true` is forced on every call here, and a Q without its own location
// operator is widened to `in:anywhere`. Do not "tidy" either of those away.
//
// One premise corrected while building this: Mandrill sends DO carry Gmail's SENT label. The BCC
// copy is delivered to ali@, Gmail sees its own address in From, and labels it SENT. An earlier
// note in this repo claimed Mandrill sends never reach SENT; that was wrong. SENT is reliable.
// TRASH is the only blind spot, and TID mode avoids it entirely by reading the thread.
//
// Prefer TID mode when you have a thread. A search matches text; reading the thread shows you the
// actual outbound message, which is the only thing that proves the question.
// The Gmail client is required LAZILY inside main, not here, so that this file can be required
// by its test on a laptop with no /app/dist. sendAsAli.js does the same for the same reason.
const fs = require('fs');

const HDRS = ['Subject', 'From', 'To', 'Date'];

/** Where a message actually lives. TRASH wins: it is the case a plain search hides. Pure. */
function location(labelIds) {
  const l = labelIds || [];
  if (l.includes('TRASH')) return 'TRASH';
  if (l.includes('SPAM')) return 'SPAM';
  if (l.includes('INBOX')) return 'inbox';
  return 'archive';
}

/** Outbound = carries Gmail's SENT label. Pure. */
function isOutbound(labelIds) {
  return (labelIds || []).includes('SENT');
}

/**
 * The verdict for one thread's messages (already sorted oldest first). Pure, so it is testable
 * and so the rule is readable in one place.
 */
function verdict(msgs) {
  const out = msgs.filter((m) => m.outbound);
  const inb = msgs.filter((m) => !m.outbound);
  if (out.length === 0) return { code: 'NOT ANSWERED', note: 'no outbound message in this thread' };
  const lastOut = out[out.length - 1];
  const lastIn = inb[inb.length - 1];
  if (!lastIn) return { code: 'ANSWERED', note: 'outbound only' };
  if (lastIn.ms > lastOut.ms) {
    return { code: 'ANSWERED, THEY REPLIED AGAIN', note: 'their newest message is after our last one; still owed a response' };
  }
  return { code: 'ANSWERED', note: 'our reply is the newest message' };
}

function headers(payload) {
  return Object.fromEntries(((payload && payload.headers) || []).map((x) => [x.name, x.value]));
}

async function readThread(g, id) {
  const t = await g.users.threads.get({ userId: 'me', id, format: 'metadata', metadataHeaders: HDRS });
  const msgs = ((t.data && t.data.messages) || []).map((m) => {
    const h = headers(m.payload);
    return {
      id: m.id,
      ms: Number(m.internalDate || 0),
      date: h.Date || '',
      from: (h.From || '').replace(/<.*/, '').trim(),
      to: h.To || '',
      subject: h.Subject || '',
      where: location(m.labelIds),
      outbound: isOutbound(m.labelIds),
    };
  }).sort((a, b) => a.ms - b.ms);
  return { id, msgs, verdict: verdict(msgs) };
}

async function search(g, raw) {
  // A query that already names a location is the caller's deliberate scope; anything else is
  // widened, because the unwidened form is the bug this script exists to prevent.
  const scoped = /\b(in|label|is):/i.test(raw);
  const q = scoped ? raw : ('in:anywhere ' + raw).trim();
  const s = await g.users.messages.list({
    userId: 'me', q, maxResults: Number(process.env.MAX || 25), includeSpamTrash: true,
  });
  const rows = [];
  for (const m of (s.data.messages || [])) {
    const d = await g.users.messages.get({ userId: 'me', id: m.id, format: 'metadata', metadataHeaders: HDRS });
    const h = headers(d.data.payload);
    rows.push({
      id: m.id,
      thread: d.data.threadId,
      date: h.Date || '',
      from: (h.From || '').replace(/<.*/, '').trim(),
      to: h.To || '',
      subject: h.Subject || '',
      where: location(d.data.labelIds),
      outbound: isOutbound(d.data.labelIds),
    });
  }
  return { q, scoped, rows };
}

function renderThread(t) {
  const out = ['THREAD ' + t.id + '  (' + t.msgs.length + ' messages)',
    '  VERDICT: ' + t.verdict.code + '  -  ' + t.verdict.note];
  for (const m of t.msgs) {
    out.push('    ' + (m.outbound ? 'OUT' : 'IN ') + ' | ' + m.where.padEnd(7) + ' | '
      + m.date.slice(0, 22).padEnd(22) + ' | ' + (m.outbound ? 'to ' + m.to : 'from ' + m.from).slice(0, 34).padEnd(34)
      + ' | ' + m.subject.slice(0, 50) + ' | ' + m.id);
  }
  return out.join('\n');
}

function renderSearch(s) {
  const head = 'Q=' + s.q + (s.scoped ? '  (caller-scoped)' : '  (widened to in:anywhere)')
    + '  includeSpamTrash=true  (' + s.rows.length + ' hits)';
  const lines = s.rows.map((r) => (r.outbound ? 'OUT' : 'IN ') + ' | ' + r.where.padEnd(7) + ' | '
    + r.date.slice(0, 22).padEnd(22) + ' | ' + (r.outbound ? 'to ' + r.to : 'from ' + r.from).slice(0, 30).padEnd(30)
    + ' | ' + r.subject.slice(0, 52) + ' | thread ' + r.thread);
  const trashed = s.rows.filter((r) => r.where === 'TRASH').length;
  const foot = trashed
    ? '\nNOTE: ' + trashed + ' of these are in TRASH and a default Gmail search would have hidden every one.'
    : '';
  return head + '\n' + lines.join('\n') + foot;
}

module.exports = { location, isOutbound, verdict };

if (process.env.TID || process.env.Q) {
  (async () => {
    const { getColaberryGmailClient } = require('/app/dist/services/inbox/inboxSyncService');
    const g = await getColaberryGmailClient();
    const out = [];
    const tids = String(process.env.TID || '').split(',').map((x) => x.trim()).filter(Boolean);
    for (const id of tids) out.push(renderThread(await readThread(g, id)), '');
    if (process.env.Q) out.push(renderSearch(await search(g, String(process.env.Q).trim())));
    fs.writeSync(1, out.join('\n') + '\n');
    process.exit(0);
  })().catch((e) => { fs.writeSync(2, 'ERR ' + (e.stack || e) + '\n'); process.exit(1); });
}
