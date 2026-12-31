// sendAsAli.js: the ONLY way this tab sends mail as Ali. Real client signature (HTML + inline QR code), plain-text
// fallback, hard guards: the body is PLAIN TEXT (no HTML, ever), no dashes in the body, no sign-off/name at the end,
// signature exactly once, Ali always BCC'd.
// Input JSON on env SEND_JSON: { to, cc?, bcc?, subject, body, inReplyToMsgId?, attachments?: [{filename, path}], dry?: true }
// The kit (ali_signature.html + ali_signature_qr.png) must be at /tmp/ali-signature inside the container.
// 29 Dec 2026: the signature became a short card. The logo, the company line, the two description lines and both
// call-to-action buttons came out; a QR code that opens Ali's digital card (https://enterprise.colaberry.ai/ali?s=sig,
// attributed to the "Email signature" lead source) replaced them, because the card page covers those paths.
//
// C122 (11 Nov 2026): a session sent Jackie a body written in HTML. This script escapes the body (it is text), so the
// email arrived showing literal <p> tags, and the link-maker wrapped a URL that was already inside <a href="..."> a
// second time, garbling it. Ali: "We need to make sure you can't send out html like this. EVER". So a body containing
// HTML tags or HTML entities is now refused, in dry runs and live, before anything is built, and the finished email
// is checked again before it can go out.
//
// The guards are pure and exported so they are tested (sendAsAli.test.js, `node --test`); the send itself runs only when
// SEND_JSON is set, which is how send.sh invokes this file.
const fs = require('fs');

const KIT = '/tmp/ali-signature';
/**
 * The signature this build of the sender is meant to use, as a sha256 of ali_signature.html with
 * line endings normalised to LF.
 *
 * WHY. The kit that actually sends lives at /root/ali-signature on the prod host and is copied up
 * by hand; it does not move with a merge or a deploy. On 2026-12-05 the host was found still
 * signing Ali "AI Systems Architect", a title retired on 2026-11-17. It had been wrong for three
 * weeks and was noticed by eye, not by a check. The failure that catches is the PARTIAL copy: this
 * file updated and the signature beside it not, or the reverse. Those two now cannot disagree
 * without the send stopping and saying so.
 *
 * It cannot catch a host where EVERY file is equally old, because nothing on the host knows what
 * the repo says. verifyKit.sh is the half that catches that, by comparing from the repo side.
 */
const EXPECTED_SIG_SHA256 = 'b065418531e097ea8f8341434b121eeaff62830427a4d317fb247f121fcd0986';
const sigFingerprint = (html) => require('crypto').createHash('sha256').update(String(html).replace(/\r\n/g, '\n'), 'utf8').digest('hex');
// The text half of multipart/alternative. It mirrors ali_signature.html line for line, because a reader whose client
// shows the text part must see the same person, the same promise and the same card, not an older signature.
// 9 Dec 2026: rebranded with the HTML block. The postal address came out on Ali's instruction; this path is his 1:1
// and staff mail. The campaign senders keep theirs, because commercial mail needs it under CAN-SPAM.
// 29 Dec 2026: the short card. The QR code's target is the last line, so a text-only reader still reaches the card.
const PLAIN_SIG = ['Ali Muwwakkil', 'Managing Director | Forward Deployed AI Engineer', 'We Build AI Systems. We Build AI Talent.', 'ali@colaberry.com  |  enterprise.colaberry.ai', 'My card: https://enterprise.colaberry.ai/ali?s=sig'].join('\n');
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
// 4 Dec 2026 (Ali: "You are sending out fake links. Prevent that from happening"). Two faults, both fixed here:
//  1. Sentence punctuation after a URL became part of the link: "...open-house." pointed at /open-house. (a dead page).
//     Trailing . , ; : ! ? ) ] } ' " now stay outside the link.
//  2. No X-MC-Track header, so Mandrill rewrote every href to an http://track.colaberry.com redirect: the reader saw one
//     address and the click went to another, which is exactly what a phishing link looks like. Sends now set
//     X-MC-Track: none (MAIL_HEADERS), and renderedGuards refuses any link whose target is not the text shown.
const TRAILING_PUNCT = /[.,;:!?)\]}'"]+$/;
const linkify = (s) => s.replace(/https?:\/\/[^\s<]+/g, (raw) => {
  const tail = (raw.match(TRAILING_PUNCT) || [''])[0];
  const u = raw.slice(0, raw.length - tail.length);
  return `<a href="${u}" style="color:#3a8fb5;text-decoration:none;">${u}</a>${tail}`;
});
/** Mandrill: no open or click tracking, so every link reaches the reader exactly as written. */
const MAIL_HEADERS = { 'X-MC-Track': 'none' };

