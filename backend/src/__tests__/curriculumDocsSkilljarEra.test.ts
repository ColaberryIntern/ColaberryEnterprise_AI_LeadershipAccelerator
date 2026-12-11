/**
 * The 17 curriculum documents that still said "Skilljar".
 *
 * Swati Raman reported that the training-program docs name a course home that no
 * longer exists, and specified the split file by file: five documents are still
 * followed, so they get rewritten to Claude Academy; twelve are historical records
 * of what was decided at the time, so they keep their wording and carry one dated
 * header saying so.
 *
 * Two things make this worth a test rather than a one-time edit:
 *
 * 1. The header has to sit INSIDE each file. uploadLaunchBriefs.js, runCbAiTasks.js
 *    and generateLaunchTasks.js read some of these documents and hand them to a
 *    model as context, so a note in a README would not travel with the text that
 *    the model actually reads.
 *
 * 2. A missed file looks exactly like a finished one from the outside. So every
 *    path is asserted individually - a failure names the document - and one
 *    invariant covers files nobody has written yet: anything in this tree that
 *    mentions Skilljar must carry the header. A new document cannot quietly
 *    reintroduce the old course home.
 *
 * Sibling guard: academyCourseLinks.contract.test.ts pins the same move in code.
 */
import fs from 'fs';
import path from 'path';

const DOCS = path.resolve(__dirname, '../../../docs/training-program-2026-q3');

/** The one sentence every historical document carries, byte for byte. */
const MARKER =
  'HISTORICAL RECORD: written before Anthropic retired Skilljar. Noted 2026-12-10.';

/** Still-followed documents: rewritten to Claude Academy, no Skilljar left. */
const REWRITTEN = [
  'CANONICAL_COURSE_STRUCTURE.md',
  'curriculum/week-04-prompt-engineering.md',
  'curriculum/week-09-reliability-engineering.md',
  'curriculum/week-10-governance.md',
  'curriculum/week-11-systems-architecture.md',
];

/** Historical records: wording kept, dated header added. */
const HISTORICAL = [
  'ASSUMPTIONS_LOG.md',
  'launch-briefs/00-program-overview.md',
  'launch-briefs/04-decisions-locked.md',
  'launch-briefs/10-kes-ai-systems.md',
  'launch-briefs/11-swati-curriculum-twc.md',
  'TRAINING_INTEGRATION_PLAN.md',
  'TRAINING_PROGRAM_CRITIQUE.html',
  'STUDENT_PLATFORM_STRATEGY.md',
  'STUDENT_PLATFORM_BUILD_SPEC.md',
  'STUDENT_PLATFORM_BLUEPRINT.html',
  'ccpp-training-schema.sql',
  'generate-ppt.js',
];

const read = (rel: string): string => fs.readFileSync(path.join(DOCS, rel), 'utf-8');

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else out.push(full);
  }
  return out;
}

const allDocs = walk(DOCS).map((f) => path.relative(DOCS, f).split(path.sep).join('/'));

describe('curriculum documents name Claude Academy, or say they are historical', () => {
  it.each(REWRITTEN)('%s has no Skilljar reference left', (rel) => {
    const hits = read(rel)
      .split('\n')
      .map((line, i) => ({ line: i + 1, text: line }))
      .filter((l) => /skilljar/i.test(l.text))
      .map((l) => `${rel}:${l.line}`);
    expect(hits).toEqual([]);
  });

  it.each(HISTORICAL)('%s carries the dated header', (rel) => {
    expect(read(rel)).toContain(MARKER);
  });

  it('uses one header, not twelve variants', () => {
    // Each file wraps it in its own comment syntax; the sentence itself must be
    // identical, or a future search for the header finds only some of them.
    const missing = HISTORICAL.filter((rel) => !read(rel).includes(MARKER));
    expect(missing).toEqual([]);
    // And the header is at the top, not buried: within the first 10 lines, except
    // the two HTML files where it sits just inside <body>.
    const buried = HISTORICAL.filter((rel) => {
      const limit = rel.endsWith('.html') ? 80 : 10;
      return !read(rel).split('\n').slice(0, limit).join('\n').includes(MARKER);
    });
    expect(buried).toEqual([]);
  });

  it('lets no other document in this tree mention Skilljar without the header', () => {
    // This is the half that covers documents nobody has written yet. Every file is
    // checked, not just the 17 - so a new brief that pastes an old Skilljar link is
    // a failing build rather than a silent regression.
    const unmarked = allDocs.filter((rel) => {
      const src = read(rel);
      return /skilljar/i.test(src) && !src.includes(MARKER);
    });
    expect(unmarked).toEqual([]);
  });

  it('sends the two still-assigned background courses to live Academy pages', () => {
    // Pinned by slug, not by host. Week 3's course was RENAMED: the old slug
    // claude-with-the-anthropic-api 404s on Academy (see the sibling guard
    // academyCourseLinks.contract.test.ts), so swapping only the host would leave
    // a dead link that reads as fixed.
    //
    // Week 4's background course was NOT renamed. Claude 101 is still its own
    // course on Academy - 13 lessons, its own completion badge - and it is a
    // different course from Claude Code 101, which is week 1's. The repo's own
    // reference appendix lists them separately. So this one keeps its slug and
    // changes only its host.
    expect(read('curriculum/week-04-prompt-engineering.md')).toContain(
      'https://academy.claude.com/courses/claude-101'
    );
    expect(read('curriculum/week-09-reliability-engineering.md')).toContain(
      'https://academy.claude.com/courses/building-with-the-claude-api'
    );
    expect(read('CANONICAL_COURSE_STRUCTURE.md')).not.toContain(
      'claude-with-the-anthropic-api'
    );
  });

  it('drops the retired course name, not just the retired host', () => {
    // One of these courses was renamed rather than merely moved. A document that
    // still says "Claude with the Anthropic API" sends a student looking for a
    // course Academy does not list - and it reads as fixed, because the Skilljar
    // host is already gone from the line.
    //
    // "Claude 101" is deliberately NOT in this list. It was here for one commit,
    // on the assumption that it had become "Claude Code 101". That was wrong:
    // academy.claude.com/courses/claude-101 is a live course of its own, and this
    // repo's own reference appendix (TRAINING_INTEGRATION_PLAN.md, Appendix B)
    // lists Claude 101 and Claude Code 101 as two separate courses. A guard that
    // pins a wrong rename is worse than no guard, because it makes the error
    // mandatory.
    const retired = ['Claude with the Anthropic API', 'claude-with-the-anthropic-api'];
    const stale = REWRITTEN.flatMap((rel) => {
      const src = read(rel);
      return retired.filter((name) => src.includes(name)).map((name) => `${rel}: ${name}`);
    });
    expect(stale).toEqual([]);
  });
});
