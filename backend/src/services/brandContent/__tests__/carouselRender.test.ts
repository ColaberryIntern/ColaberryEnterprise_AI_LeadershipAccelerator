/**
 * BE3.5: the Split diagram carousel. The browser is replaced by a fake renderer that makes a small PDF with one page
 * per slide in the HTML and a render-time date that changes every call, so these tests prove the parts that are
 * ours: the spec contract, the slide count, the fixed dates (same bytes twice), the LinkedIn document checks, and
 * the attach. One real Chromium render runs when ARTIFACT_CHROMIUM names a local browser (skipped in CI, where
 * playwright's browser is not downloaded).
 */
import { createHash } from 'crypto';
import {
  attachCarousel, carouselPdfProblems, CarouselPdfError, CarouselSpecError, fixPdfDates, parseCarouselSpec,
  renderCarousel, slideCount, type CarouselAttacher, type PdfRenderer,
} from '../carouselRender';
import { carouselHtml, headPx, MAX_STEP_CHARS, taskCount, taskFontPx } from '../carouselTemplate';
import { LinkedInAdapter } from '../../publishing/linkedInAdapter';
import { TicketPdfError, renderTicketPdf } from '../../ops/ticketPdf';
import type { PublishPayload } from '../../publishing/socialProviderAdapter';

const spec = () => ({
  brand: 'Split the Work',
  workflow: 'Accounts payable invoice intake',
  nextStep: 'Pick one workflow this week. List every task in it, start to finish.',
  steps: [
    { name: 'Map', caption: 'List every task in one workflow, start to finish.', tasks: [
      { text: 'Open the invoice email', owner: 'agent' }, { text: 'Match it to the purchase order', owner: 'agent' },
      { text: 'Approve any payment over the approval limit', owner: 'person' }] },
    { name: 'Split', tasks: [{ text: 'Open and match: agent', owner: 'agent' }, { text: 'Approvals: person', owner: 'person' }] },
    { name: 'Rebuild', tasks: [{ text: 'Agent matches; a person approves the exceptions', owner: 'agent' }] },
    { name: 'Redeploy', tasks: [{ text: 'Freed hours go to vendor terms', owner: 'person' }] },
  ],
});

