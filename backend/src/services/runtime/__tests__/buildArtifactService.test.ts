/**
 * The build-artifact accept gate — the rule that refused the labs' own output.
 *
 * WHAT THIS FILE USED TO SAY, AND WHY THAT WAS THE PROBLEM
 *
 * Until 2026-12-09 this file asserted `isAcceptedBuildArtifact('archive.zip')` was
 * FALSE, and imported that function from buildArtifactService, which carried its
 * own documents-only extension list. config/upload.ts carried a second list under
 * the same function name. PR 4391 widened that one to take `.zip`, `.jsonl` and
 * `.py` — the files the Week 4 Prompt Library and Week 7 labs tell a student to
 * produce — and every test stayed green, because this file was pinning the other
 * copy's old answer. The reported bug was closed as fixed. A student retested it
 * on live on 2026-12-09 and the upload still refused.
 *
 * So the test did not merely miss the bug; it certified it. The lesson is in the
 * last `describe` below: a test that pins one of two copies of a rule is worse
 * than no test, because it turns silent drift into a passing build.
 */
import fs from 'fs';
import path from 'path';
import {
  isAcceptedBuildArtifact,
  BUILD_ARTIFACT_ACCEPTED_LABEL,
} from '../../../config/buildArtifactAccepts';
import * as uploadConfig from '../../../config/upload';

describe('build-artifact accept gate', () => {
  it('accepts every documented document type (happy path)', () => {
    for (const name of [
      'plan.pdf', 'spec.docx', 'legacy.doc', 'deck.pptx', 'deck.ppt',
      'model.xlsx', 'model.xls', 'notes.rtf', 'readme.txt', 'roadmap.md', 'data.csv',
    ]) {
      expect(isAcceptedBuildArtifact('application/octet-stream', name)).toBe(true);
    }
  });

  it('is case-insensitive on the extension', () => {
    expect(isAcceptedBuildArtifact(undefined, 'ROADMAP.MD')).toBe(true);
    expect(isAcceptedBuildArtifact(undefined, 'Plan.PDF')).toBe(true);
  });

  it('rejects empty / missing / extension-less names (boundary)', () => {
    expect(isAcceptedBuildArtifact(undefined, '')).toBe(false);
    expect(isAcceptedBuildArtifact(undefined, null)).toBe(false);
    expect(isAcceptedBuildArtifact(undefined, undefined)).toBe(false);
    expect(isAcceptedBuildArtifact('application/octet-stream', 'README')).toBe(false);
    expect(isAcceptedBuildArtifact('application/octet-stream', 'archive.tar.gz')).toBe(false);
  });

  it('keys on the final extension of a multi-dot name', () => {
    expect(isAcceptedBuildArtifact(undefined, 'project-overview.final.md')).toBe(true);
    expect(isAcceptedBuildArtifact('text/markdown', 'report.md.exe')).toBe(false);
  });

  /**
   * Found by this suite on 2026-12-09, in the rule as it already stood.
   *
   * The accept rule used to pass a file on EITHER a known mime or a known
   * extension. An uploader writes the Content-Type header, so claiming
   * `text/markdown` carried `payload.html` straight past a denylist that
   * refused the very same file when it declared itself honestly. The name, not
   * the header, is what lands on the uploads volume. The extension now decides
   * whenever there is one.
   *
   * The stale duplicate gate in buildArtifactService was accidentally covering
   * for this - its documents-only list refused .html whatever the mime claimed.
   * Deleting the duplicate removed that cover, so the real rule had to hold on
   * its own.
   */
  it('refuses a dangerous extension even when the mime header claims otherwise', () => {
    expect(isAcceptedBuildArtifact('text/markdown', 'payload.html')).toBe(false);
    expect(isAcceptedBuildArtifact('application/pdf', 'payload.svg')).toBe(false);
    expect(isAcceptedBuildArtifact('text/plain', 'payload.js')).toBe(false);
    expect(isAcceptedBuildArtifact('video/mp4', 'payload.exe')).toBe(false);
  });

  it('lets the mime decide only when the name carries no extension at all', () => {
    expect(isAcceptedBuildArtifact('video/mp4', 'screen-recording')).toBe(true);
    expect(isAcceptedBuildArtifact('application/octet-stream', 'screen-recording')).toBe(false);
  });

  it('still refuses the extensions that become script when served inline', () => {
    for (const [mime, name] of [
      ['text/html', 'report.html'],
      ['image/svg+xml', 'diagram.svg'],
      ['text/javascript', 'bundle.js'],
      ['application/octet-stream', 'setup.exe'],
    ] as const) {
      expect(isAcceptedBuildArtifact(mime, name)).toBe(false);
    }
  });
});

