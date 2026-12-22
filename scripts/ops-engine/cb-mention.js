'use strict';
// When does a Basecamp comment ask CB System to act, and when may CB close a to-do it did not
// create? (PF3.2, 2026-12-22.)
//
// The old rule woke CB on the letters "CB" anywhere in a comment. Automated comments posted
// in Ali's voice say "Filed in CB Artifacts: ..." and "CB will escalate to Ali at 5 days", so
// CB answered them and, four times between 2026-11-19 and 2026-12-15, completed someone
// else's to-do that nobody had asked it to close. The rule now:
//   1. A real @mention wakes CB: the mention attachment Basecamp inserts carries an sgid that
//      names Person 37708014.
//   2. Plain text wakes CB only when the comment is ADDRESSED to it: it opens with "CB" or
//      "CB System", optionally after a one-word greeting ("Hey CB, ..."), or it types "@CB"
//      anywhere (an explicit @ is intent, even when Basecamp did not turn it into a mention).
//   3. CB may always complete a to-do it created. A to-do anyone else created it completes
//      only when the comment that woke it explicitly asks for the close.
// One copy of this rule serves the live dispatcher, the replay tool and the missed-mention
// scanner, so they can no longer drift apart.

const CB_SYSTEM_ID = 37708014;
const CB_PERSON_GID = `gid://bc3/Person/${CB_SYSTEM_ID}`;
const CB_SGID_MARKER = `/Person/${CB_SYSTEM_ID}`;
const MENTION_ATTACHMENT_RE = /<bc-attachment\b[^>]*vnd\.basecamp\.mention[^>]*>/gi;
const GREETING = '(?:hi|hey|hello|ok|okay|thanks|thank you|yo|hiya)';
// The name must end the word: "CB-accessible", "cb-platforms.png" and "CBC" are not CB.
const NAME_END = '(?![\\w-]|\\.\\w)';
const ADDRESSED_RE = new RegExp(`^(?:${GREETING}[\\s,!.:-]+)?@?(?:CB System|CB Sys|CB)${NAME_END}`, 'i');
const TYPED_AT_RE = new RegExp(`(?:^|[^\\w@])@(?:CB System|CB Sys|CB)${NAME_END}`, 'i');

function toPlainText(html) {
  return String(html || '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();
}

function sgidNamesCb(sgid) {
  try {
    return Buffer.from(String(sgid).split('--')[0], 'base64').toString('latin1').includes(CB_PERSON_GID);
  } catch (_e) {
    return false;
  }
}

/** A real Basecamp @mention of CB System, not the letters "CB" typed as text. */
function isRealCbMention(html) {
  const body = String(html || '');
  for (const tag of body.match(MENTION_ATTACHMENT_RE) || []) {
    if (tag.includes(CB_SGID_MARKER)) return true;
    const sgid = (tag.match(/\bsgid="([^"]+)"/) || [])[1];
    if (sgid && sgidNamesCb(sgid)) return true;
  }
  return false;
}

/** Plain text addressed to CB: opens "CB, ..." / "Hey CB ...", or types "@CB" anywhere. */
function isAddressedToCb(html) {
  const text = toPlainText(html);
  return ADDRESSED_RE.test(text) || TYPED_AT_RE.test(text);
}

/** Does this comment ask CB System to act? */
function isCBMention(html) {
  if (!html) return false;
  return isRealCbMention(html) || isAddressedToCb(html);
}

// Close requests that name what to close: "close this", "complete the task", "mark it done",
// "check this off", "I am closing this ticket", "this can be closed", "ok to close". A bare "complete" is not enough ("the build is complete"),
// and a statement about the future ("CB will close it", "I'll complete this") is not a request,
// so the verb must not follow will/'ll/would/to.
const OBJECT = '(?:it|this|that|this one|the (?:task|todo|to-do|ticket|item))';
const CLOSE_RE = new RegExp(
  `(?<!\\bwill |'ll |\\bwould |\\bto )\\b(?:close|complete) ${OBJECT}\\b` +
  `|\\bmark ${OBJECT} (?:as )?(?:done|complete|completed|closed)\\b` +
  `|\\bcheck ${OBJECT} off\\b` +
  // The requester saying they are closing it, or that it may be closed (Taiwo, 2026-12-10).
  `|\\b(?:am|are|'m|'re) closing ${OBJECT}\\b` +
  `|\\b(?:can|should|may) be (?:closed|marked (?:as )?(?:done|complete))\\b` +
  `|\\b(?:ok|okay|safe|fine|good) to close\\b`,
  'i'
);

/** Does the comment explicitly ask for the to-do to be closed? */
function asksToClose(html) {
  return CLOSE_RE.test(toPlainText(html));
}

/**
 * May CB complete this to-do? Always when CB created it; otherwise only when the comment that
 * woke CB explicitly asks for the close. Returns { ok, reason }.
 */
function closePermission({ todoCreatorId, triggerHtml }) {
  if (Number(todoCreatorId) === CB_SYSTEM_ID) return { ok: true, reason: 'created_by_cb' };
  if (asksToClose(triggerHtml)) return { ok: true, reason: 'explicit_close_request' };
  return { ok: false, reason: 'not_created_by_cb_and_no_close_request' };
}

module.exports = { isCBMention, isRealCbMention, isAddressedToCb, asksToClose, closePermission, toPlainText, CB_SYSTEM_ID, CB_SGID_MARKER };
