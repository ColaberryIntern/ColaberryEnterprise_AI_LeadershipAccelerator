/**
 * carouselRender (BE3.5, BCE-17): the Split diagram teardown carousel as a LinkedIn document PDF.
 *
 *   spec (validated) -> carouselHtml -> renderTicketPdf at 1080 x 1350 -> fixed dates -> checked -> MediaAsset
 *
 * One slide for the workflow, one per step, one for the next step: 4 steps make 6 pages. The PDF is
 * byte-stable: Chromium stamps the render time into /CreationDate and /ModDate, and those are rewritten to a
 * fixed date of the same length (so no byte offset in the cross-reference table moves). Identical specs
 * therefore give identical bytes, and attachMedia keys the stored asset on its sha256: rendering twice reuses
 * one asset instead of storing a second copy.
 *
 * Failure modes it handles: an invalid spec (CarouselSpecError, before any browser starts); a render that
 * times out or fails (renderTicketPdf's own error, rethrown with the class kept); a PDF that is not one LinkedIn
 * takes, or a slide whose text does not fit even at the smallest type (CarouselPdfError with the reasons, naming the
 * slide; measured in the browser before printing, because the slides hide overflow rather than spill it). It never
 * attaches a PDF that failed its checks. Not handled here: where the steps come from (the drafter does not emit
 * structured steps yet; a caller passes a spec).
 */
import { createHash } from 'crypto';
import { z } from 'zod';
import { renderTicketPdf, countPdfPages, TicketPdfError } from '../ops/ticketPdf';
import { looksLikePdf, probePdf } from '../media/pdfProbe';
import { carouselHtml, MAX_STEP_CHARS, SLIDE_HEIGHT_PX, SLIDE_WIDTH_PX, type CarouselSpec } from './carouselTemplate';

/** LinkedIn's document post limits (providerCapabilities linkedin_member.document): 100 MB, 300 pages. */
export const LINKEDIN_DOC_MAX_BYTES = 100 * 1024 * 1024;
export const LINKEDIN_DOC_MAX_PAGES = 300;

const text = (max: number) => z.string().trim().min(1).max(max);
/** Bounds keep every slide on one page: past them the type would have to shrink below readable. */
export const carouselSpecSchema = z.object({
  brand: text(60),
  workflow: text(120),
  steps: z.array(z.object({
    name: text(40),
    caption: text(160).optional(),
    tasks: z.array(z.object({ text: text(160), owner: z.enum(['person', 'agent']) })).min(1).max(12)
      .refine((ts) => ts.reduce((n, t) => n + t.text.length, 0) <= MAX_STEP_CHARS, { message: `a step holds at most ${MAX_STEP_CHARS} characters of tasks; split it or shorten the task names` }),
  })).min(1).max(8),
  nextStep: text(200),
}).strict();

export class CarouselSpecError extends Error {
  readonly error_class = 'ValidationError';
  constructor(public readonly issues: string[]) { super(`Carousel spec refused: ${issues.join('; ')}`); this.name = 'CarouselSpecError'; }
}
export class CarouselPdfError extends Error {
  readonly error_class = 'ContractViolation';
  constructor(public readonly reasons: string[]) { super(`Carousel PDF refused: ${reasons.join('; ')}`); this.name = 'CarouselPdfError'; }
}

export function parseCarouselSpec(input: unknown): CarouselSpec {
  const r = carouselSpecSchema.safeParse(input);
  if (!r.success) throw new CarouselSpecError(r.error.issues.map((i) => `${i.path.join('.') || 'spec'}: ${i.message}`));
  return r.data;
}

export const slideCount = (spec: CarouselSpec): number => spec.steps.length + 2;

