import { createHash } from 'crypto';
import { bcUploadAttachment } from '../../ops/basecampClient';
import { contentTodoTitle } from '../handoff/contentTodo';
import * as bc from '../handoff/handoffBasecamp';
import type { ContentPlan } from './contentPlan';

/**
 * Put the rendered content plan on the week's content to-do (WL6.2), as a comment with the PDF and the
 * HTML attached. Same recipe as weeklyLive's brief send: Playwright for the PDF, the shared Basecamp
 * client for the upload, every dependency injectable so the tests never touch the network.
 *
 * It finds the to-do, it never creates one. The handoff created it the night of the class, and a plan
 * that cannot find it is a signal that the handoff did not run, not a reason to make a second to-do for
 * Piyush to wonder about.
 *
 * Idempotency (CLAUDE.md, non-negotiable): the marker carries a fingerprint of the plan's substance, so
 * re-delivering an unchanged plan is a no-op, while a genuinely revised plan posts a new comment. The
 * fingerprint deliberately excludes builtAt, which changes on every build and would otherwise make every
 * re-run look new. Ep 3 needed two comments in one day, one per revision, so replacing rather than
 * adding was never an option.
 *
 * Failure path. Both files upload BEFORE the comment is written, so a failed upload leaves no comment at
 * all rather than a comment referencing an attachment that does not exist. The PDF render is capped at
 * PDF_TIMEOUT_MS and the browser is always closed. Basecamp errors come from the shared client, which
 * retries 429 and 5xx with backoff and never retries a POST after a timeout, so nothing is posted twice.
 * Nothing here is caught and swallowed: a caller that gets a throw knows nothing reached Piyush.
 */

const PDF_TIMEOUT_MS = 60_000;

/** Letter at 0.72, the board brief's scale: the page is laid out for 1040px and prints without squeezing. */
export const PDF_OPTIONS = {
  format: 'Letter',
  printBackground: true,
  scale: 0.72,
  margin: { top: '10mm', bottom: '10mm', left: '8mm', right: '8mm' },
} as const;

export const MARKER_PREFIX = 'weekly-live-content-plan';

/**
 * A stable fingerprint of what the plan actually says. builtAt is excluded on purpose: it moves every
 * build, and a document whose words are identical is the same document. `ready` is excluded too, because
 * it is derived from problems and toWrite, which are both in here.
 */
export function contentFingerprint(plan: ContentPlan): string {
  const substance = {
    sessionId: plan.sessionId,
    airDate: plan.airDate,
    classTopic: plan.classTopic,
    shorts: plan.shorts,
    clips: plan.clips,
    problems: plan.problems,
    toWrite: plan.toWrite,
  };
  return createHash('sha256').update(JSON.stringify(substance)).digest('hex').slice(0, 12);
}

export const planMarker = (plan: ContentPlan): string => `${MARKER_PREFIX} ${plan.airDate} ${contentFingerprint(plan)}`;

export const slugFor = (plan: ContentPlan): string => `weekly-live-${plan.airDate}-content-plan`;

export interface ContentSendDeps {
  pdf: (html: string) => Promise<Buffer>;
  target: () => bc.HandoffTarget;
  findTodoByTitle: (t: bc.HandoffTarget, title: string) => Promise<number | null>;
  listComments: (t: bc.HandoffTarget, todoId: number) => Promise<{ id: number; content: string }[]>;
  upload: (name: string, bytes: Buffer, type: string) => Promise<string>;
  postComment: (t: bc.HandoffTarget, todoId: number, html: string) => Promise<number>;
}

async function renderPdf(html: string): Promise<Buffer> {
  const { chromium } = await import('playwright');
  // ARTIFACT_CHROMIUM names a local browser on dev machines where Playwright's own chromium was never
  // downloaded (the ticketPdf convention). Unset in production, where the image's chromium is used.
  const browser = await chromium.launch({
    args: ['--no-sandbox', '--disable-dev-shm-usage'],
    ...(process.env.ARTIFACT_CHROMIUM ? { executablePath: process.env.ARTIFACT_CHROMIUM } : {}),
  });
  let timer: NodeJS.Timeout | undefined;
  try {
    const work = (async () => {
      const page = await browser.newPage({ viewport: { width: 1100, height: 1400 } });
      // The document is self-contained, so nothing is fetched; blocking the network keeps a stray
      // href from ever holding the render open.
      await page.route('**/*', (r) => r.abort().catch(() => undefined));
      await page.setContent(html, { waitUntil: 'load', timeout: PDF_TIMEOUT_MS });
      return Buffer.from(await page.pdf({ ...PDF_OPTIONS, margin: { ...PDF_OPTIONS.margin } }));
    })();
    const limit = new Promise<never>((_, reject) => {
      timer = setTimeout(
        () => reject(Object.assign(new Error('The content plan PDF took too long to render.'), { name: 'TimeoutError' })),
        PDF_TIMEOUT_MS,
      );
    });
    return await Promise.race([work, limit]);
  } finally {
    if (timer) clearTimeout(timer);
    await browser.close().catch(() => undefined); // a close failure is not the send's failure
  }
}

