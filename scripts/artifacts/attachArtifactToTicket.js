/**
 * Attach artifact PDFs to a Basecamp ticket AND file them in the ticket's canonical folder.
 *
 * Runs ON THE PROD BACKEND, because that is where a live Basecamp token can be minted. Copy the
 * PDFs across first, then `docker exec ... node /tmp/attachArtifactToTicket.js`.
 *
 * ## Why both places
 *
 * A PDF attached only to a comment is buried the moment three more comments land on the ticket. A
 * PDF filed only in Docs & Files is never seen, because nobody browses folders. Ali's rule is both:
 * the artifact goes in the numbered folder AND on the ticket itself.
 *
 * ## Order
 *
 * The visual is posted BEFORE the document. A reader who opens one page understands the shape of
 * the problem; a reader who opens fourteen pages understands only that there is a document.
 *
 * Content is kept ASCII-only. Basecamp comments survive it and the route here has mangled UTF-8
 * before.
 *
 * Usage:
 *   SPEC=/tmp/af23-attach.json node /tmp/attachArtifactToTicket.js
 *
 * The spec is { ticketId, folderTitle, posts: [{ file, filename, caption, comment }] }.
 */
const fs = require('fs');

// Did a comment's attachment actually resolve? The ONE place that answers it; cb-artifact-tools.js
// imports it from here. POST /comments.json returns 201 either way. Read back, a live attachment is
// expanded into <figure><img previewable="true">; a dead one (most often an sgid already spent on
// another upload) renders U+2612 instead. Kept IN this file on purpose: closeout.js and the docs copy
// this script ALONE into the container's /tmp, so it must not require a sibling module (PF3.2, a
// require of ../lib broke closeout on 2026-12-22; a test now pins it).
const BROKEN_GLYPH = '\u2612';
function attachmentRendering(content) {
  const body = String(content || '');
  return { rendered: /previewable="true"/.test(body) && body.includes('<figure>'), broken: body.includes(BROKEN_GLYPH) };
}

const ACCOUNT = '3945211';
const API = `https://3.basecampapi.com/${ACCOUNT}`;
// Generic client name: no personal address in requests to an outside service (privacy rule).
const UA = 'Colaberry AI Ops';
const BUCKET = Number(process.env.BUCKET || 7463955);
const LIST = Number(process.env.LIST || 10406233777);
const PARENT_VAULT = Number(process.env.PARENT_VAULT || 10406233371);
const DRY = process.env.DRY === '1';
const ALI_PERSON_ID = 17454835;
/** Post an artifact whose filename is already on the ticket, because its CONTENT has been
 *  refreshed. Off by default so an accidental re-run stays a no-op. Trash the superseded vault
 *  upload first, or the folder keeps serving the old bytes under the same name. */
const ALLOW_REPOST = process.env.ALLOW_REPOST === '1';
/** Every Basecamp call is bounded (loop T33, carried from T05): a hung connection rejects with a TimeoutError instead of
 *  holding the run (and the prod container exec) open forever. No retry here: a failed post is re-run by hand, and the
 *  filename check above makes a re-run a no-op for what already landed. */
const TIMEOUT_MS = Number(process.env.BC_TIMEOUT_MS || 30000);
const timedFetch = (url, opts, ms = TIMEOUT_MS) => fetch(url, { ...opts, signal: AbortSignal.timeout(ms) });

let TOKEN = null;
async function tok() {
  if (!TOKEN) {
    TOKEN = await require('/app/dist/services/ops/basecampToken.js').refreshBcToken();
  }
  return TOKEN;
}

async function api(method, p, body) {
  if (DRY && method !== 'GET') { console.log(`  [DRY] ${method} ${p.split('?')[0]}`); return { id: 'DRY' }; }
  const r = await timedFetch(API + p, {
    method,
    headers: {
      Authorization: `Bearer ${await tok()}`, 'User-Agent': UA, 'Content-Type': 'application/json',
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!r.ok) throw new Error(`${method} ${p} -> ${r.status} ${(await r.text()).slice(0, 200)}`);
  return r.status === 204 ? {} : r.json();
}

async function listAll(p) {
  const out = [];
  for (let i = 1; i <= 30; i++) {
    const j = await api('GET', `${p}${p.includes('?') ? '&' : '?'}page=${i}`);
    if (!Array.isArray(j) || !j.length) break;
    out.push(...j);
  }
  return out;
}

/**
 * Register the bytes with Basecamp and get an `attachable_sgid`.
 *
 * AN SGID CAN BE CONSUMED EXACTLY ONCE. Call this separately for every place the file is going.
 *
 * The first run of this tool uploaded once and used the same sgid for the vault upload AND for
 * the comment's `<bc-attachment>`. Every POST returned 201, the files all landed in Docs & Files,
 * and all fourteen comments rendered as a single broken-attachment glyph with no preview. Ali's
 * report was "i don't see any pictures pdf's visuals diagrams something".
 *
 * Proved by running both arms against a real ticket rather than reasoning about it, because the
 * first hypothesis -- that the `<bc-attachment>` needed a wrapping `<div>` -- was WRONG, and a
 * probe of only the suspected-good case would have appeared to confirm it:
 *
 *     ARM A  one sgid, spent on a vault upload, then reused in a comment   preview NO,  glyph YES
 *     ARM B  two uploads, one sgid for the vault and one for the comment   preview YES, glyph no
 *
 * The 201 is the trap. Nothing in the response says the sgid was already spent.
 */
async function uploadBlob(filePath, filename) {
  if (DRY) { console.log(`  [DRY] upload ${filename}`); return 'DRY-SGID'; }
  const buf = fs.readFileSync(filePath);
  const r = await timedFetch(`${API.replace(`/${ACCOUNT}`, `/${ACCOUNT}`)}/attachments.json`
    + `?name=${encodeURIComponent(filename)}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${await tok()}`, 'User-Agent': UA, 'Content-Type': 'application/pdf',
    },
    body: buf,
  });
  if (!r.ok) throw new Error(`UPLOAD ${filename} -> ${r.status} ${(await r.text()).slice(0, 200)}`);
  const j = await r.json();
  if (!j.attachable_sgid) throw new Error(`no attachable_sgid returned for ${filename}`);
  return j.attachable_sgid;
}

