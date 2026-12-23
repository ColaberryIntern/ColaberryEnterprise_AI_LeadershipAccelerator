const resolveExplorerBrandContext = jest.fn();
jest.mock('../../../explorerIdentity', () => ({ resolveExplorerBrandContext }));

const TRAINING = { tenantId: 't', brandId: '10ebfb01-dc51-450d-bbef-a2c10e42efa8', brandName: 'Colaberry Training', publicUrl: 'https://training.colaberry.com' };
beforeEach(() => resolveExplorerBrandContext.mockReset());

describe('the From name an Explorer email shows in the inbox (Ali, 2026-12-23, option A)', () => {
  it('is "Maya at" the brand, for Colaberry Training', async () => {
    const { resolveExplorerFromName } = await import('../explorerFromName');
    resolveExplorerBrandContext.mockResolvedValue(TRAINING);
    await expect(resolveExplorerFromName()).resolves.toBe('Maya at Colaberry Training');
  });

  it('is null, keeping the old name, when the brand cannot be read', async () => {
    const { resolveExplorerFromName } = await import('../explorerFromName');
    resolveExplorerBrandContext.mockResolvedValue(null);
    await expect(resolveExplorerFromName()).resolves.toBeNull();
    resolveExplorerBrandContext.mockRejectedValue(new Error('db down'));
    await expect(resolveExplorerFromName()).resolves.toBeNull();
  });

  it('cannot break out of the From header', async () => {
    const { fromNameFor } = await import('../explorerFromName');
    expect(fromNameFor('Evil" <x@y.z>\r\nBcc: a@b.c')).toBe('Maya at Evil x@y.zBcc: a@b.c');
    expect(fromNameFor('   ')).toBeNull();
  });
});