/**
 * The reported bug, as the student hit it. Each case is a file a lab instructs the
 * student to produce, with the mime a real browser sends for it — Chrome and Edge
 * send application/octet-stream for .py and .jsonl, so a mime-only rule would not
 * have been enough even with the right mime list.
 */
describe('RI: the files the labs themselves ask for (2026-12-09 live retest)', () => {
  const REPORTED = [
    { lab: 'Week 4 Prompt Library - eval test cases', mime: 'application/octet-stream', name: 'eval.jsonl' },
    { lab: 'Week 4 Prompt Library - Python scorer', mime: 'application/octet-stream', name: 'eval_prompt.py' },
    { lab: 'Week 4 Prompt Library - gate script', mime: 'text/x-python', name: 'gate_library.py' },
    { lab: 'Week 7 Build Day - packaged library', mime: 'application/zip', name: 'library.zip' },
    { lab: 'Week 7 Build Day - packaged library (Windows mime)', mime: 'application/x-zip-compressed', name: 'library.zip' },
    { lab: 'Week 7 Build Day - packaged library (mime stripped)', mime: 'application/octet-stream', name: 'library.zip' },
    { lab: 'Week 5 Inspector - screen recording', mime: 'video/mp4', name: 'inspector-demo.mp4' },
    { lab: 'Week 5 Inspector - screen recording (QuickTime)', mime: 'application/octet-stream', name: 'inspector-demo.mov' },
  ];

  it.each(REPORTED)('accepts $name for $lab', ({ mime, name }) => {
    expect(isAcceptedBuildArtifact(mime, name)).toBe(true);
  });

  it('names every reported type in the message a refused student actually reads', () => {
    for (const claim of ['ZIP', 'JSONL', 'Python', 'MP4', 'MOV']) {
      expect(BUILD_ARTIFACT_ACCEPTED_LABEL).toContain(claim);
    }
  });
});

/**
 * The structural fix, asserted rather than trusted.
 *
 * Two gates decide whether a build artifact lands: the multer filter in
 * config/upload.ts admits the bytes, and buildArtifactService refuses or writes
 * the PortfolioArtifact row. A file that passes one and fails the other is the
 * worst outcome for a student - the upload appears to work and the artifact is
 * then gone. These tests fail if the rule is ever duplicated again.
 */
describe('the two gates cannot drift apart', () => {
  it('config/upload re-exports the same function object, not a copy of the rule', () => {
    expect(uploadConfig.isAcceptedBuildArtifact).toBe(isAcceptedBuildArtifact);
    expect(uploadConfig.BUILD_ARTIFACT_ACCEPTED_LABEL).toBe(BUILD_ARTIFACT_ACCEPTED_LABEL);
  });

  it('buildArtifactService defines no accept list of its own', () => {
    const src = fs.readFileSync(
      path.join(__dirname, '..', 'buildArtifactService.ts'),
      'utf8',
    );

    // It must import the shared rule...
    expect(src).toMatch(/from '\.\.\/\.\.\/config\/buildArtifactAccepts'/);

    // ...and must not declare a second one. These are the shapes the duplicate
    // took, and the shapes a well-meaning future edit would reach for.
    expect(src).not.toMatch(/const\s+ACCEPT_EXT\b/);
    expect(src).not.toMatch(/export\s+function\s+isAcceptedBuildArtifact/);

    // A hardcoded run of document extensions anywhere in this file is the
    // duplicate coming back under a new name.
    expect(src).not.toMatch(/'\.pdf'[\s\S]{0,200}'\.docx'/);
  });
});
