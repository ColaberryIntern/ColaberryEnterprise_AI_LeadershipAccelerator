import { builderFirstName, builderRole, caseWord } from '../builderDisplayName';

/** Every name below is one the hire.refactored.ai directory actually held on 2026-12-23. */
describe('builder first name, as an Explorer email may say it', () => {
  it.each([
    ['OBI, ANAMELECHI. K', 'Anamelechi'],
    ['OBI, ANAMELECHI. K.', 'Anamelechi'],
    ['SAmrawit mekonen', 'Samrawit'],
    ['Kesetebirhan Delele', 'Kesetebirhan'],
    ['Megan Dimiyo-Mbenoun', 'Megan'],
    ['Quincy Nkwain Ninying', 'Quincy'],
    ['  harpreet kaur ', 'Harpreet'],
  ])('%s -> %s', (raw, want) => expect(builderFirstName(raw)).toBe(want));

  it('leaves a deliberate mixed case alone and cases hyphen parts separately', () => {
    expect(caseWord('McDonald')).toBe('McDonald');
    expect(caseWord('DeShawn')).toBe('DeShawn');
    expect(caseWord('dimiyo-mbenoun')).toBe('Dimiyo-Mbenoun');
    expect(caseWord("O'NEIL")).toBe("O'Neil");
  });

  it('never invents a name: nothing readable comes back as it was', () => {
    expect(builderFirstName('')).toBe('');
    expect(builderFirstName('---')).toBe('---');
    expect(builderFirstName('Smith,')).toBe('Smith');
  });
});

describe('builder role casing', () => {
  it('re-cases a role typed in capitals and keeps acronyms', () => {
    expect(builderRole('AI SYSTEMS ARCHITECT')).toBe('AI Systems Architect');
    expect(builderRole('AI LEADERSHIP ACCELERATOR — QA')).toBe('AI Leadership Accelerator — QA');
  });
  it('leaves a role already in normal case, and an empty one is null', () => {
    expect(builderRole('Senior Power BI Developer')).toBe('Senior Power BI Developer');
    expect(builderRole(null)).toBeNull();
    expect(builderRole('  ')).toBeNull();
  });
});
