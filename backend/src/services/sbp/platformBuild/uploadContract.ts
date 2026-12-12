/**
 * platformBuild/uploadContract - what the build runner may hand back, decided before any write. PURE.
 *
 * The runner is a model with a shell. Whatever it uploads is untrusted until this module says
 * otherwise, and this module is the ONLY place that decides. It answers three questions:
 *
 *   1. Is every path one the platform will serve?   index.html, command-center/**, demo/demo-spec.json,
 *                                                    product-demo/index.html
 *   2. Is every file a type nginx will route to us?  .html .css .js .json .md (see prompts.ts)
 *   3. Is it small enough, and is the demo a demo?   size caps, and the demo spec's own contract
 *
 * A refusal lists every problem, not the first, so one failed run says everything that was wrong.
 *
 * The Command Center is REQUIRED (no index.html means nothing to serve). The demo is OPTIONAL:
 * a run that built a good Command Center and a broken demo keeps the Command Center and reports
 * the demo's problems, because throwing away paid-for work to make a point helps nobody.
 *
 * The product demo (STORY-950, 2026-12-11) is optional on exactly the same terms: one
 * self-contained HTML file, judged on its own, never able to sink the Command Center or the demo.
 */
import { z } from 'zod';
import { validateDemoSpecShape, visualFieldProblems, operatingModelFindings } from '../demoSpec/contract';
import { sampleTensionFindings } from '../demoSpec/sampleTension';
import { pageCarriesEnterpriseMark } from '../colaberryMark';

/** Under nginx's 1 MB default body size once JSON-escaped; the runner checks the same number. */
export const PLATFORM_BUILD_MAX_CC_BYTES = 700_000;
export const PLATFORM_BUILD_MAX_DEMO_BYTES = 200_000;
/**
 * The product demo is one self-contained file. 250 KB keeps the whole upload under the runner's
 * 900 KB ceiling: the largest Command Center built so far is ~203 KB and the largest demo ~158 KB.
 */
export const PLATFORM_BUILD_MAX_PRODUCT_DEMO_BYTES = 250_000;
export const PLATFORM_BUILD_MAX_FILE_BYTES = 300_000;
export const PLATFORM_BUILD_MAX_FILES = 80;

export const CC_ENTRY_PATH = 'index.html';
export const CC_DIR = 'command-center/';
export const DEMO_SPEC_UPLOAD_PATH = 'demo/demo-spec.json';
export const PRODUCT_DEMO_UPLOAD_PATH = 'product-demo/index.html';

const ALLOWED_EXTENSIONS = /\.(html|css|js|json|md)$/;
/** Lowercase letters, digits, dot, dash, underscore and forward slash. Nothing that needs decoding. */
const SAFE_PATH = /^[a-z0-9._\-/]+$/;

export const UploadBodySchema = z.object({
  files: z.record(z.string(), z.string()),
  cost_usd: z.number().nonnegative().max(1000).optional(),
}).strict();

export type UploadBody = z.infer<typeof UploadBodySchema>;

export interface UploadProblem {
  path: string | null;
  problem: string;
}

export interface AcceptedUpload {
  commandCenter: Record<string, string>;
  commandCenterBytes: number;
  demoSpec: unknown | null;
  demoBytes: number;
  /** Problems with the optional demo. The Command Center is still accepted. */
  demoProblems: UploadProblem[];
  /** The optional product demo page, or null when none was uploaded or it was refused. */
  productDemo: string | null;
  productDemoBytes: number;
  productDemoProblems: UploadProblem[];
}

export type UploadVerdict =
  | { ok: true; accepted: AcceptedUpload }
  | { ok: false; problems: UploadProblem[] };

const byteLength = (s: string): number => Buffer.byteLength(s, 'utf8');

/** A path the platform may store and serve. Exported for the serve map and the runner test. */
export function isServablePath(path: string): boolean {
  if (!path || path.length > 200) return false;
  if (!SAFE_PATH.test(path)) return false;
  if (path.startsWith('/') || path.includes('//')) return false;
  if (path.split('/').some((seg) => seg === '' || seg === '.' || seg === '..' || seg.startsWith('.'))) return false;
  return ALLOWED_EXTENSIONS.test(path);
}