// Real HTML tag names only, so plain text such as "x < 5" or an address written as <someone@example.com> is not refused.
const HTML_TAG = /<\s*\/?\s*(p|a|br|div|span|b|i|u|s|strong|em|small|font|ul|ol|li|table|thead|tbody|tr|td|th|h[1-6]|img|hr|blockquote|pre|code|section|header|footer|html|head|body|style|script|meta|link|center|sup|sub)\b[^<>]*>/i;
const HTML_ENTITY = /&(?:[a-z][a-z0-9]{1,7}|#\d{1,6}|#x[0-9a-f]{1,6});/i;

/** Reasons a body cannot be sent, or [] when it is fine. Pure. */
function bodyGuards(body, j = {}) {
  const fails = [];
  const tag = body.match(HTML_TAG);
  if (tag) {
    fails.push(`body contains HTML (${tag[0].slice(0, 40)}). The body must be PLAIN TEXT: write paragraphs separated by a blank line, and paste links as bare URLs (they are linked automatically). This script adds the HTML itself.`);
  }
  const ent = body.match(HTML_ENTITY);
  if (ent) fails.push(`body contains an HTML entity (${ent[0]}). Write the character itself: & ' " < >`);
  if (/[—–]/.test(body)) fails.push('body contains an em or en dash');
  if (/\n\s*(best|thanks|thank you|regards|sincerely|cheers|warmly)[,.!]?\s*(\n\s*ali[\s.!]*)?$/i.test(body)) fails.push('body ends with a sign-off');
  if (/\n\s*ali( muwwakkil)?\s*[.!]?\s*$/i.test(body)) fails.push('body ends with the name');
  if (/Managing Director/i.test(body)) fails.push('body already contains a signature');
  if (!j.to || !j.subject) fails.push('to and subject are required');
  return fails;
}

/** The HTML for the message body (before the signature). Pure. */
function renderBody(body) {
  return body.split(/\n{2,}/).map((p) => `<p style="margin:0 0 12px 0;">${linkify(esc(p)).replace(/\n/g, '<br>')}</p>`).join('');
}

/**
 * Second lock, on the FINISHED body HTML: nothing that reads as escaped markup, and every link well formed. If the
 * first check ever has a gap, this one stops the email instead of letting a reader see raw tags. Pure.
 */
function renderedGuards(bodyHtml) {
  const fails = [];
  if (/&lt;\s*\/?\s*[a-z]/i.test(bodyHtml)) fails.push('the rendered email would show raw HTML tags to the reader');
  if (/&amp;(?:[a-z]+|#\d+);/i.test(bodyHtml)) fails.push('the rendered email would show a raw HTML entity to the reader');
  const opens = (bodyHtml.match(/<a\s/gi) || []).length;
  const closes = (bodyHtml.match(/<\/a>/gi) || []).length;
  if (opens !== closes) fails.push(`the rendered email has ${opens} links opened but ${closes} closed`);
  for (const m of bodyHtml.matchAll(/href="([^"]*)"/gi)) {
    if (/[<>\s]/.test(m[1]) || /&quot;|&lt;|&gt;/.test(m[1])) { fails.push(`a link is malformed: ${m[1].slice(0, 60)}`); break; }
  }
  // A link must go exactly where it says it goes, and never end in sentence punctuation.
  for (const m of bodyHtml.matchAll(/<a\s[^>]*href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/gi)) {
    const shown = m[2].replace(/<[^>]+>/g, '').trim();
    if (shown !== m[1]) fails.push(`a link shows ${shown.slice(0, 60)} but points somewhere else`);
    if (TRAILING_PUNCT.test(m[1])) fails.push(`a link ends in punctuation and would not open: ${m[1].slice(0, 60)}`);
    if (/track\.colaberry\.com|mandrillapp\.com\/track/i.test(m[1])) fails.push('a link points at a click tracker');
  }
  return fails;
}

// Gmail files a message Ali sends to himself (his own bcc) under Sent only, so the copy never reaches
// his inbox. He wants every copy of mail sent as him IN the inbox (Ali, 2026-12-31: "bcc should be in
// my inbox if it's coming from me"). After a send, find the delivered copy by its Message-ID and add
// INBOX. Bounded wait for Mandrill to deliver; never fails the send, which has already happened, and
// says what it did in the output line.
async function bccCopyToInbox(messageId, gmail, { attempts = 12, waitMs = 5000 } = {}) {
  const bare = String(messageId || '').replace(/^<|>$/g, '');
  if (!bare) return { inbox: 'no_message_id' };
  for (let i = 0; i < attempts; i++) {
    const r = await gmail.users.messages.list({ userId: 'me', q: 'rfc822msgid:' + bare });
    const ids = ((r.data && r.data.messages) || []).map((m) => m.id);
    if (ids.length) {
      for (const id of ids) await gmail.users.messages.modify({ userId: 'me', id, requestBody: { addLabelIds: ['INBOX'] } });
      return { inbox: 'added', ids };
    }
    if (i < attempts - 1) await new Promise((res) => setTimeout(res, waitMs));
  }
  return { inbox: 'not_found', waited_s: Math.round((attempts - 1) * waitMs / 1000) };
}

async function main() {
  const j = JSON.parse(process.env.SEND_JSON);
  const body = String(j.body || '').replace(/\r/g, '').trim();
  const fails = bodyGuards(body, j);
  if (fails.length) { console.log(JSON.stringify({ error: 'guard', fails })); process.exit(1); }
  const sigHtml = fs.readFileSync(`${KIT}/ali_signature.html`, 'utf8');
  const sigSha = sigFingerprint(sigHtml);
  if (sigSha !== EXPECTED_SIG_SHA256) {
    console.log(JSON.stringify({
      error: 'the signature on this host is not the one this sender expects',
      expected: EXPECTED_SIG_SHA256.slice(0, 16), found: sigSha.slice(0, 16),
      fix: 'copy .claude/skills/inbox-zero/{assets/ali_signature.html,assets/ali_signature_qr.png,scripts/sendAsAli.js} to /root/ali-signature together, then retry',
    }));
    process.exit(1);
  }
  const cid = (sigHtml.match(/cid:([^"']+)/) || [])[1];
  const paragraphs = renderBody(body);
  const rendered = renderedGuards(paragraphs);
  if (rendered.length) { console.log(JSON.stringify({ error: 'guard', fails: rendered })); process.exit(1); }
  const html = `<div style="font-family:Arial,sans-serif;font-size:14px;color:#111;">${paragraphs}<div style="height:16px;"></div>${sigHtml}</div>`;
  const text = `${body}\n\n${PLAIN_SIG}`;
  if ((html.match(/Managing Director/g) || []).length !== 1 || (text.match(/Managing Director/g) || []).length !== 1) { console.log(JSON.stringify({ error: 'signature count is not exactly one' })); process.exit(1); }
  let headers = {};
  if (j.inReplyToMsgId) {
    const { getColaberryGmailClient } = require('/app/dist/services/inbox/inboxSyncService');
    const g = getColaberryGmailClient();
    const o = await g.users.messages.get({ userId: 'me', id: j.inReplyToMsgId, format: 'metadata', metadataHeaders: ['Message-ID', 'References'] });
    const h = {}; for (const x of o.data.payload.headers || []) h[x.name.toLowerCase()] = x.value;
    headers = { inReplyTo: h['message-id'], references: [h.references, h['message-id']].filter(Boolean).join(' ') };
  }
  const attachments = [{ filename: 'ali-card-qr.png', path: `${KIT}/ali_signature_qr.png`, cid, contentDisposition: 'inline' }, ...(j.attachments || []).map((a) => ({ filename: a.filename, path: a.path }))];
  const bcc = [j.bcc, 'ali@colaberry.com'].filter(Boolean).join(', ');
  const links = [...paragraphs.matchAll(/href="([^"]*)"/gi)].map((m) => m[1]);
  const summary = { to: j.to, cc: j.cc || null, bcc, subject: j.subject, threaded: !!headers.inReplyTo, click_tracking: 'off', links, html_signature: /alt="Scan for Ali's card"/.test(html), signature_sha: sigSha.slice(0, 16), signature_title: (sigHtml.match(/Managing Director[^<]*/) || [''])[0], qr_cid: cid, attachments: attachments.slice(1).map((a) => a.filename) };
  if (j.dry) { console.log(JSON.stringify({ dry: true, ...summary })); console.log('\n' + text); process.exit(0); }
  const nodemailer = require('nodemailer');
  const t = nodemailer.createTransport({ host: 'smtp.mandrillapp.com', port: 587, secure: false, auth: { user: 'apikey', pass: process.env.MANDRILL_API_KEY } });
  const info = await t.sendMail({ from: '"Ali Muwwakkil" <ali@colaberry.com>', to: j.to, cc: j.cc, bcc, subject: j.subject, text, html, attachments, headers: MAIL_HEADERS, ...headers });
  let inbox;
  try {
    const { getColaberryGmailClient } = require('/app/dist/services/inbox/inboxSyncService');
    inbox = await bccCopyToInbox(info.messageId, await getColaberryGmailClient());
  } catch (e) {
    inbox = { inbox: 'failed', error: String(e && e.message).slice(0, 120) };
  }
  console.log(JSON.stringify({ sent: true, accepted: info.accepted, rejected: info.rejected, response: String(info.response).slice(0, 40), ...summary, ...inbox }));
  process.exit(0);
}

module.exports = { bccCopyToInbox, bodyGuards, renderBody, renderedGuards, MAIL_HEADERS, PLAIN_SIG, EXPECTED_SIG_SHA256, sigFingerprint };

if (process.env.SEND_JSON) {
  main().catch((e) => { console.log(JSON.stringify({ error: e.message.slice(0, 300) })); process.exit(1); });
}