let tick = 0;
/** A minimal PDF: one page per `<section class="slide`, and a creation date that differs on every render. */
const fakeRender: PdfRenderer = async (html) => {
  const n = (html.match(/<section class="slide/g) || []).length;
  tick += 1;
  const stamp = `202612111${String(tick).padStart(5, '0')}`;
  return Buffer.from(`%PDF-1.4\n1 0 obj << /Type /Pages /Count ${n} >> endobj\n${'2 0 obj << /Type /Page >> endobj\n'.repeat(n)}`
    + `3 0 obj << /Producer (Skia/PDF) /CreationDate (D:${stamp}+00'00') /ModDate (D:${stamp}+00'00') >> endobj\n%%EOF`, 'latin1');
};

describe('carousel spec', () => {
  it('a 4-step spec renders 6 slides: workflow, the 4 steps, the next step', async () => {
    const out = await renderCarousel(spec(), fakeRender);
    expect(out.slides).toBe(6);
    expect(slideCount(parseCarouselSpec(spec()))).toBe(6);
    expect(out.title).toBe('Accounts payable invoice intake');
    expect(out.filename).toBe('accounts-payable-invoice-intake-split.pdf');
  });

  it('refuses empty steps, a step with no tasks, an unknown owner and extra fields, before any render', async () => {
    const render = jest.fn(fakeRender);
    await expect(renderCarousel({ ...spec(), steps: [] }, render)).rejects.toBeInstanceOf(CarouselSpecError);
    const noTasks = spec(); noTasks.steps[1].tasks = [];
    await expect(renderCarousel(noTasks, render)).rejects.toThrow(/steps\.1\.tasks/);
    const badOwner = spec(); (badOwner.steps[0].tasks[0] as { owner: string }).owner = 'robot';
    await expect(renderCarousel(badOwner, render)).rejects.toBeInstanceOf(CarouselSpecError);
    await expect(renderCarousel({ ...spec(), extra: 1 }, render)).rejects.toBeInstanceOf(CarouselSpecError);
    await expect(renderCarousel({ ...spec(), nextStep: '   ' }, render)).rejects.toBeInstanceOf(CarouselSpecError);
    expect(render).not.toHaveBeenCalled();
  });

  it('boundaries: 160-character tasks pass, 161 is refused; a step over the character budget is refused', () => {
    const at = spec(); at.steps[0].tasks[0].text = 'x'.repeat(160);
    expect(() => parseCarouselSpec(at)).not.toThrow();
    const over = spec(); over.steps[0].tasks[0].text = 'x'.repeat(161);
    expect(() => parseCarouselSpec(over)).toThrow(CarouselSpecError);
    const crowded = spec();
    crowded.steps[1].tasks = Array.from({ length: 7 }, (_, i) => ({ text: `${'y'.repeat(150)} ${i}`, owner: 'agent' }));
    expect(crowded.steps[1].tasks.reduce((n, t) => n + t.text.length, 0)).toBeGreaterThan(MAX_STEP_CHARS);
    expect(() => parseCarouselSpec(crowded)).toThrow(/at most 1000 characters/);
  });
});

describe('carousel template', () => {
  it('colors each task by owner: amber for a person, blue for an agent', () => {
    const html = carouselHtml(parseCarouselSpec(spec()));
    expect(html).toContain('<li class="task agent"><span class="who">Agent</span><span class="txt">Open the invoice email</span></li>');
    expect(html).toContain('<li class="task person"><span class="who">Person</span>');
    expect(html).toMatch(/\.task\.person\{border-color:#ffb65c\}\.task\.agent\{border-color:#5fcbff\}/);
    expect(html).toContain('Step 4 of 4');
    expect(html).toContain('<b>3</b> tasks');
  });

  it('slide 1 counts the workflow tasks (the Map list), not every line across the steps', () => {
    expect(taskCount(parseCarouselSpec(spec()))).toBe(3);
  });

  it('long task names wrap inside their slide: break anywhere, smaller type, one page per slide', async () => {
    const long = spec();
    long.steps[1].tasks = Array.from({ length: 12 }, (_, i) => ({ text: `${'Reconcile-the-remittance-against-the-ledger-'.repeat(2)}${i}`.slice(0, 83), owner: i % 2 ? 'agent' : 'person' }));
    const html = carouselHtml(parseCarouselSpec(long));
    expect(html).toMatch(/\.txt\{overflow-wrap:anywhere;word-break:break-word/);
    expect(html).toMatch(/\.slide\{width:1080px;height:1350px;[^}]*overflow:hidden;page-break-after:always/);
    expect(taskFontPx(parseCarouselSpec(long).steps[1].tasks)).toBe(20);
    expect((await renderCarousel(long, fakeRender)).slides).toBe(6);
    expect(headPx('Map', 96, 16)).toBe(96);
    expect(headPx('x'.repeat(40), 96, 16)).toBeLessThan(96);
  });

  it('escapes the text it is given', () => {
    const s = spec(); s.workflow = '<script>alert(1)</script> & "co"';
    const html = carouselHtml(parseCarouselSpec(s));
    expect(html).not.toContain('<script>alert');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt; &amp; &quot;co&quot;');
  });
});

describe('carousel PDF', () => {
  it('rendering twice gives the same bytes: the render-time dates are fixed, offsets unchanged', async () => {
    const a = await renderCarousel(spec(), fakeRender);
    const b = await renderCarousel(spec(), fakeRender);
    expect(a.sha256).toBe(b.sha256);
    expect(createHash('sha256').update(a.pdf).digest('hex')).toBe(a.sha256);
    const raw = await fakeRender(carouselHtml(parseCarouselSpec(spec())));
    expect(fixPdfDates(raw).length).toBe(raw.length);
    expect(fixPdfDates(raw).toString('latin1')).toContain("/CreationDate (D:20000101000000+00'00')");
  });

  it('refuses a PDF whose page count is not the slide count (a slide spilled onto a second page)', async () => {
    const spill: PdfRenderer = async (html) => fakeRender(html + '<section class="slide">');
    await expect(renderCarousel(spec(), spill)).rejects.toBeInstanceOf(CarouselPdfError);
    expect(carouselPdfProblems(Buffer.from('not a pdf'), 6)).toEqual(['The render is not a PDF.']);
  });

  it('a slide whose text does not fit is refused, naming the slide, and nothing is attached', async () => {
    const overflow: PdfRenderer = async () => { throw new TicketPdfError('Overflow', 'x', ['Step 2 (Split) tasks']); };
    const attacher: CarouselAttacher = { attach: jest.fn() };
    const err = await attachCarousel('item-1', spec(), { attacher, render: overflow }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(CarouselPdfError);
    expect((err as CarouselPdfError).reasons).toEqual(['Step 2 (Split) tasks holds more text than fits on the slide; shorten it or split the step.']);
    expect(attacher.attach).not.toHaveBeenCalled();
  });

  it('the production renderer always asks for the overflow guard, at the slide size', async () => {
    const calls: unknown[][] = [];
    await jest.isolateModulesAsync(async () => {
      jest.doMock('../../ops/ticketPdf', () => ({ ...jest.requireActual('../../ops/ticketPdf'), renderTicketPdf: jest.fn(async (...args: unknown[]) => { calls.push(args); return Buffer.from('%PDF-1.4'); }) }));
      const mod = await import('../carouselRender');
      await mod.defaultRenderer('<html>');
    });
    expect(calls[0][1]).toEqual({ size: { width: '1080px', height: '1350px' }, refuseOverflow: '.slide, .slide .tasks' });
  });

  it('every slide and task list carries a label the overflow guard reports', () => {
    const html = carouselHtml(parseCarouselSpec(spec()));
    expect(html).toContain('data-fit="Slide 1 (workflow)"');
    expect(html).toContain('data-fit="Step 2 (Split) tasks"');
    expect(html).toContain('data-fit="Last slide (next step)"');
    expect(html).toContain('<script>(function(){function fit(');
  });

  it('passes LinkedIn document validation as the only attachment, with its title', async () => {
    const out = await renderCarousel(spec(), fakeRender);
    const adapter = new LinkedInAdapter({ provider: 'linkedin_member', getToken: async () => 't', getAuthorUrn: async () => 'urn:li:person:x', readMedia: async () => out.pdf, http: jest.fn() as never, clock: () => new Date(), sleep: async () => undefined });
    const payload: PublishPayload = {
      jobId: 'j', provider: 'linkedin_member', contentItemId: 'c', variantId: null, accountId: null, text: 'The Split, step by step.',
      mediaRefs: ['media/b/x'], media: [{ ref: 'media/b/x', mimeType: 'application/pdf', altText: out.title, byteSize: out.pdf.length }],
      poll: null, linkUrl: null, disclosureText: null, scheduledFor: new Date().toISOString(), contentRevision: 1,
    };
    await expect(adapter.validate(payload)).resolves.toEqual({ ok: true });
  });
});

describe('attachCarousel', () => {
  it('attaches the PDF with its title; a second run hands the same bytes over, so the asset is reused', async () => {
    const seen: string[] = [];
    const attacher: CarouselAttacher = { attach: jest.fn(async (i) => { seen.push(createHash('sha256').update(i.bytes).digest('hex')); return { mediaAssetId: `asset-${seen[0]}` }; }) };
    const one = await attachCarousel('item-1', spec(), { attacher, render: fakeRender });
    const two = await attachCarousel('item-1', spec(), { attacher, render: fakeRender });
    expect(one).toEqual(two);
    expect(seen[0]).toBe(seen[1]);
    expect(attacher.attach).toHaveBeenCalledWith(expect.objectContaining({ contentItemId: 'item-1', claimedMimeType: 'application/pdf', altText: 'Accounts payable invoice intake', originalFilename: 'accounts-payable-invoice-intake-split.pdf' }));
  });

  it('never attaches when the spec or the PDF is refused', async () => {
    const attacher: CarouselAttacher = { attach: jest.fn() };
    await expect(attachCarousel('item-1', { ...spec(), steps: [] }, { attacher, render: fakeRender })).rejects.toBeInstanceOf(CarouselSpecError);
    await expect(attachCarousel('item-1', spec(), { attacher, render: async () => Buffer.from('<html>') })).rejects.toBeInstanceOf(CarouselPdfError);
    await expect(attachCarousel('item-1', spec(), { attacher, render: async () => { throw Object.assign(new Error('slow'), { name: 'TimeoutError' }); } })).rejects.toThrow('slow');
    expect(attacher.attach).not.toHaveBeenCalled();
  });
});

const realBrowser = process.env.ARTIFACT_CHROMIUM ? describe : describe.skip;
realBrowser('real Chromium render (local only: set ARTIFACT_CHROMIUM)', () => {
  it('renders 6 pages at 1080 x 1350, identical bytes twice', async () => {
    const a = await renderCarousel(spec());
    const b = await renderCarousel(spec());
    expect(a.slides).toBe(6);
    expect(a.sha256).toBe(b.sha256);
    expect(a.pdf.toString('latin1')).toMatch(/\/MediaBox \[0 0 810 101[23](\.\d+)?\]/); // 1080 x 1350 px, 4:5 (Chromium rounds the height to 1013.04 pt)
  }, 120_000);

  it('the grade-1 worst case fits (40-char name, 160-char caption, 12 all-caps tasks of 83): rendered, nothing hidden', async () => {
    const caps = (n: number) => 'RECONCILE THE REMITTANCE AGAINST THE LEDGER '.repeat(5).slice(0, n);
    const s = spec();
    s.steps[1] = { name: caps(40), caption: caps(160), tasks: Array.from({ length: 12 }, (_, i) => ({ text: caps(80) + ' ' + String(i).padStart(2, '0'), owner: 'agent' })) } as never;
    const r = await renderCarousel(s); // the default renderer measures every slide and would refuse hidden text
    expect(r.slides).toBe(6);
  }, 120_000);

  it('the guard refuses a page that hides text, in a real browser', async () => {
    const html = '<div class="slide" data-fit="Tight box" style="height:40px;overflow:hidden">' + 'line<br>'.repeat(20) + '</div>';
    await expect(renderTicketPdf(html, { refuseOverflow: '.slide' })).rejects.toMatchObject({ error_class: 'Overflow', overflowing: ['Tight box'] });
  }, 120_000);
});
