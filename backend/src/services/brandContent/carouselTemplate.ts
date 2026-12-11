/**
 * The Split diagram carousel template (BE3.5, BCE-17; 05_CONTENT_SYSTEM.md "Document carousel (teardown)";
 * reference/brand-playbook.html, the Human / Agent Split). Pure: a validated spec in, one HTML document out,
 * one 1080 x 1350 slide per page.
 *
 *   slide 1          the workflow and the number of tasks
 *   slides 2..n+1    one per step (Map, Split, Rebuild, Redeploy), each task amber for a person, blue for an agent
 *   last slide       one next step
 *
 * No external fonts or images: the renderer refuses every network request, and the output must be byte-stable
 * across renders (the asset is keyed on its checksum). Long task names wrap. Type starts at a size picked from the
 * text length; then FIT_SCRIPT (inline, no network) shrinks any headline or task list that still holds more than its
 * box, 1px at a time down to a floor, because widths depend on the letters (all-caps or "W" runs are far wider than
 * mixed case). Whatever still does not fit at the floor is left overflowing on purpose: the renderer measures every
 * slide (refuseOverflow) and refuses the render rather than print a slide with tasks cut off.
 */

export interface CarouselTask { text: string; owner: 'person' | 'agent' }
export interface CarouselStep { name: string; caption?: string; tasks: CarouselTask[] }
export interface CarouselSpec { brand: string; workflow: string; steps: CarouselStep[]; nextStep: string }

export const SLIDE_WIDTH_PX = 1080;
export const SLIDE_HEIGHT_PX = 1350;
export const PERSON = '#ffb65c'; // amber, the playbook's human color
export const AGENT = '#5fcbff'; // blue, the playbook's agent color
const INK = '#0a1828';
const PAPER = '#e9f0f8';

const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/**
 * The "number of tasks" on slide 1: the first step's list (Map lists every task in the workflow; later steps
 * regroup the same work, so adding them up would count a task more than once).
 */
export function taskCount(spec: CarouselSpec): number {
  return spec.steps[0]?.tasks.length ?? 0;
}

/** Most characters one step can hold across its tasks and still fit one slide at the smallest type (carouselRender enforces it). */
export const MAX_STEP_CHARS = 1000;

/** Type size for a step's task list: fewer, longer tasks get bigger type; never below a readable floor. */
export function taskFontPx(tasks: readonly CarouselTask[]): number {
  const chars = tasks.reduce((n, t) => n + t.text.length, 0);
  const byCount = tasks.length <= 4 ? 40 : tasks.length <= 6 ? 34 : tasks.length <= 9 ? 28 : 22;
  const byLength = chars > 700 ? 20 : chars > 450 ? 24 : chars > 300 ? 28 : 44;
  return Math.min(byCount, byLength);
}

/** Headline size: full size up to `fits` characters, then smaller in steps so the longest allowed text stays on the slide. */
export function headPx(text: string, full: number, fits: number): number {
  const n = text.length;
  return n <= fits ? full : n <= fits * 1.8 ? Math.round(full * 0.72) : Math.round(full * 0.56);
}

function stepSlide(step: CarouselStep, index: number, total: number, brand: string): string {
  const px = taskFontPx(step.tasks);
  const people = step.tasks.filter((t) => t.owner === 'person').length;
  const tasks = step.tasks.map((t) => `<li class="task ${t.owner}"><span class="who">${t.owner === 'person' ? 'Person' : 'Agent'}</span><span class="txt">${esc(t.text)}</span></li>`).join('');
  return `<section class="slide" data-fit="${esc('Step ' + index + ' (' + step.name + ')')}"><div class="top"><span class="tag">Step ${index} of ${total}</span><span class="brand">${esc(brand)}</span></div>
<h2 style="font-size:${headPx(step.name, 96, 16)}px">${esc(step.name)}</h2>${step.caption ? `<p class="cap">${esc(step.caption)}</p>` : ''}
<ul class="tasks" data-fit="${esc('Step ' + index + ' (' + step.name + ') tasks')}" style="font-size:${px}px">${tasks}</ul>
<div class="foot"><span class="key"><i class="sw person"></i>Person ${people}</span><span class="key"><i class="sw agent"></i>Agent ${step.tasks.length - people}</span></div></section>`;
}

