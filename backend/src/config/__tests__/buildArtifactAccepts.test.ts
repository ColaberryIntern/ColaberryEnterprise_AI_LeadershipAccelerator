/**
 * What the build-artifact upload will and will not take.
 *
 * Reported by the QA tester 2026-11-24: the Week 4 Prompt Library lab tells a
 * student to produce `eval.jsonl` test cases and a Python scorer, and the
 * upload step then refused both. The lab asked for work it would not accept.
 *
 * Until now the rule lived inside a multer callback, unexported, so no test
 * could reach it and the accepted list could drift from what the labs ask for
 * without anything going red. That is the real reason this went unnoticed, so
 * the predicate is pure and exported and this file pins it.
 */
import fs from 'fs';
import path from 'path';
import { isAcceptedBuildArtifact, BUILD_ARTIFACT_ACCEPTED_LABEL, documentFileFilter } from '../upload';
import { isAcceptedDocument, DOCUMENT_EXTENSIONS, BUILD_ARTIFACT_EXTENSIONS } from '../buildArtifactAccepts';

describe('the files the labs ask students to produce', () => {
  it('takes the Week 4 lab\'s own output: eval.jsonl and a Python scorer', () => {
    // Browsers have no registered type for either, and usually send nothing
    // useful, so these must pass on the extension alone.
    expect(isAcceptedBuildArtifact('application/octet-stream', 'eval.jsonl')).toBe(true);
    expect(isAcceptedBuildArtifact('', 'eval.jsonl')).toBe(true);
    expect(isAcceptedBuildArtifact('application/octet-stream', 'gate_library.py')).toBe(true);
    expect(isAcceptedBuildArtifact('text/x-python', 'eval_prompt.py')).toBe(true);
  });

  it('takes the config shapes the same labs generate', () => {
    expect(isAcceptedBuildArtifact('application/json', 'blueprint.json')).toBe(true);
    expect(isAcceptedBuildArtifact('', 'prompts.yaml')).toBe(true);
    expect(isAcceptedBuildArtifact('', 'prompts.yml')).toBe(true);
  });
});

describe('ZIP, including the type Windows actually sends', () => {
  it('takes a zip by its registered type, by the Windows type, and by extension', () => {
    expect(isAcceptedBuildArtifact('application/zip', 'library.zip')).toBe(true);
    // Chrome and Edge on Windows send this one; it is not the registered type.
    expect(isAcceptedBuildArtifact('application/x-zip-compressed', 'library.zip')).toBe(true);
    expect(isAcceptedBuildArtifact('application/octet-stream', 'library.zip')).toBe(true);
  });
});

describe('what it still refuses', () => {
  it('refuses the extensions that become script when served inline', () => {
    // Deliberate: the Deep Dive field guide takes .html through its own config,
    // which stores it in the database and renders it on purpose.
    expect(isAcceptedBuildArtifact('text/html', 'report.html')).toBe(false);
    expect(isAcceptedBuildArtifact('image/svg+xml', 'diagram.svg')).toBe(false);
    expect(isAcceptedBuildArtifact('text/javascript', 'bundle.js')).toBe(false);
  });

  it('refuses an executable and a file with no extension and no usable type', () => {
    expect(isAcceptedBuildArtifact('application/octet-stream', 'setup.exe')).toBe(false);
    expect(isAcceptedBuildArtifact('application/octet-stream', 'noextension')).toBe(false);
    expect(isAcceptedBuildArtifact(undefined, '')).toBe(false);
  });
});

describe('the advertised list and the enforced list agree', () => {
  /** Every type named in the student-facing label, with a file that proves it. */
  const CLAIMS: ReadonlyArray<readonly [string, string]> = [
    ['PDF', 'a.pdf'], ['Word', 'a.docx'], ['PowerPoint', 'a.pptx'], ['Excel', 'a.xlsx'],
    ['RTF', 'a.rtf'], ['Text', 'a.txt'], ['Markdown', 'a.md'], ['CSV', 'a.csv'],
    ['JSON', 'a.json'], ['JSONL', 'a.jsonl'], ['YAML', 'a.yaml'], ['Python', 'a.py'],
    ['images', 'a.png'], ['MP4', 'a.mp4'], ['MOV', 'a.mov'], ['WEBM', 'a.webm'],
    ['MP3', 'a.mp3'], ['M4A', 'a.m4a'], ['WAV', 'a.wav'], ['ZIP', 'a.zip'],
  ];

  it.each(CLAIMS)('the label promises %s, and %s is accepted', (claim, filename) => {
    expect(BUILD_ARTIFACT_ACCEPTED_LABEL).toContain(claim);
    expect(isAcceptedBuildArtifact('application/octet-stream', filename)).toBe(true);
  });
});

