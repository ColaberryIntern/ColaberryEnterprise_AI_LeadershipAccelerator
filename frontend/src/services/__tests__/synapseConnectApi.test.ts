import { groupCode, synapseConnectError } from '../synapseConnectApi';

// SE1.1 (CC-20261205-sch1): the SYNAPSE connect page's plain-English refusals and the code shown for typing.
describe('synapseConnectError', () => {
  it('gives each refusal its own plain sentence and a safe default', () => {
    const seen = new Set([410, 404, 401, 403, 429, undefined, 500].map((s) => synapseConnectError(s)));
    expect(seen.size).toBe(6); // undefined and 500 share the default
    expect(synapseConnectError(410)).toMatch(/already used or has expired/);
    expect(synapseConnectError(undefined)).toBe(synapseConnectError(500));
  });
});

describe('groupCode', () => {
  it('splits the 8-character code into two groups of four', () => {
    expect(groupCode('ABCD2345')).toBe('ABCD 2345');
  });
});