/**
 * Every to-do in the list (or in each of its groups), OPEN AND COMPLETED.
 *
 * Basecamp's `todos.json` lists only open to-dos; completed ones are a separate listing behind
 * `?completed=true`. Before this, a ticket that was already closed could not be resolved by code,
 * so attaching its close-out artifacts failed with "matched 0 tickets" (the Career Prep PDF
 * backfill on 2026-11-17 had to patch a throwaway copy). A to-do id seen in both listings counts once.
 *
 * The list itself is always read too, not only its groups: a to-do added straight onto a grouped list (EI2.1 on the
 * SYNAPSE E-Intake list, 2026-12-04) sits outside every group and otherwise "matched 0 tickets".
 */
async function listTicketTodos(list = listAll) {
  const groups = await list(`/buckets/${BUCKET}/todolists/${LIST}/groups.json`);
  const byId = new Map();
  for (const g of [{ id: LIST }, ...groups]) {
    for (const q of ['', '?completed=true']) {
      for (const t of await list(`/buckets/${BUCKET}/todolists/${g.id}/todos.json${q}`)) byId.set(t.id, t);
    }
  }
  return [...byId.values()];
}

/**
 * Resolve the ticket by its AF code and REFUSE if it disagrees with the id in the spec.
 *
 * This exists because the first backfill run carried six ticket ids written from memory and ALL
 * SIX were wrong — every artifact would have been attached to somebody else's ticket, and the
 * upload would have succeeded, because an id is an id. A code like "AF3.2" is checkable against
 * the list; a nine-digit number is not checkable against anything.
 *
 * Exactly one match is required. Zero means the code is wrong; two means the titles are ambiguous
 * and a human should say which.
 */
async function resolveTicket(spec, list = listAll) {
  // A ticket outside the Agent Factory list has no `AF3.2`-style code to resolve against, so the
  // id would go unchecked -- the exact hole that sent six artifacts to strangers' tickets. The
  // substitute is an assertion the spec author can actually verify by eye: a distinctive phrase
  // from the title. Cheap to write, and it fails loudly when an id is stale.
  if (!spec.ticketCode && spec.ticketTitleContains) {
    const t = await api('GET', `/buckets/${BUCKET}/todos/${spec.ticketId}.json`);
    if (!String(t.title || '').includes(spec.ticketTitleContains)) {
      throw new Error(
        `ticket ${spec.ticketId} is titled ${JSON.stringify(t.title)}, which does not contain `
        + `${JSON.stringify(spec.ticketTitleContains)}. Refusing to attach to the wrong ticket.`,
      );
    }
    console.log(`ticket ${spec.ticketId} verified: ${JSON.stringify(t.title)}`);
    return spec.ticketId;
  }
  if (!spec.ticketCode) return spec.ticketId;
  const todos = await listTicketTodos(list);
  const hits = todos.filter((t) => String(t.title).startsWith(`${spec.ticketCode} `));
  if (hits.length !== 1) {
    throw new Error(`${spec.ticketCode} matched ${hits.length} tickets, expected exactly 1`);
  }
  if (spec.ticketId && spec.ticketId !== hits[0].id) {
    throw new Error(
      `${spec.ticketCode} resolves to ${hits[0].id} but the spec says ${spec.ticketId}. `
      + 'Refusing to attach: one of the two is pointing at the wrong ticket.',
    );
  }
  return hits[0].id;
}

/** Identity by Basecamp person id (Ali = 17454835), not by email address. Refuses anything else, including no profile. */
function assertActingAsAli(me) {
  if (!me || me.id !== ALI_PERSON_ID) throw new Error('not acting as Ali');
}