const FIXED_PDF_DATE = '20000101000000';
/** Rewrite the render-time stamps to a fixed date, digit for digit, so byte offsets never move. */
export function fixPdfDates(pdf: Buffer): Buffer {
  const s = pdf.toString('latin1').replace(/\/(CreationDate|ModDate)\s*\(D:(\d{14})/g, (m, _k: string, d: string) => m.slice(0, m.length - d.length) + FIXED_PDF_DATE);
  return Buffer.from(s, 'latin1');
}

/** Everything about the bytes LinkedIn's document post checks, plus the slide count this spec needs. */
export function carouselPdfProblems(pdf: Buffer, expectedSlides: number): string[] {
  if (!looksLikePdf(pdf)) return ['The render is not a PDF.'];
  const reasons: string[] = [];
  if (pdf.length > LINKEDIN_DOC_MAX_BYTES) reasons.push(`The PDF is ${(pdf.length / 1048576).toFixed(1)} MB; LinkedIn takes up to 100 MB.`);
  const pages = countPdfPages(pdf);
  if (pages !== expectedSlides) reasons.push(`The PDF has ${pages} pages; this carousel needs ${expectedSlides} (a slide spilled or went missing).`);
  if (pages > LINKEDIN_DOC_MAX_PAGES) reasons.push(`LinkedIn takes up to ${LINKEDIN_DOC_MAX_PAGES} pages.`);
  const stated = probePdf(pdf).pages; // throws PdfParseError on a broken header; null means unknown, not wrong
  if (stated !== null && stated !== pages) reasons.push(`The PDF says ${stated} pages but holds ${pages}.`);
  return reasons;
}

export interface RenderedCarousel { pdf: Buffer; slides: number; sha256: string; title: string; filename: string }
export type PdfRenderer = (html: string) => Promise<Buffer>;

/** Every slide and task list is measured before printing (refuseOverflow): text hidden by a full slide is a refusal, never a silent cut. */
export const OVERFLOW_SELECTOR = '.slide, .slide .tasks';
export const defaultRenderer: PdfRenderer = (html) =>
  renderTicketPdf(html, { size: { width: `${SLIDE_WIDTH_PX}px`, height: `${SLIDE_HEIGHT_PX}px` }, refuseOverflow: OVERFLOW_SELECTOR });

const slug = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'carousel';

export async function renderCarousel(input: unknown, render: PdfRenderer = defaultRenderer): Promise<RenderedCarousel> {
  const spec = parseCarouselSpec(input);
  let raw: Buffer;
  try {
    raw = await render(carouselHtml(spec));
  } catch (e) {
    if (e instanceof TicketPdfError && e.error_class === 'Overflow') {
      throw new CarouselPdfError(e.overflowing.map((where) => `${where} holds more text than fits on the slide; shorten it or split the step.`));
    }
    throw e;
  }
  const pdf = fixPdfDates(raw);
  const slides = slideCount(spec);
  const reasons = carouselPdfProblems(pdf, slides);
  if (reasons.length) throw new CarouselPdfError(reasons);
  return { pdf, slides, sha256: createHash('sha256').update(pdf).digest('hex'), title: spec.workflow, filename: `${slug(spec.workflow)}-split.pdf` };
}

export interface CarouselAttacher {
  attach(input: { contentItemId: string; bytes: Buffer; claimedMimeType: string; originalFilename: string | null; altText: string; uploadedBy: string | null }): Promise<{ mediaAssetId: string }>;
}

/** Render and attach to a content item. attachMedia is find-or-create on the checksum, so a rerun reuses the asset. */
export async function attachCarousel(contentItemId: string, input: unknown, deps: { attacher: CarouselAttacher; render?: PdfRenderer }): Promise<{ mediaAssetId: string; sha256: string; slides: number }> {
  const c = await renderCarousel(input, deps.render);
  const { mediaAssetId } = await deps.attacher.attach({ contentItemId, bytes: c.pdf, claimedMimeType: 'application/pdf', originalFilename: c.filename, altText: c.title, uploadedBy: null });
  return { mediaAssetId, sha256: c.sha256, slides: c.slides };
}

/** The production attacher: mediaAssetService.attachMedia (lazy import keeps the pure path free of the DB). */
export const mediaServiceAttacher: CarouselAttacher = {
  async attach(input) {
    const { attachMedia } = await import('../media/mediaAssetService');
    return attachMedia(input);
  },
};