/**
 * The document surfaces: strategy prep, the admin accelerator upload, and the
 * NotebookLM upload.
 *
 * The build-artifact gate above moved to the extension on 2026-12-09. The
 * document gate beside it, in the same file, stayed on the declared type alone -
 * so one upload.ts gave two answers about the same file. A .png announced as
 * application/octet-stream, which is what Windows sends often enough to matter,
 * was taken as a build artifact and refused as a document.
 *
 * The important half of this is that trusting the extension does not widen the
 * gate for anyone dishonest. It narrows it: .html, .svg and .js are not in the
 * document list, so they are refused however they are announced, where before a
 * .html claiming to be text/markdown was waved straight through.
 */
describe('the document gate decides the same way the build-artifact gate does', () => {
  it('takes a correct file whose declared type is useless', () => {
    // The symptom. Before the fix both of these were false.
    expect(isAcceptedDocument('application/octet-stream', 'diagram.png')).toBe(true);
    expect(isAcceptedDocument('', 'notes.md')).toBe(true);
    expect(isAcceptedDocument(undefined, 'brief.pdf')).toBe(true);
  });

  it('takes an honestly announced document', () => {
    expect(isAcceptedDocument('application/pdf', 'brief.pdf')).toBe(true);
    expect(isAcceptedDocument('text/csv', 'rows.csv')).toBe(true);
  });

  it('refuses the extensions that become script when served inline, however announced', () => {
    // This is the protection that trusting the extension is supposed to keep.
    // Announced honestly AND dishonestly - the second is the case the old
    // mime-only rule got wrong in the other direction.
    expect(isAcceptedDocument('text/html', 'payload.html')).toBe(false);
    expect(isAcceptedDocument('text/markdown', 'payload.html')).toBe(false);
    expect(isAcceptedDocument('image/png', 'payload.svg')).toBe(false);
    expect(isAcceptedDocument('text/plain', 'payload.js')).toBe(false);
  });

  it('refuses media, which the document surfaces never asked for', () => {
    // Widening a shared list to serve one caller is how an allowlist stops
    // meaning anything; the build-artifact gate exists precisely so this one
    // does not have to grow.
    expect(isAcceptedDocument('video/mp4', 'demo.mp4')).toBe(false);
    expect(isAcceptedDocument('application/zip', 'bundle.zip')).toBe(false);
    expect(isAcceptedDocument('text/x-python', 'score.py')).toBe(false);
  });

  it('falls back to the declared type only when there is no extension at all', () => {
    expect(isAcceptedDocument('application/pdf', 'scan')).toBe(true);
    expect(isAcceptedDocument('application/octet-stream', 'scan')).toBe(false);
    expect(isAcceptedDocument(undefined, '')).toBe(false);
  });

  /** Calls the real multer filter and reports what it told multer. */
  function gate(mimetype: string, originalname: string): { ok: boolean; error?: string } {
    let ok = false;
    let error: string | undefined;
    documentFileFilter(
      {} as Express.Request,
      { mimetype, originalname } as Express.Multer.File,
      ((err: Error | null, accept?: boolean) => {
        if (err) error = err.message;
        ok = accept === true;
      }) as Parameters<typeof documentFileFilter>[2]
    );
    return { ok, error };
  }

  it('is the gate itself, not only the predicate behind it', () => {
    // The predicate being right proves nothing if the filter reads the mime map
    // directly. Reverting it to `ALLOWED_MIMES[file.mimetype]` left every test
    // above green on 2026-12-10, because they all asked isAcceptedDocument and it
    // was still correct. So the filter is called here, with the file that used to
    // be refused.
    expect(gate('application/octet-stream', 'diagram.png').ok).toBe(true);
    expect(gate('application/pdf', 'brief.pdf').ok).toBe(true);
  });

  it('tells the student what it takes when it refuses', () => {
    const refused = gate('text/markdown', 'payload.html');
    expect(refused.ok).toBe(false);
    expect(refused.error).toContain('PDF');
    expect(refused.error).toContain('PNG');
  });

  it('is wired on the multer instance, not left defined and unused', () => {
    // An exported filter that nothing passes to multer would satisfy the two
    // tests above and guard nothing in production.
    const src = fs.readFileSync(path.join(__dirname, '..', 'upload.ts'), 'utf-8');
    expect(src).toMatch(/fileFilter: documentFileFilter,/);
  });
});