async function main() {
  const spec = JSON.parse(fs.readFileSync(process.env.SPEC, 'utf8'));
  const me = await api('GET', '/my/profile.json');
  assertActingAsAli(me);
  spec.ticketId = await resolveTicket(spec);

  const folders = await listAll(`/buckets/${BUCKET}/vaults/${PARENT_VAULT}/vaults.json`);
  const folder = folders.find((f) => f.title === spec.folderTitle);
  if (!folder) {
    throw new Error(`folder not found: ${spec.folderTitle} (looked under vault `
      + `${PARENT_VAULT} in bucket ${BUCKET}; saw: `
      + `${folders.map((f) => f.title).join(', ') || 'none'})`);
  }

  const existingComments = await listAll(
    `/buckets/${BUCKET}/recordings/${spec.ticketId}/comments.json`,
  );
  const alreadyFiled = await listAll(`/buckets/${BUCKET}/vaults/${folder.id}/uploads.json`);

  for (const post of spec.posts) {
    if (!fs.existsSync(post.file)) throw new Error(`missing file: ${post.file}`);
    const bytes = fs.statSync(post.file).size;

    // Idempotency: re-running the same spec must not post the artifact twice. The guard is the
    // FILENAME appearing in any existing comment, which is right for a re-run and wrong for a
    // deliberate refresh -- a ticket whose state has moved on needs the same filename posted
    // again with new bytes, and before ALLOW_REPOST there was no way to say so. Trashing the old
    // vault upload is not enough on its own, because this check reads the ticket, not the folder.
    if (!ALLOW_REPOST && existingComments.some((c) => (c.content || '').includes(post.filename))) {
      console.log(`${post.filename}: already on the ticket, skipped (ALLOW_REPOST=1 to refresh it)`);
      continue;
    }
    if (ALLOW_REPOST && existingComments.some((c) => (c.content || '').includes(post.filename))) {
      console.log(`${post.filename}: already on the ticket -- REPOSTING with new bytes`);
    }

    // File it in the numbered folder, unless an upload of that name is already there.
    // This consumes its OWN sgid; the comment gets a second one below.
    let vaultUrl = null;
    const dupe = alreadyFiled.find((u) => u.filename === post.filename
      || u.title === post.filename);
    if (dupe) {
      vaultUrl = dupe.app_url;
      console.log(`  (already in ${spec.folderTitle}, reusing link)`);
    } else {
      const up = await api('POST', `/buckets/${BUCKET}/vaults/${folder.id}/uploads.json`, {
        attachable_sgid: await uploadBlob(post.file, post.filename),
        base_name: post.filename.replace(/\.pdf$/i, ''),
        description: post.caption,
      });
      vaultUrl = up.app_url || null;
    }

    // A SECOND upload of the same bytes, for the comment. Not a duplicate by accident: an sgid
    // is single-use, so sharing one between the vault and the comment is what produced fourteen
    // broken-attachment glyphs. Basecamp de-duplicates the underlying blob, so this costs a
    // request rather than storage.
    const commentSgid = await uploadBlob(post.file, post.filename);

    const filedLine = vaultUrl
      ? `<div style="font-size:12px;color:#475569"><strong>Filed in ${spec.folderTitle}:</strong> `
        + `<a href="${vaultUrl}">${post.filename}</a></div>`
      : '';
    // Wrapped in its own <div> to match the format the reference ticket uses. This is NOT what
    // fixed the broken previews — see `uploadBlob` — but it is the shape Basecamp's own editor
    // produces, so it is the shape worth matching.
    const content = `${post.comment}<div><br></div>`
      + `<div><bc-attachment sgid="${commentSgid}" `
      + `caption="${post.caption.replace(/"/g, '&quot;')}"></bc-attachment></div>`
      + `<div><br></div>${filedLine}`;

    const posted = await api('POST', `/buckets/${BUCKET}/recordings/${spec.ticketId}/comments.json`,
      { content });

    // READ IT BACK. The POST returns 201 whether or not the attachment resolved, which is how
    // fourteen broken previews shipped looking like fourteen successes. Basecamp expands a live
    // attachment server-side into <figure><img previewable="true">, so the stored content is the
    // only honest answer to "did a human get a picture".
    let preview = 'not checked (dry run)';
    if (!DRY) {
      const back = await api('GET', `/buckets/${BUCKET}/comments/${posted.id}.json`);
      const { rendered, broken } = attachmentRendering(back.content);
      preview = rendered ? 'preview OK' : `PREVIEW FAILED${broken ? ' (broken glyph)' : ''}`;
      if (!rendered) {
        throw new Error(
          `${post.filename} posted but its preview did not render. The comment is on the ticket `
          + 'and shows a broken attachment. Fix before continuing rather than posting the rest.',
        );
      }
    }
    console.log(`${post.filename}: attached (${(bytes / 1024).toFixed(0)} KB) ${preview} `
      + `-> ${posted.app_url || '(dry)'}`);
  }

  console.log(`\nhttps://app.basecamp.com/${ACCOUNT}/buckets/${BUCKET}/todos/${spec.ticketId}`);
}

// Run only as a script; `require` (the tests) gets the resolvers without touching Basecamp.
if (require.main === module) main().catch((e) => { console.error('FAILED: ' + e.message); process.exit(1); });

module.exports = { listTicketTodos, resolveTicket, assertActingAsAli, ALI_PERSON_ID, timedFetch, TIMEOUT_MS, attachmentRendering, BROKEN_GLYPH };