const isCommandCenterPath = (p: string): boolean => p === CC_ENTRY_PATH || p.startsWith(CC_DIR);

export function checkUpload(body: unknown): UploadVerdict {
  const parsed = UploadBodySchema.safeParse(body);
  if (!parsed.success) {
    return { ok: false, problems: [{ path: null, problem: 'body must be { files: { [path]: string }, cost_usd? }' }] };
  }
  const entries = Object.entries(parsed.data.files);
  const problems: UploadProblem[] = [];
  if (entries.length === 0) problems.push({ path: null, problem: 'no files uploaded' });
  if (entries.length > PLATFORM_BUILD_MAX_FILES) {
    problems.push({ path: null, problem: `more than ${PLATFORM_BUILD_MAX_FILES} files` });
  }

  const commandCenter: Record<string, string> = {};
  let commandCenterBytes = 0;
  let demoRaw: string | null = null;
  let productDemoRaw: string | null = null;

  for (const [path, content] of entries) {
    if (!isServablePath(path)) {
      problems.push({ path, problem: 'not a path the platform serves (allowed: index.html, command-center/**, demo/demo-spec.json, product-demo/index.html; .html .css .js .json .md)' });
      continue;
    }
    const size = byteLength(content);
    if (size > PLATFORM_BUILD_MAX_FILE_BYTES) {
      problems.push({ path, problem: `file is ${size} bytes; the limit is ${PLATFORM_BUILD_MAX_FILE_BYTES}` });
      continue;
    }
    if (path === DEMO_SPEC_UPLOAD_PATH) { demoRaw = content; continue; }
    if (path === PRODUCT_DEMO_UPLOAD_PATH) { productDemoRaw = content; continue; }
    if (!isCommandCenterPath(path)) {
      problems.push({ path, problem: 'outside index.html, command-center/, demo/demo-spec.json and product-demo/index.html' });
      continue;
    }
    commandCenter[path] = content;
    commandCenterBytes += size;
  }

  if (!commandCenter[CC_ENTRY_PATH]) problems.push({ path: CC_ENTRY_PATH, problem: 'the Command Center entry point is missing' });
  if (commandCenterBytes > PLATFORM_BUILD_MAX_CC_BYTES) {
    problems.push({ path: CC_DIR, problem: `Command Center is ${commandCenterBytes} bytes; the limit is ${PLATFORM_BUILD_MAX_CC_BYTES}` });
  }
  if (problems.length) return { ok: false, problems };

  // The demo: optional, and judged on its own.
  const demoProblems: UploadProblem[] = [];
  let demoSpec: unknown | null = null;
  const demoBytes = demoRaw === null ? 0 : byteLength(demoRaw);
  if (demoRaw === null) {
    demoProblems.push({ path: DEMO_SPEC_UPLOAD_PATH, problem: 'no demo spec was uploaded' });
  } else if (demoBytes > PLATFORM_BUILD_MAX_DEMO_BYTES) {
    demoProblems.push({ path: DEMO_SPEC_UPLOAD_PATH, problem: `demo spec is ${demoBytes} bytes; the limit is ${PLATFORM_BUILD_MAX_DEMO_BYTES}` });
  } else {
    try {
      const candidate = JSON.parse(demoRaw);
      const shape = validateDemoSpecShape(candidate);
      if (shape.length) {
        for (const p of shape.slice(0, 20)) demoProblems.push({ path: DEMO_SPEC_UPLOAD_PATH, problem: `${p.path}: ${p.message}` });
      } else {
        demoSpec = candidate;
        /*
         * Quality findings, NOT a refusal, and the difference is deliberate.
         *
         * A field that writes `max: "30"` instead of `30` loses its meter and nothing says so:
         * the rules read the field, find no usable ceiling, and correctly keep the table. So the
         * findings are recorded against the run where a reviewer sees them, and the demo is
         * still stored. Withholding a whole demo over a chart would be the worse trade, and
         * `artifactStore` says which of the two happened rather than reporting both as "not
         * stored".
         */
        /*
         * Three kinds of quality finding, recorded the same way and for the same reason: a field
         * that silently loses its meter, a declared shape with no screen to show it, and a sample
         * that never reaches a line the business states. None withholds the demo. The claim that
         * cannot be PROVEN is a different matter and is refused outright, in `connectedDemoStore`,
         * because a false statement about the business is worse than an incomplete picture of it.
         *
         * The third is the newest and the weakest signal of the three, and deliberately so: a
         * flat sample is a demo that teaches a reader nothing, not a demo that says anything
         * untrue. See `demoSpec/sampleTension.ts` for why the brief asks for it.
         */
        for (const p of [
          ...visualFieldProblems(candidate),
          ...operatingModelFindings(candidate),
          ...sampleTensionFindings(candidate),
        ].slice(0, 20)) {
          demoProblems.push({ path: DEMO_SPEC_UPLOAD_PATH, problem: `${p.path}: ${p.message}` });
        }
      }
    } catch {
      demoProblems.push({ path: DEMO_SPEC_UPLOAD_PATH, problem: 'demo spec is not valid JSON' });
    }
  }

  const pd = checkProductDemo(productDemoRaw);
  return {
    ok: true,
    accepted: {
      commandCenter, commandCenterBytes, demoSpec, demoBytes, demoProblems,
      productDemo: pd.html, productDemoBytes: pd.bytes, productDemoProblems: pd.problems,
    },
  };
}

