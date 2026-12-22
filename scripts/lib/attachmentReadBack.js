'use strict';
/**
 * Did a Basecamp comment's attachment actually resolve? The ONE place that answers it.
 *
 * POST /comments.json returns 201 whether or not the attachment resolved, which is how fourteen
 * broken previews once shipped looking like fourteen successes. The stored content, read back with
 * GET /comments/<id>.json, is the only honest answer:
 *   - a live, previewable attachment is expanded server-side into <figure><img previewable="true">
 *   - a dead one (most often an sgid that was already spent on another upload) renders the glyph
 *     U+2612 BALLOT BOX WITH X instead of a preview
 *
 * Used by scripts/artifacts/attachArtifactToTicket.js (which requires a preview) and by
 * scripts/ops-engine/cb-artifact-tools.js (which refuses on the glyph; an .xlsx never previews,
 * so "no preview" alone is not a failure there). Pure: no I/O, so both callers test it the same way.
 */

const BROKEN_GLYPH = '\u2612';

/** @param {string} content the comment's stored HTML, as read back from Basecamp */
function attachmentRendering(content) {
  const body = String(content || '');
  return {
    rendered: /previewable="true"/.test(body) && body.includes('<figure>'),
    broken: body.includes(BROKEN_GLYPH),
  };
}

module.exports = { attachmentRendering, BROKEN_GLYPH };