/**
 * Alias extensions, and why a derived list needs them spelled out.
 *
 * The mime maps hold ONE canonical extension per type, so `image/jpeg` maps to
 * `.jpg` and deriving the accepted set from `Object.values()` silently dropped
 * `.jpeg`. That shipped for one commit on 2026-12-10 and was a live regression,
 * not a theoretical one: ImplementationTask.tsx offers exactly
 * ['.png', '.jpg', '.jpeg'] in the screenshot picker, and posts to
 * POST /api/portal/submissions/:id/upload - which is this very gate. The product
 * put .jpeg in the file dialog and the server refused it.
 *
 * Every sibling gate in config/upload.ts spells .jpeg out by hand. The derived
 * set was the only one that lost it, which is the trap in deriving: it looks
 * like it cannot drift and instead it drifts by omission.
 */
describe('the alias extensions a derived list drops', () => {
  const jpegNames = ['photo.jpeg', 'PHOTO.JPEG', 'screenshot.jpeg', 'photo.jfif'];

  it.each(jpegNames)('%s is accepted as a document, honestly announced', (name) => {
    expect(isAcceptedDocument('image/jpeg', name)).toBe(true);
  });

  it.each(jpegNames)('%s is accepted as a document when the type is useless', (name) => {
    // The Windows case. This is the whole reason the extension decides.
    expect(isAcceptedDocument('application/octet-stream', name)).toBe(true);
  });

  it.each(jpegNames)('%s is accepted as a build artifact too', (name) => {
    // The same derived set feeds both gates, so it lost .jpeg on both.
    expect(isAcceptedBuildArtifact('image/jpeg', name)).toBe(true);
    expect(isAcceptedBuildArtifact('application/octet-stream', name)).toBe(true);
  });

  /**
   * Closes the CLASS, not the instance - by READING the pickers.
   *
   * A hand-copied list would not do it. The first version of this block held
   * `['.png', '.jpg', '.jpeg']` as a literal under a comment claiming "if a
   * picker gains an extension, this test is what says so", which was not true:
   * nothing went red when a picker changed, only when a gate lost something
   * already in the list. That is the same genre of overstated reach as the two
   * comment claims this file's sibling commit had to retract, so the list is
   * parsed out of the components instead.
   *
   * A gate that refuses what its own file dialog offered is a trap of our
   * making, and on the submission path the refusal is not reported to the
   * learner at all - she sees a check mark and nothing lands. That is what
   * turned the dropped `.jpeg` from annoying into undetectable.
   */
  const FRONTEND = path.resolve(__dirname, '../../../../frontend/src');

  /** Extensions the screenshot-evidence picker offers; posts to the DOCUMENT gate. */
  function screenshotPickerExtensions(): string[] {
    const src = fs.readFileSync(
      path.join(FRONTEND, 'components/portal/lesson/ImplementationTask.tsx'),
      'utf-8'
    );
    const m = src.match(/format === 'screenshot' \? \[([^\]]+)\]/);
    if (!m) throw new Error('screenshot file_types literal not found - update this parser');
    return m[1].split(',').map((t) => t.trim().replace(/^'|'$/g, ''));
  }

  /** Extensions the build-artifact picker offers; posts to the BUILD ARTIFACT gate. */
  function buildPickerExtensions(): string[] {
    const src = fs.readFileSync(
      path.join(FRONTEND, 'components/timeline/BuildArtifactsRender.tsx'),
      'utf-8'
    );
    const m = src.match(/const ACCEPT = '([^']+)'/);
    if (!m) throw new Error('ACCEPT literal not found - update this parser');
    return m[1].split(',').map((t) => t.trim());
  }

  it('offers nothing in the screenshot picker that the document gate refuses', () => {
    const offered = screenshotPickerExtensions();
    expect(offered.length).toBeGreaterThan(0);
    expect(offered).toContain('.jpeg'); // the one that was dropped
    expect(offered.filter((e) => !DOCUMENT_EXTENSIONS.has(e))).toEqual([]);
  });

  it('offers nothing in the build-artifact picker that the build gate refuses', () => {
    const offered = buildPickerExtensions();
    expect(offered.length).toBeGreaterThan(0);
    expect(offered.filter((e) => !BUILD_ARTIFACT_EXTENSIONS.has(e))).toEqual([]);
  });

  /**
   * A SECOND instance of the same drift, pinned as a known gap rather than
   * fixed here.
   *
   * ImplementationTask.tsx's `format === 'code'` branch offers
   * ['.py', '.js', '.ts', '.txt'] and posts to the DOCUMENT gate, which takes
   * only `.txt` of those. `.py` belongs to the build-artifact gate; `.ts`
   * arrives with no usable type; `.js` is deliberately never accepted anywhere.
   * This predates the change that found it and is not a regression - the old
   * mime-only rule refused all three too - but it has the same silent-failure
   * signature, so it is recorded here instead of discovered again later.
   *
   * This test asserts the gap AS IT IS. Closing it - by routing code evidence to
   * buildArtifactUpload, or by not offering extensions the endpoint refuses -
   * makes this test fail, which is the point: whoever fixes it is told to delete
   * this pin rather than leaving a stale comment behind.
   */
  it('records the code-evidence picker gap, which is older than this change', () => {
    const src = fs.readFileSync(
      path.join(FRONTEND, 'components/portal/lesson/ImplementationTask.tsx'),
      'utf-8'
    );
    const m = src.match(/format === 'code' \? \[([^\]]+)\]/);
    if (!m) throw new Error('code file_types literal not found - update this parser');
    const offered = m[1].split(',').map((t) => t.trim().replace(/^'|'$/g, ''));
    const refused = offered.filter((e) => !DOCUMENT_EXTENSIONS.has(e));
    expect(refused).toEqual(['.py', '.js', '.ts']);
    // .py is accepted on the OTHER gate, which is where code evidence belongs.
    expect(BUILD_ARTIFACT_EXTENSIONS.has('.py')).toBe(true);
  });

  it('keeps every canonical extension from the mime maps as well', () => {
    // The aliases are additions. A refactor that replaced the derivation with a
    // hand-written list would pass the alias tests above and quietly lose the
    // canonical ones, so the derivation itself is asserted.
    const docCanonical = ['.pdf', '.docx', '.pptx', '.xlsx', '.rtf', '.txt', '.md', '.csv', '.png', '.jpg', '.gif', '.webp'];
    expect(docCanonical.filter((e) => !DOCUMENT_EXTENSIONS.has(e))).toEqual([]);
    const buildOnly = ['.mp4', '.mov', '.webm', '.mp3', '.m4a', '.wav', '.zip', '.jsonl', '.py', '.json', '.yaml', '.yml'];
    expect(buildOnly.filter((e) => !BUILD_ARTIFACT_EXTENSIONS.has(e))).toEqual([]);
    expect(buildOnly.filter((e) => DOCUMENT_EXTENSIONS.has(e))).toEqual([]);
  });

  it('does not let an alias smuggle in something the denylist refuses', () => {
    // Aliases widen the accepted set, so the protection is re-asserted after
    // them rather than only before.
    for (const ext of ['.html', '.htm', '.svg', '.js']) {
      expect(DOCUMENT_EXTENSIONS.has(ext)).toBe(false);
      expect(BUILD_ARTIFACT_EXTENSIONS.has(ext)).toBe(false);
    }
    expect(isAcceptedDocument('image/jpeg', 'payload.html')).toBe(false);
    expect(isAcceptedBuildArtifact('image/jpeg', 'payload.svg')).toBe(false);
  });

  it('refuses a correct file whose extension we do not know, and that is deliberate', () => {
    // The cost of letting the extension decide, pinned so nobody "fixes" it by
    // falling back to the declared type: that fallback would accept
    // malware.exe announced as application/pdf and write it as uuid.exe.
    expect(isAcceptedDocument('application/pdf', 'Report 12.10.2026')).toBe(false);
    expect(isAcceptedDocument('application/pdf', 'malware.exe')).toBe(false);
    // With no extension at all, the declared type is all there is.
    expect(isAcceptedDocument('application/pdf', 'scan')).toBe(true);
    expect(isAcceptedDocument('application/octet-stream', 'scan')).toBe(false);
  });
});
