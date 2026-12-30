import {
  decidePublishMode,
  getProviderCapabilities,
  IMPLEMENTED_CONNECTORS,
  judgedByConnection,
  SELF_REFRESHING_CONNECTORS,
} from '../providerCapabilities';
import { LIVE_ADAPTER_KEYS } from '../adapterRegistry';

/**
 * Registry facts this PR changes (LNK-2 and the YouTube publisher), pinned so a later edit
 * cannot quietly undo them.
 */

describe('YouTube in the registry', () => {
  it('is implemented and has a live adapter', () => {
    expect(IMPLEMENTED_CONNECTORS.has('youtube')).toBe(true);
    expect(LIVE_ADAPTER_KEYS).toContain('youtube');
  });

  it('is still HANDOFF until LIVE_CONNECTORS names it - merging this switches nothing on', () => {
    const off = decidePublishMode(getProviderCapabilities('youtube'), 'publish', new Set());
    expect(off.mode).toBe('handoff');
    if (off.mode === 'handoff') expect(off.reasons.join(' ')).toMatch(/switched off on this server/);
    const on = decidePublishMode(getProviderCapabilities('youtube'), 'publish', new Set(['youtube']));
    expect(on).toEqual({ mode: 'direct' });
  });

  it('is judged by its connection, because its adapter renews the 1-hour access token', () => {
    expect(SELF_REFRESHING_CONNECTORS.has('youtube')).toBe(true);
    expect(judgedByConnection('youtube')).toBe(true);
  });

  it('LinkedIn, which nothing renews, is still judged by its access token', () => {
    expect(judgedByConnection('linkedin_member')).toBe(false);
    expect(judgedByConnection('linkedin_organization')).toBe(false);
  });

  it('X and TikTok are judged by their connection: their adapters renew their own tokens', () => {
    expect(judgedByConnection('x')).toBe(true);
    expect(judgedByConnection('tiktok')).toBe(true);
  });
});

describe('LinkedIn video aspect ratios (LNK-2)', () => {
  it('accepts 4:5 video on both the personal profile and the Page', () => {
    expect(getProviderCapabilities('linkedin_member').video?.aspectRatios).toContain('4:5');
    expect(getProviderCapabilities('linkedin_organization').video?.aspectRatios).toContain('4:5');
  });

  it('the LinkedIn Page is still review-gated - 4:5 does not switch it on', () => {
    const mode = decidePublishMode(getProviderCapabilities('linkedin_organization'), 'publish', new Set(['linkedin_organization']));
    expect(mode.mode).toBe('handoff');
  });
});
