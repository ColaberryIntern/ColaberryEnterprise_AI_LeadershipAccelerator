/** 2026-12-03 (Ali: "once I turn it into a tab ... it should only be one task"): a contract names the vetted bid it came from. */
import { bidIdOf } from '../boardQueue';

describe('bidIdOf', () => {
  it('a decoupled gws:<uuid> key is the discovery id of the vetted bid', () => {
    expect(bidIdOf('gws:18c1b2dc-a26d-4011-9734-0ad39c075166')).toBe('18c1b2dc-a26d-4011-9734-0ad39c075166');
  });
  it('a canonical op:gov: id, an empty or malformed key has none', () => {
    for (const k of ['op:gov:abc123', '', null, undefined, 'gws:', 'gws:not-a-uuid', 'gws:18c1b2dc-a26d-4011-9734-0ad39c075166x']) expect(bidIdOf(k)).toBeNull();
  });
});