/** Shrinks overflowing task lists, then overflowing headlines, to a floor. Same input, same layout engine: same result. */
export const FIT_SCRIPT = "(function(){function fit(el,box,floor){var px=parseFloat(getComputedStyle(el).fontSize);while(box.scrollHeight>box.clientHeight+1&&px>floor){px-=1;el.style.fontSize=px+'px';}}"
  + "document.querySelectorAll('.slide').forEach(function(s){var t=s.querySelector('.tasks');if(t)fit(t,t,14);var h=s.querySelector('h1,h2');if(h)fit(h,s,32);if(t)fit(t,t,12);});})();";

export function carouselHtml(spec: CarouselSpec): string {
  const n = taskCount(spec);
  const cover = `<section class="slide cover" data-fit="Slide 1 (workflow)"><div class="top"><span class="tag">The Human / Agent Split</span><span class="brand">${esc(spec.brand)}</span></div>
<h1 style="font-size:${headPx(spec.workflow, 88, 50)}px">${esc(spec.workflow)}</h1><p class="big"><b>${n}</b> task${n === 1 ? '' : 's'}. Which ones need a person?</p>
<div class="foot"><span class="key"><i class="sw person"></i>Person</span><span class="key"><i class="sw agent"></i>Agent</span><span class="swipe">Swipe &rarr;</span></div></section>`;
  const steps = spec.steps.map((s, i) => stepSlide(s, i + 1, spec.steps.length, spec.brand)).join('');
  const last = `<section class="slide cover" data-fit="Last slide (next step)"><div class="top"><span class="tag">One next step</span><span class="brand">${esc(spec.brand)}</span></div>
<h1 class="next" style="font-size:${headPx(spec.nextStep, 76, 80)}px">${esc(spec.nextStep)}</h1><div class="foot"></div></section>`;
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${esc(spec.workflow)}</title><style>
@page{size:${SLIDE_WIDTH_PX}px ${SLIDE_HEIGHT_PX}px;margin:0}
*{box-sizing:border-box}html,body{margin:0;padding:0;background:${INK}}
body{font-family:'Segoe UI',Arial,Helvetica,sans-serif;color:${PAPER}}
.slide{width:${SLIDE_WIDTH_PX}px;height:${SLIDE_HEIGHT_PX}px;padding:84px 84px 72px;display:flex;flex-direction:column;overflow:hidden;page-break-after:always;break-after:page;background:${INK}}
.slide:last-child{page-break-after:auto;break-after:auto}
.top{display:flex;justify-content:space-between;gap:24px;overflow-wrap:anywhere;font-size:26px;letter-spacing:.04em;text-transform:uppercase;color:#94a9c2}
.tag{color:${PERSON};font-weight:700}
h1{font-size:88px;line-height:1.05;margin:96px 0 40px;overflow-wrap:anywhere}
h1.next{font-size:76px;margin-top:180px}
h2{font-size:96px;line-height:1.05;margin:56px 0 12px;overflow-wrap:anywhere}
.cap{font-size:32px;color:#94a9c2;margin:0 0 28px;overflow-wrap:anywhere}
.big{font-size:52px;line-height:1.3;margin:0}.big b{color:${AGENT};font-size:120px;display:block}
.tasks{list-style:none;margin:16px 0 0;padding:0;flex:1;overflow:hidden}
.task{display:flex;gap:.6em;align-items:baseline;margin:0 0 .55em;padding:.35em .55em;border-radius:12px;background:#132b46;border-left:12px solid}
.task.person{border-color:${PERSON}}.task.agent{border-color:${AGENT}}
.who{flex:0 0 auto;font-size:.55em;font-weight:700;text-transform:uppercase;letter-spacing:.05em;padding:.2em .5em;border-radius:6px;color:${INK}}
.task.person .who{background:${PERSON}}.task.agent .who{background:${AGENT}}
.txt{overflow-wrap:anywhere;word-break:break-word;line-height:1.25}
.foot{margin-top:auto;display:flex;gap:36px;font-size:28px;color:#94a9c2;align-items:center}
.sw{display:inline-block;width:26px;height:26px;border-radius:6px;margin-right:10px;vertical-align:-4px}.sw.person{background:${PERSON}}.sw.agent{background:${AGENT}}
.swipe{margin-left:auto;color:${PAPER}}
</style></head><body>${cover}${steps}${last}<script>${FIT_SCRIPT}</script></body></html>`;
}
