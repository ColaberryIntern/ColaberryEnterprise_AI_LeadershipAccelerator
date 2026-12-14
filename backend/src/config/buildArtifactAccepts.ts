/**
 * buildArtifactAccepts — the ONE list of file types the platform takes, pure.
 *
 * WHY THIS IS ITS OWN MODULE, AND WHY THAT MATTERS
 *
 * Until 2026-12-09 this rule existed TWICE. `config/upload.ts` held the mime +
 * extension map that guards multer, and `services/runtime/buildArtifactService.ts`
 * held a second, older extension list that guards the database write. Both
 * exported a function named `isAcceptedBuildArtifact`. So when PR 4391 widened the
 * first list to take the files the labs actually ask for, the change read as
 * finished work: the name was updated, the tests passed, the reviewer saw an
 * allowlist grow. The second gate still refused `.zip`, `.jsonl` and `.py`.
 *
 * A student following the Week 4 Prompt Library lab therefore produced exactly
 * what the lab asked for, uploaded it, and was told "Accepted file types: PDF,
 * Word, PowerPoint, Excel, RTF, Text, Markdown, CSV." — a sentence written back
 * when build artifacts were documents only. Reported, believed fixed, retested on
 * live 2026-12-09, still broken.
 *
 * The lists were copied rather than imported for a real reason: `config/upload.ts`
 * builds multer instances and creates directories at import time, and a service
 * that only wants to ask one pure question should not drag that in. So the fix is
 * not "remember to update both" — discipline already failed here once. The rule
 * moves somewhere both callers can import for free, and the duplicate is deleted.
 * Divergence is now impossible rather than merely discouraged.
 *
 * This module imports `path` and nothing else. Keep it that way.
 */
import path from 'path';

/**
 * Documents. The strategy-prep upload and the admin accelerator routes accept
 * exactly this set — they never asked for media, and widening a shared list to
 * serve one caller is how an allowlist stops meaning anything.
 */
export const DOCUMENT_MIMES: Record<string, string> = {
  'application/pdf': '.pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': '.docx',
  'application/msword': '.doc',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': '.pptx',
  'application/vnd.ms-powerpoint': '.ppt',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': '.xlsx',
  'application/vnd.ms-excel': '.xls',
  'application/rtf': '.rtf',
  'text/rtf': '.rtf',
  'text/plain': '.txt',
  'text/markdown': '.md',
  'text/csv': '.csv',
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/gif': '.gif',
  'image/webp': '.webp',
};

/** The human list, in one place, so the thrown error and the UI cannot drift apart. */
export const DOCUMENT_ACCEPTED_LABEL =
  'PDF, Word, PowerPoint, Excel, RTF, Text, Markdown, CSV, PNG, JPG, GIF, WEBP';

/**
 * Extensions that mean the same file as one the mime maps already name.
 *
 * The maps hold ONE canonical extension per type - `image/jpeg` maps to `.jpg` -
 * so deriving the accepted set from `Object.values()` alone silently drops every
 * alias. That cost a live regression on 2026-12-10: `.jpeg` vanished, and
 * `ImplementationTask.tsx` offers exactly `['.png', '.jpg', '.jpeg']` in the
 * screenshot picker on an endpoint this gate guards. The product put `.jpeg` in
 * the file dialog and the server refused it.
 *
 * Every sibling gate in config/upload.ts spells `.jpeg` out by hand
 * (ROOM_RESOURCE_EXT_FALLBACK, SIGNED_DOC_EXT_FALLBACK, INTAKE_DOC_EXT_FALLBACK).
 * The derived set is the only one that lost it, which is the hazard of deriving:
 * it looks like it cannot drift, and instead it drifts by omission.
 */
const EXTENSION_ALIASES: readonly string[] = ['.jpeg', '.jfif'];

/** Derive the accepted extensions from a mime map, aliases included. */
function extensionsFor(mimes: Record<string, string>): ReadonlySet<string> {
  return new Set([...Object.values(mimes), ...EXTENSION_ALIASES]);
}

/**
 * The accepted document extensions, derived from the mime map above so the two
 * can never list different things, plus the aliases that derivation drops.
 */
export const DOCUMENT_EXTENSIONS: ReadonlySet<string> = extensionsFor(DOCUMENT_MIMES);

/**
 * Build Artifact(s) Lab — documents PLUS the recordings and the code the labs
 * now ask for.
 *
 * The build labs used to ask for a document about the work. Weeks 5 and 7 now ask
 * for the work itself plus a short screen recording proving it ran. The blueprint
 * asked for a demo in 10 of the 12 weeks all along; nobody could submit one,
 * because the endpoint reused the documents-only list.
 *
 * DELIBERATELY ABSENT: .html, .svg and .js. Those are the extensions that turn
 * into script if a file is ever served inline, and an allowlist that waves
 * through the dangerous ones to be generous has stopped being an allowlist. The
 * Deep Dive field guide takes .html through its own config, which stores it in
 * the database and renders it deliberately.
 */