export const REAL: ContentSendDeps = {
  pdf: renderPdf,
  target: bc.liveTarget,
  findTodoByTitle: bc.findTodoByTitle,
  listComments: bc.listComments,
  // bcUploadAttachment, not handoff's uploadText: that one takes a string, and round-tripping a PDF
  // through UTF-8 corrupts every byte above 0x7f. The HTML goes the same way for one code path.
  upload: bcUploadAttachment,
  postComment: bc.postComment,
};

const esc = (s: string): string =>
  String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c] as string));

/**
 * The comment itself. It leads with what the reader has to do, because a plan that opens with its own
 * provenance gets skimmed. The marker is last and italic so it reads as a filing stamp rather than copy.
 */
export function commentHtml(p: { plan: ContentPlan; attachments: string[]; marker: string; revision: boolean }): string {
  const owed = p.plan.toWrite.length;
  const lead = p.plan.ready
    ? 'Everything for this week is proven and nothing is outstanding. The PDF is the one to read, the HTML is the one to copy links out of.'
    : owed
      ? `This is the week's plan with ${owed} ${owed === 1 ? 'thing' : 'things'} still to write. Every part that is a fact is proven and linked; the parts that are judgement are listed at the top of the document and were left blank rather than invented.`
      : 'This is the week\'s plan. It does not meet the mix contract yet, and the reasons are listed at the top of the document.';
  const head = p.revision
    ? '<div><b>Revised plan.</b> This replaces the earlier plan on this to-do. The earlier comment stays for the record.</div>'
    : '';
  return head
    + `<div>${esc(lead)}</div>`
    + `<div><br>Class: ${esc(p.plan.classTopic)} on ${esc(p.plan.airDate)}.</div>`
    + (p.plan.problems.length ? `<div><br>${p.plan.problems.length} ${p.plan.problems.length === 1 ? 'problem' : 'problems'} against the week's contract are named in the document. Do not shoot a piece whose problem is still open.</div>` : '')
    + p.attachments.map((sgid) => `<bc-attachment sgid="${sgid}"></bc-attachment>`).join('')
    + `<div><em>${esc(p.marker)}</em></div>`;
}

export type SendOutcome =
  | { posted: true; todoId: number; commentId: number; revision: boolean; marker: string }
  | { posted: false; reason: 'no_content_todo' | 'already_posted'; detail: string };

export async function sendContentPlan(
  input: { plan: ContentPlan; html: string },
  deps: ContentSendDeps = REAL,
): Promise<SendOutcome> {
  const marker = planMarker(input.plan);
  const target = deps.target();
  const title = contentTodoTitle(input.plan.airDate);

  const todoId = await deps.findTodoByTitle(target, title);
  if (todoId === null) return { posted: false, reason: 'no_content_todo', detail: title };

  const comments = await deps.listComments(target, todoId);
  if (comments.some((c) => (c.content || '').includes(marker))) {
    return { posted: false, reason: 'already_posted', detail: marker };
  }
  // A comment already carrying the prefix means an earlier version of this plan is on the to-do.
  const revision = comments.some((c) => (c.content || '').includes(MARKER_PREFIX));

  const slug = slugFor(input.plan);
  const pdf = await deps.pdf(input.html);
  const files: { name: string; bytes: Buffer; type: string }[] = [
    { name: `${slug}.pdf`, bytes: pdf, type: 'application/pdf' },
    { name: `${slug}.html`, bytes: Buffer.from(input.html, 'utf8'), type: 'text/html' },
  ];
  const attachments: string[] = [];
  for (const f of files) attachments.push(await deps.upload(f.name, f.bytes, f.type)); // one at a time: the client paces Basecamp

  const commentId = await deps.postComment(target, todoId, commentHtml({ plan: input.plan, attachments, marker, revision }));
  return { posted: true, todoId, commentId, revision, marker };
}
