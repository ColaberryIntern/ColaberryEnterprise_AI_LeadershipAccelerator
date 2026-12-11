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
import { isAcceptedDocument } from '../buildArtifactAccepts';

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