/**
 * The product demo, judged on its own. Absent is not a problem: a build that was not asked for
 * one (the switch is off) uploads none. Refused, it is simply not stored; nothing else is lost.
 *
 * The two content rules are the two STORY-950 criteria a machine can check without a browser:
 * a real HTML document, and no <img> element anywhere (Ali, 2026-12-10: their colors, never
 * their logo, never an image, so impersonation is impossible rather than merely avoided).
 */
export function checkProductDemo(raw: string | null): { html: string | null; bytes: number; problems: UploadProblem[] } {
  if (raw === null) return { html: null, bytes: 0, problems: [] };
  const bytes = byteLength(raw);
  const problems: UploadProblem[] = [];
  if (bytes > PLATFORM_BUILD_MAX_PRODUCT_DEMO_BYTES) {
    problems.push({ path: PRODUCT_DEMO_UPLOAD_PATH, problem: `product demo is ${bytes} bytes; the limit is ${PLATFORM_BUILD_MAX_PRODUCT_DEMO_BYTES}` });
  }
  if (!/<html[\s>]/i.test(raw)) {
    problems.push({ path: PRODUCT_DEMO_UPLOAD_PATH, problem: 'product demo is not an HTML document' });
  }
  if (/<img[\s>/]/i.test(raw)) {
    problems.push({ path: PRODUCT_DEMO_UPLOAD_PATH, problem: 'product demo contains an <img> element; draw everything as inline SVG' });
  }
  /*
   * THE THIRD RULE, added 2026-12-12: the page carries OUR mark, not one it drew.
   *
   * The two rules above stop the page impersonating the CLIENT. This one stops it impersonating
   * US, which until now nothing checked. An enterprise test client's product demo shipped an
   * invented arc glyph beside the words "Colaberry Enterprise", because the brief asked for "our
   * wordmark" and supplied none; `productDemoStory` now supplies the real geometry, and this is
   * the check that makes ignoring it impossible rather than merely discouraged.
   *
   * Tests for the SIGNATURE path rather than the whole lockup, because every tool that touches
   * HTML reformats attributes and whitespace while leaving path data alone. It does NOT forbid
   * other SVG: a product demo is mostly drawn screens and charts, and banning those would ban
   * the thing it is for.
   */
  if (!pageCarriesEnterpriseMark(raw)) {
    problems.push({
      path: PRODUCT_DEMO_UPLOAD_PATH,
      problem: 'product demo does not carry the Colaberry Enterprise lockup; paste the SVG the '
        + 'brief supplies rather than drawing a mark, and never place another glyph beside the '
        + 'Colaberry name',
    });
  }
  return problems.length ? { html: null, bytes, problems } : { html: raw, bytes, problems };
}
