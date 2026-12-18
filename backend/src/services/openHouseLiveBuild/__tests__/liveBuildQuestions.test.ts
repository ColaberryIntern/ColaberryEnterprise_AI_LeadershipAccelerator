import fs from 'fs';
import path from 'path';
import {
  CURRENT_QUESTION_SET, DEC17_QUESTIONS, DEC3_QUESTIONS, LIVE_BUILD_QUESTIONS, QUESTION_COUNT, QUESTION_SETS,
  composeLiveBuildIdea, liveBuildIntakeFields, offerEndsAt, questionsFor, winnerOf,
} from '../liveBuildQuestions';
import { resolveQuestionSet } from '../liveBuildStore';

describe('liveBuildQuestions', () => {
  it('has ten questions with four options each and no banned words', () => {
    expect(QUESTION_COUNT).toBe(10);
    for (const q of LIVE_BUILD_QUESTIONS) {
      expect(q.options).toHaveLength(4);
      for (const o of q.options) {
        expect(o).not.toMatch(/\bfree\b/i);
        expect(o).not.toMatch(/[–—]/);
      }
    }
  });

  it('winnerOf picks the most votes, ties go to the lower (sensible) option, empty picks 0', () => {
    expect(winnerOf([0, 0, 0, 0])).toBe(0);
    expect(winnerOf([1, 5, 2, 0])).toBe(1);
    expect(winnerOf([3, 3, 3, 3])).toBe(0);
    expect(winnerOf([0, 1, 9, 9])).toBe(2);
  });

  it('composeLiveBuildIdea writes one labelled line per question and falls back to option 0', () => {
    const idea = composeLiveBuildIdea([2, 1, 99, -1]);
    const lines = idea.split('\n');
    expect(lines).toHaveLength(11);
    expect(lines[1]).toBe(`${LIVE_BUILD_QUESTIONS[0].label}: ${LIVE_BUILD_QUESTIONS[0].options[2]}`);
    expect(lines[3]).toContain(LIVE_BUILD_QUESTIONS[2].options[0]);
    expect(lines[4]).toContain(LIVE_BUILD_QUESTIONS[3].options[0]);
    expect(lines[10]).toContain(LIVE_BUILD_QUESTIONS[9].options[0]);
  });

  it('is deterministic (same input, same idea)', () => {
    expect(composeLiveBuildIdea([1, 2, 3])).toBe(composeLiveBuildIdea([1, 2, 3]));
  });

  it('offerEndsAt is 11:59:59 PM Central in winter (CST, UTC-6) and summer (CDT, UTC-5)', () => {
    expect(offerEndsAt('2026-12-03')).toBe('2026-12-04T05:59:59.000Z');
    expect(offerEndsAt('2026-07-01')).toBe('2026-07-02T04:59:59.000Z');
  });

  it('liveBuildIntakeFields takes users, tools and success from q2, q4 and q9, falling back to option 0', () => {
    const f = liveBuildIntakeFields([0, 2, 0, 1, 0, 0, 0, 0, 3]);
    expect(f.users).toBe(LIVE_BUILD_QUESTIONS[1].options[2]);
    expect(f.dataSources).toBe(LIVE_BUILD_QUESTIONS[3].options[1]);
    expect(f.doneDefinition).toBe(LIVE_BUILD_QUESTIONS[8].options[3]);
    expect(liveBuildIntakeFields([]).doneDefinition).toBe(LIVE_BUILD_QUESTIONS[8].options[0]);
  });

  describe('question sets', () => {
    it('every set has ten questions, four options each, the same keys and labels, and no banned words or dashes', () => {
      for (const [id, qs] of Object.entries(QUESTION_SETS)) {
        expect(qs).toHaveLength(QUESTION_COUNT);
        qs.forEach((q, i) => {
          expect(q.key).toBe(DEC3_QUESTIONS[i].key);
          expect(q.label).toBe(DEC3_QUESTIONS[i].label);
          expect(q.options).toHaveLength(4);
          for (const t of [q.question, ...q.options]) {
            expect(t).not.toMatch(/\bfree\b|\bguaranteed?\b/i);
            expect(t).not.toMatch(/[\u2013\u2014]/);
          }
        });
        expect(id).toMatch(/^dec\d+$/);
      }
    });

    it('the Dec 17 set is fresh: no question or answer repeats one from Dec 3', () => {
      const old = new Set(DEC3_QUESTIONS.flatMap((q) => [q.question, ...q.options]));
      for (const q of DEC17_QUESTIONS) for (const t of [q.question, ...q.options]) expect(old.has(t)).toBe(false);
    });

    it('new sessions get the Dec 17 set and LIVE_BUILD_QUESTIONS is the current set', () => {
      expect(CURRENT_QUESTION_SET).toBe('dec17');
      expect(LIVE_BUILD_QUESTIONS).toBe(DEC17_QUESTIONS);
    });

    it('a row from before sets existed reads as the Dec 3 set; a new session as the current; a pinned row keeps its own', () => {
      expect(resolveQuestionSet(null, true)).toBe('dec3');
      expect(resolveQuestionSet(undefined, false)).toBe('dec17');
      expect(resolveQuestionSet('dec3', true)).toBe('dec3');
      expect(resolveQuestionSet('dec17', true)).toBe('dec17');
      expect(resolveQuestionSet('nonsense', true)).toBe('dec3');
    });

    it('questionsFor falls back to the legacy set for an unknown id instead of throwing', () => {
      expect(questionsFor('dec17')).toBe(DEC17_QUESTIONS);
      expect(questionsFor('nope')).toBe(DEC3_QUESTIONS);
      expect(questionsFor(null)).toBe(DEC3_QUESTIONS);
    });

    it('composes the idea from the session\'s own set', () => {
      const chosen = [1, 0, 0, 0, 0, 0, 0, 0, 2, 0];
      expect(composeLiveBuildIdea(chosen, DEC3_QUESTIONS)).toContain(DEC3_QUESTIONS[0].options[1]);
      expect(composeLiveBuildIdea(chosen, DEC17_QUESTIONS)).toContain(DEC17_QUESTIONS[0].options[1]);
      expect(liveBuildIntakeFields(chosen, DEC17_QUESTIONS).doneDefinition).toBe(DEC17_QUESTIONS[8].options[2]);
    });

    it('the Dec 17 deck polls carry exactly the backend Dec 17 set (questions.json)', () => {
      const file = path.join(__dirname, '../../../scripts/session-decks/openhouse-dec17-deck/questions.json');
      const deck = JSON.parse(fs.readFileSync(file, 'utf8')) as Array<{ key: string; short: string; question: string; label: string; options: string[] }>;
      expect(deck).toEqual(DEC17_QUESTIONS.map((q) => ({ key: q.key, short: q.short, question: q.question, label: q.label, options: q.options })));
    });
  });
});
