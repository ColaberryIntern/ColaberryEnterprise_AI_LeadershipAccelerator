/** MK3.2 (CC-20261206-ab28): shared fake build-spec fixtures for the ladder tests. All values are obviously fake. */
export const feature = (n: number) => ({ name: `Feature ${n}`, what: `Build fake capability ${n}.`, acceptance: [`Capability ${n} answers within 2 seconds`] });
export const specJson = (features: number, extra: Record<string, unknown> = {}) => JSON.stringify({
  goal: 'Staff find policy answers from their own documents — with sources.', users: ['Support staff'], constraints: ['Runs in the client cloud'],
  acceptance: ['Every answer shows its source'], features: Array.from({ length: features }, (_, i) => feature(i + 1)), ...extra,
});
