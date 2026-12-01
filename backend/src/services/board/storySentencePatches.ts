/**
 * TB3.1/TB3.2 (CC-20261130-u0st): bring the wording of story rows that ALREADY exist in line with the generators.
 *
 * Why not the existing republish: the board reconciler refuses to replace prose that the new plan does not contain
 * (`would_discard_edits`), which is right for hand-edited text and means a reworded sentence never lands. So this is a
 * sentence-level patch instead: each patch finds the OLD generator sentence, exactly, and swaps in the NEW one. A row
 * whose sentence somebody edited by hand no longer matches and is left alone (reported). Story ids, verified_at,
 * due_on, blocked_by and position are never touched; only the one text column a patch names.
 *
 * Idempotent: a patched row no longer contains the old sentence, so a second run changes nothing. Pure here; the
 * script (scripts/rewordBoardStories.ts) reads, snapshots, writes and restores.
 */
export type PatchColumn = 'narrative' | 'build';

export interface SentencePatch {
  id: string;
  column: PatchColumn;
  /** A plain substring for the SQL pre-filter (ILIKE), so only candidate rows are read. */
  anchor: string;
  /** Applies the patch; returns the text unchanged when the old sentence is absent or the new one is already there. */
  apply(text: string): string;
  /** True when the text already carries this patch's new wording (so it is done, not hand-edited). */
  done(text: string): boolean;
}

const L3_OLD = /\*\*How to file it\.\*\* Open the Change Requests page in the admin and file one against `([^`]+)`, the domain you own\. It posts to `POST \/api\/admin\/agent-domain-change-requests-mine`\. (.+?) or an admin decides it at `POST \/api\/admin\/agent-domain-change-requests\/:id\/decide`\. You cannot decide your own\./;

const l3New = (domain: string, owner: string) =>
  '**How to file it.** From your Tab Board: the Enterprise tab, **Ask for a tool or a change**. '
  + 'Claude drafts it from one sentence and you check it before it is filed. (The Change Requests '
  + `page in the admin files the same request.) It is filed against \`${domain}\`, the domain `
  + 'you own, through `POST /api/admin/agent-domain-change-requests-mine`. '
  + 'Ali or Kes decide it (`POST /api/admin/agent-domain-change-requests/:id/decide`, or the same verb from '
  + 'their board); only they grant tools, and you cannot decide your own. If it is sent back, '
  + '**View request** on the board shows which field is missing: answer it there. '
  + `(${owner} owns the domain and sees it too.)`;

/** Swap one exact sentence for another, once. */
const swap = (id: string, column: PatchColumn, oldText: string, newText: string): SentencePatch => ({
  id, column, anchor: oldText.slice(0, 60),
  apply: (t) => (t.includes(oldText) && !t.includes(newText) ? t.replace(oldText, () => newText) : t),
  done: (t) => t.includes(newText),
});

/** Insert a paragraph after an anchor sentence, once. */
const after = (id: string, column: PatchColumn, anchorText: string, paragraph: string): SentencePatch => ({
  id, column, anchor: anchorText.slice(0, 60),
  apply: (t) => (t.includes(anchorText) && !t.includes(paragraph) ? t.replace(anchorText, () => `${anchorText}\n\n${paragraph}`) : t),
  done: (t) => t.includes(paragraph),
});

export const SENTENCE_PATCHES: readonly SentencePatch[] = [
  {
    id: 'L3-how-to-file', column: 'narrative', anchor: 'Open the Change Requests page in the admin and file one against',
    apply: (t) => t.replace(L3_OLD, (_m, domain: string, owner: string) => l3New(domain, owner)),
    done: (t) => t.includes('**How to file it.** From your Tab Board'),
  },
  swap('tool-requested-meaning', 'narrative',
    'The request is filed and sitting with Ali. Nothing here is yours to move.',
    'The request is filed and sitting with Ali and Kes; their answer shows on your Tab Board. Nothing here is yours to move.'),
  after('L0-scope-sheet-file', 'narrative',
    'rather than inventing a metric that happens to be available.',
    'When it is written, file it from your Tab Board (Enterprise tab, **Ask for a tool or a change**) '
    + 'so the hand-off is recorded on the request instead of in an email.'),
  after('L0-screen-file', 'narrative',
    'something should exist, and most of this already does.',
    'File it from your Tab Board (Enterprise tab, **Ask for a tool or a change**, as a change) and put '
    + 'the request id in your 20-what-is-missing.md. **View request** shows where it stands.'),
  swap('P4-needs-loop', 'build',
    'Route each open need to Sharath (via the collection form) or Ali. When an answer returns, resolve the need and update the section.',
    'Answer the needs you can from your Tab Board (Enterprise tab, Answer a need). Needs routed to Sharath reach him as one collection form from the board, and his answers come back into Needs you, so you never re-type them; anything only Ali or Kes can give is answered from the need itself, never by personal email. When an answer returns, resolve the need and update the section.'),
  swap('P6-signoff', 'build',
    'Record who signed off. Any failure returns to P5.',
    'Record who signed off, with the document\'s accept / request changes. Any failure returns to P5.'),
  swap('P8-ali-marks', 'build',
    '", mark the pursuit submitted with the real submission date.',
    '", attach the receipt reference; Ali marks the pursuit submitted (a full-admin action) with the real submission date.'),
];

/** Pure: the row matched a patch's anchor but holds neither the old sentence nor the new wording: a person edited it. */
export function isHandEdited(column: PatchColumn, text: string | null): boolean {
  if (text == null) return false;
  return SENTENCE_PATCHES.some((p) => p.column === column && text.includes(p.anchor) && !p.done(text) && p.apply(text) === text);
}

/** Pure: every patch for this column, in order. Returns the new text and which patches changed it. */
export function patchText(column: PatchColumn, text: string | null): { text: string | null; applied: string[] } {
  if (text == null) return { text, applied: [] };
  let out = text;
  const applied: string[] = [];
  for (const p of SENTENCE_PATCHES) {
    if (p.column !== column) continue;
    const next = p.apply(out);
    if (next !== out) { applied.push(p.id); out = next; }
  }
  return { text: out, applied };
}
