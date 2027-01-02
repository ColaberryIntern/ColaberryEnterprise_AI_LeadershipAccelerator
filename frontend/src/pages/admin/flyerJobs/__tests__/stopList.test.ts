import { parseStop, parseStops, stopsProblem, stopsToText } from '../stopList';

/** FJ4: pasted text to stops. Places are made up. */
describe('parseStop', () => {
  it.each([
    ['Sample Coffee, 100 Sample St, Plano, TX 75075', 'Sample Coffee', '100 Sample St, Plano, TX 75075'],
    ['Smith, Jones and Co\t5 Main St, Plano', 'Smith, Jones and Co', '5 Main St, Plano'],
    ['Gym\t5 Main St\tPlano\tTX', 'Gym', '5 Main St, Plano, TX'],
    ['Gym | 5 Main St, Plano', 'Gym', '5 Main St, Plano'],
    ['3. Gym, 5 Main St', 'Gym', '5 Main St'],
    ['12) Gym, 5 Main St', 'Gym', '5 Main St'],
    ['100 Sample St, Plano', '100 Sample St', '100 Sample St, Plano'],
    ['7-Eleven, 5 Main St', '7-Eleven', '5 Main St'],
    ['5 Main St', '5 Main St', '5 Main St'],
    ['Gym,', 'Gym', 'Gym'],
  ])('%j', (line, name, address) => { expect(parseStop(line)).toEqual({ name, address }); });
});
it('skips blank lines, reads Windows line ends, and survives a round trip through the edit box', () => {
  const stops = parseStops('Gym, 5 Main St\r\n\r\n  \nSmith, Jones and Co\t9 Oak Ave, Plano\n');
  expect(stops).toHaveLength(2);
  expect(parseStops(stopsToText([...stops, null]))).toEqual(stops);
});
it('names the first problem', () => {
  const s = { name: 'a', address: 'b' };
  expect(stopsProblem([s, s], 2)).toBeNull();
  expect(stopsProblem([s, s, s], 2)).toBe('There are 3 stops, and this job can hold 2.');
  expect(stopsProblem([s, { name: 'a', address: 'x'.repeat(301) }], 5)).toBe('Stop 2 is too long.');
});
