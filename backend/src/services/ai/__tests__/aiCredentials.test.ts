const prismaMock = {
  tenant: { findFirst: jest.fn() },
  tenantAiProviderKey: { findMany: jest.fn(), findUnique: jest.fn() },
};

jest.mock('../../../config/database.js', () => ({ prisma: prismaMock }));

jest.mock('../../tenantAiKeys.js', () => ({
  listFirmProviders: jest.fn(),
  loadFirmProviderSecret: jest.fn(),
  parseTenantAiSettings: (settingsJson?: string | null) => {
    try {
      const parsed = JSON.parse(settingsJson || '{}') as { aiUsePlatformKey?: unknown };
      if (parsed.aiUsePlatformKey === false) return { usePlatformKey: false };
    } catch {
      /* default on */
    }
    return { usePlatformKey: true };
  },
}));

import { listFirmProviders, loadFirmProviderSecret } from '../../tenantAiKeys.js';
import { resolveAiCredentials, tenantHasAiCredentials } from '../aiCredentials';

describe('AI credential fallback', () => {
  const ORIGINAL = { ...process.env };

  beforeEach(() => {
    jest.clearAllMocks();
    process.env = { ...ORIGINAL, XAI_API_KEY: 'platform-xai-key-not-real' };
    delete process.env.OPENAI_API_KEY;
    delete process.env.AI_PROVIDER;
    (listFirmProviders as jest.Mock).mockResolvedValue([]);
    prismaMock.tenant.findFirst.mockResolvedValue({ settings: '{}' });
  });

  afterAll(() => {
    process.env = ORIGINAL;
  });

  it('uses the platform key when the practice has no key of its own', async () => {
    const resolved = await resolveAiCredentials('tenant-fortis');
    expect(resolved.source).toBe('platform');
    expect(resolved.provider).toBe('xai');
    expect(resolved.apiKey).toBe('platform-xai-key-not-real');
  });

  it('uses the practice key when one is saved', async () => {
    (listFirmProviders as jest.Mock).mockResolvedValue(['openai']);
    (loadFirmProviderSecret as jest.Mock).mockResolvedValue('firm-openai-key-not-real');
    const resolved = await resolveAiCredentials('tenant-1');
    expect(resolved.source).toBe('firm');
    expect(resolved.provider).toBe('openai');
    expect(resolved.apiKey).toBe('firm-openai-key-not-real');
  });

  it('treats a practice key as configured even when the platform key is absent', async () => {
    delete process.env.XAI_API_KEY;
    (listFirmProviders as jest.Mock).mockResolvedValue(['xai']);
    await expect(tenantHasAiCredentials('tenant-1')).resolves.toBe(true);
  });

  it('does not use the platform key when the practice has switched fallback off', async () => {
    prismaMock.tenant.findFirst.mockResolvedValue({
      settings: JSON.stringify({ aiUsePlatformKey: false }),
    });
    await expect(resolveAiCredentials('tenant-1')).rejects.toMatchObject({
      code: 'AI_NOT_CONFIGURED',
    });
  });
});