export const BUILD_ARTIFACT_MIMES: Record<string, string> = {
  ...DOCUMENT_MIMES,
  'video/mp4': '.mp4',
  'video/quicktime': '.mov',
  'video/webm': '.webm',
  'audio/mpeg': '.mp3',
  'audio/mp4': '.m4a',
  'audio/wav': '.wav',
  'application/zip': '.zip',
  // Windows Chrome and Edge label a .zip `application/x-zip-compressed`, not
  // `application/zip`. The extension fallback below already catches it, but a
  // file should not depend on the fallback to be recognized for what it is.
  'application/x-zip-compressed': '.zip',
  // The Week 4 Prompt Library lab tells a student to produce `eval.jsonl` test
  // cases and a Python scorer (`eval_prompt.py`, `scripts/gate_library.py` — see
  // data/classTeachWeeks.ts). YAML and JSON are here for the prompt front-matter
  // and config the same labs generate.
  'application/x-ndjson': '.jsonl',
  'application/jsonl': '.jsonl',
  'text/x-python': '.py',
  'application/json': '.json',
  'application/x-yaml': '.yaml',
  'text/yaml': '.yml',
};

/**
 * The accepted extensions, derived from the mime map so the two can never list
 * different things.
 *
 * The extension is what actually decides, because browsers are unreliable about
 * mime types: a .mov often arrives as application/octet-stream, a .md as an empty
 * string, and a .py or .jsonl almost always as application/octet-stream. A
 * correct file must never be rejected over a header we do not control.
 */
export const BUILD_ARTIFACT_EXTENSIONS: ReadonlySet<string> = extensionsFor(
  BUILD_ARTIFACT_MIMES,
);

/** The human list, in one place, so the thrown error and the UI cannot drift apart. */
export const BUILD_ARTIFACT_ACCEPTED_LABEL =
  'PDF, Word, PowerPoint, Excel, RTF, Text, Markdown, CSV, JSON, JSONL, YAML, Python, images, MP4, MOV, WEBM, MP3, M4A, WAV, ZIP';

/**
 * PURE — would the platform take this file as a build artifact?
 *
 * Both gates call this: the multer filter that admits the bytes, and the service
 * that writes the PortfolioArtifact row. They must give the same answer for the
 * same file, because a student who gets past one and is refused by the other sees
 * an upload that "worked" and then vanished.
 *
 * THE EXTENSION DECIDES WHENEVER THERE IS ONE. The mime only breaks the tie for
 * a file with no extension at all. The older rule accepted on EITHER a known mime
 * or a known extension, which sounds generous and is not: the uploader controls
 * the Content-Type header as freely as the filename, so `payload.html` announced
 * as `text/markdown` was accepted, while the same file announced honestly as
 * `text/html` was refused. The denylist of .html, .svg and .js therefore bound
 * only an uploader who chose to be truthful, which is to say it did not bind one
 * at all. And it is the extension that survives onto the uploads volume, because
 * multer's filename builder prefers `path.extname(originalname)`.
 *
 * WHAT THIS RULE COSTS, stated rather than implied. Trusting the extension is
 * not free in both directions:
 *
 *   - It refuses a correct file whose name has an extension we do not know, where
 *     the old mime-only rule accepted it: `Report 12.10.2026`, `Strategy.v2`,
 *     `archive.tar.gz`. The alternative - falling back to the declared type
 *     whenever the extension is unrecognized - would accept `malware.exe`
 *     announced as `application/pdf` and write it to the uploads volume as
 *     `uuid.exe`. Losing a dotted filename is the cheaper mistake.
 *   - It accepts `evil.png` announced as `text/html`, because the extension is
 *     the only signal consulted. The file lands as `uuid.png` and is served as a
 *     png, so it is inert; but this gate does not narrow for a dishonest
 *     uploader in general, only for the extensions on the never-accepted list.
 */
export function isAcceptedBuildArtifact(
  mimetype: string | undefined | null,
  originalname: string | null | undefined,
): boolean {
  return decide(mimetype, originalname, BUILD_ARTIFACT_EXTENSIONS, BUILD_ARTIFACT_MIMES);
}

/**
 * PURE — would the platform take this file on a DOCUMENT surface?
 *
 * Same rule, same reasoning, different list. The document gate was left on
 * `ALLOWED_MIMES[file.mimetype]` alone when the build-artifact gate beside it
 * moved to the extension, so the two halves of one upload.ts disagreed about the
 * same file: a `.png` arriving as `application/octet-stream` — which is what
 * Windows sends often enough to matter — was taken on the build-artifact surface
 * and refused on strategy prep, the admin accelerator upload and the NotebookLM
 * upload. That is the same class of bug as the duplicated rule this module was
 * created to end, in the half nobody touched.
 *
 * The denylist survives the change, and that is the property worth asserting:
 * `.html`, `.svg` and `.js` are absent from DOCUMENT_MIMES, so they are absent
 * from the derived extension set, so `payload.html` is refused however it is
 * announced - where the old rule accepted it when it claimed to be
 * `text/markdown` and refused it when announced honestly.
 *
 * That is narrower for those extensions specifically, not in general: see the
 * cost note on isAcceptedBuildArtifact above. `evil.png` announced as
 * `text/html` still gets in, and a correct file with an unrecognized extension
 * now does not.
 */
export function isAcceptedDocument(
  mimetype: string | undefined | null,
  originalname: string | null | undefined,
): boolean {
  return decide(mimetype, originalname, DOCUMENT_EXTENSIONS, DOCUMENT_MIMES);
}

/**
 * The one decision both gates make, so they cannot drift the way the two copies
 * of `isAcceptedBuildArtifact` did. The extension decides whenever there is one;
 * the declared type breaks the tie only for a name that has none.
 */
function decide(
  mimetype: string | undefined | null,
  originalname: string | null | undefined,
  extensions: ReadonlySet<string>,
  mimes: Record<string, string>,
): boolean {
  const ext = path.extname(originalname || '').toLowerCase();
  if (ext) return extensions.has(ext);
  return Boolean(mimetype && mimes[mimetype]);
}
