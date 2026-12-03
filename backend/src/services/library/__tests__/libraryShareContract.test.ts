import path from 'path';
import { assertShareContract, FIELD_LABELS, missingFields, promptNameProblem, REQUIRED_FIELDS } from '../libraryShareContract';
import type { ShareInput } from '../libraryTypes';

/**
 * SYNAPSE Tool Standard gaps G1 and G4 (2026-12-03, CC-20261201-hn2n): the server requires what the board requires, and
 * a prompt name is measured one way on both sides.
 */
const SKILL_FIELDS = { description: 'Turns a session into a brief', howToUse: '1. Type /team-brief', example: 'Input: a session', whyYouUseIt: 'Saves time' };
const PROMPT_FIELDS = { description: 'Summarize the week', whyYouUseIt: 'Saves time' };
const skill = (fields: Record<string, string> = SKILL_FIELDS): ShareInput => ({ type: 'skill', name: 'team-brief', fields, files: [{ path: 'SKILL.md', text: 'x' }] });
const prompt = (name = 'Weekly summary', fields: Record<string, string> = PROMPT_FIELDS): ShareInput => ({ type: 'prompt', name, fields, files: [{ path: 'prompt.md', text: 'x' }] });
const refusal = (s: ShareInput) => { try { assertShareContract(s); return null; } catch (e) { return e as { name: string; errorClass: string; message: string }; } };

describe('G1: required fields', () => {
  test('a complete skill and a complete prompt pass (expectedOutput and example are optional for a prompt)', () => {
    expect(refusal(skill())).toBeNull();
    expect(refusal(prompt())).toBeNull();
  });
  test.each(Object.keys(SKILL_FIELDS))('a skill missing %s is FieldsMissing, naming the label only', (k) => {
    const fields: Record<string, string> = { ...SKILL_FIELDS, [k]: 'SECRET-TEXT-ELSEWHERE' };
    delete fields[k];
    const r = refusal(skill(fields));
    expect(r).toMatchObject({ name: 'LibraryRefused', errorClass: 'FieldsMissing' });
    expect(r!.message).toBe(`Fill in: ${FIELD_LABELS[k]}.`);
  });
  test.each(['description', 'whyYouUseIt'])('a prompt with %s only spaces and line breaks is FieldsMissing', (k) => {
    expect(refusal(prompt('Weekly summary', { ...PROMPT_FIELDS, [k]: ' \n\t \r\n ' }))).toMatchObject({ errorClass: 'FieldsMissing' });
  });
  test('every missing field is named, in the form order; no field text is ever in the message', () => {
    const r = refusal(skill({ example: 'sk-live-should-not-echo' }));
    expect(r!.message).toBe('Fill in: Description, How to use it, Why you use it.');
    expect(r!.message).not.toContain('sk-live');
  });
  test('a share with no fields object is refused, not thrown past', () => {
    expect(refusal({ type: 'prompt', name: 'x', fields: undefined as never, files: [] })).toMatchObject({ errorClass: 'FieldsMissing' });
  });
  test('missing fields are reported before a bad name', () => {
    expect(refusal(prompt('a\tb', {}))).toMatchObject({ errorClass: 'FieldsMissing' });
  });
});

describe('G1 parity: the server requires exactly what the board requires', () => {
  // The fixtures copy of the board's libshareprep.js (byte-identical to the live board; see fixtures/board-library/SOURCE.json).
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const board = require(path.join(__dirname, '../../../routes/__tests__/fixtures/board-library/libshareprep.js')) as {
    formFields: (type: string, given: Record<string, string>) => { missing: string[] }; LABELS: Record<string, string> };
  test.each(['skill', 'prompt'] as const)('%s: the board reports the same labels missing for an empty form', (type) => {
    expect(board.formFields(type, {}).missing).toEqual(REQUIRED_FIELDS[type].map((k) => board.LABELS[k]));
    expect(missingFields({ type, fields: {} })).toEqual(board.formFields(type, {}).missing);
  });
});

describe('G4: one measure for a prompt name', () => {
  const at = (n: number, ch = 'a') => ch.repeat(n);
  test('80 characters pass and 81 are refused; an emoji counts once', () => {
    expect(refusal(prompt(at(80)))).toBeNull();
    expect(refusal(prompt(at(81)))).toMatchObject({ errorClass: 'NameInvalid' });
    expect(refusal(prompt('😀'.repeat(80)))).toBeNull(); // 160 UTF-16 units, 80 code points
    expect(refusal(prompt('😀'.repeat(81)))).toMatchObject({ errorClass: 'NameInvalid' });
  });
  test('the name is trimmed first, the way the server stores it', () => {
    expect(refusal(prompt(`  ${at(80)}  `))).toBeNull();
    expect(refusal(prompt('   '))).toMatchObject({ errorClass: 'NameInvalid' });
  });
  test.each([['a tab', 'Weekly\tsummary'], ['a newline', 'Weekly\nsummary'], ['a carriage return', 'Weekly\rsummary'],
    ['a line separator', 'Weekly summary'], ['a paragraph separator', 'Weekly summary'], ['a NUL', 'Weekly\u0000summary']])(
    '%s inside the name is NameInvalid', (_what, name) => {
      expect(refusal(prompt(name))).toMatchObject({ errorClass: 'NameInvalid' });
    });
  test('a skill name is not judged here (the safety check\'s team- pattern does that)', () => {
    expect(promptNameProblem('skill', 'Not\ta team name')).toBe('');
    expect(refusal({ ...skill(), name: 'x'.repeat(200) })).toBeNull();
  });
});
