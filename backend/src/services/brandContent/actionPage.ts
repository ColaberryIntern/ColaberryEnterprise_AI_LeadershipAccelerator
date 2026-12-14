/**
 * The confirm page behind an email action link (BE4.1, BCE-21). Pure: a token view (or a decision result) in, one
 * self-contained HTML page out. No scripts, no external assets. The only thing that can decide is the form's button,
 * which POSTs back to the same URL; opening the page (what a mail scanner does) shows it and changes nothing.
 * Every state that cannot decide says why in plain words and links to the queue tab.
 */
import type { DecideResult, TokenView } from './actionTokens';

export const QUEUE_PATH = '/admin/marketing/brand-engine';
const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function page(title: string, body: string, appUrl: string): string {
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow"><meta name="referrer" content="no-referrer"><title>${esc(title)}</title><style>
body{margin:0;font-family:'Segoe UI',Arial,Helvetica,sans-serif;background:#f2f6fa;color:#0f2238}
main{max-width:520px;margin:12vh auto;background:#fff;border-radius:12px;padding:32px 36px;box-shadow:0 2px 10px rgba(15,34,56,.12)}
h1{font-size:22px;margin:0 0 10px}p{font-size:15px;line-height:1.5;color:#33465c;margin:0 0 18px}
button{font:inherit;font-weight:600;font-size:16px;border:0;border-radius:8px;padding:12px 22px;cursor:pointer;color:#fff;background:#1a5fb4}
button.skip{background:#8a4b00}a{color:#1a5fb4;font-weight:600}.small{font-size:13px;color:#5a6b80}
</style></head><body><main>${body}<p class="small"><a href="${esc(appUrl)}${QUEUE_PATH}">Open the queue</a></p></main></body></html>`;
}

const WHY: Record<string, [string, string]> = {
  unknown: ['This link is not valid', 'It may be incomplete. Open the queue to decide there.'],
  used: ['This link was already used', 'Each email link works once. Open the queue to see where the post stands.'],
  expired: ['This link has expired', 'Decisions from the email close before the post\'s time. Open the queue to decide there.'],
  not_approver: ['This link no longer applies', 'The person who approves this brand\'s posts has changed. Open the queue.'],
};

export function confirmPageHtml(view: TokenView, appUrl: string): string {
  if (view.status === 'stale') {
    return page('The post has changed', `<h1>The post has changed</h1><p>This link was for revision ${view.revision}; the post is now ${
      view.currentRevision ? `revision ${view.currentRevision}` : 'gone from its slot'}. Look at the new version in the queue before deciding.</p>`, appUrl);
  }
  if (view.status === 'ready' && view.action === 'edit') {
    return page('Edit the post', `<h1>Edit the post</h1><p>Open the queue to change revision ${view.revision} of this post.</p>`, appUrl);
  }
  if (view.status === 'ready') {
    const approve = view.action === 'approve';
    return page(approve ? 'Approve this post?' : 'Skip this post?', `<h1>${approve ? 'Approve this post?' : 'Skip this post?'}</h1>
<p>${approve ? `Revision ${view.revision} will be scheduled for its slot.` : 'The slot will be left empty; the post goes back to a draft.'} Nothing happens until you press the button.</p>
<form method="post"><button type="submit"${approve ? '' : ' class="skip"'}>${approve ? 'Approve and schedule' : 'Skip this slot'}</button></form>`, appUrl);
  }
  const [h, p] = WHY[view.status] ?? WHY.unknown;
  return page(h, `<h1>${h}</h1><p>${p}</p>`, appUrl);
}

export function resultPageHtml(r: DecideResult, appUrl: string): string {
  if (r.status === 'done') {
    const what = r.action === 'approve' ? 'Approved and scheduled' : 'Skipped';
    return page(what, `<h1>${what}</h1><p>${r.already ? 'It was already done; nothing changed.' : 'Done. You can close this page.'}</p>`, appUrl);
  }
  if (r.status === 'failed') {
    return page('Not done', `<h1>Not done</h1><p>${esc(r.message)} The link still works once the problem is fixed, or decide in the queue.</p>`, appUrl);
  }
  return confirmPageHtml({ ...r.view, status: r.status === 'edit_only' ? 'ready' : r.view.status, action: r.status === 'edit_only' ? 'edit' : r.view.action }, appUrl);
}

/** HTTP status for each state: the page is HTML either way, the code is for logs and monitors. */
export const STATUS_CODE: Record<string, number> = { ready: 200, done: 200, unknown: 404, used: 410, expired: 410, not_approver: 403, stale: 409, edit_only: 200, failed: 409 };
