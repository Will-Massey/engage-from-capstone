const prismaMock = {
  tenant: { findFirst: jest.fn(), update: jest.fn() },
  tenantAiProviderKey: {
    findMany: jest.fn(),
    findUnique: jest.fn(),
    upsert: jest.fn(),
    delete: jest.fn(),
    update: jest.fn(),
  },
  activityLog: { create: jest.fn() },
};

jest.mock('../../config/database.js', () => ({ prisma: prismaMock }));

import {
  lastFourOf,
  looksLikeProviderKey,
  parseTenantAiSettings,
  saveTenantAiProviderKey,
  validateProviderKey,
} from '../tenantAiKeys';

const SYNTHETIC_KEY = 'xai-test-key-not-real-9f3a';

describe('tenant AI provider keys', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    prismaMock.activityLog.create.mockResolvedValue({});
  });

  it('defaults the platform key fallback to on', () => {
    expect(parseTenantAiSettings('{}').usePlatformKey).toBe(true);
    expect(parseTenantAiSettings(null).usePlatformKey).toBe(true);
    expect(parseTenantAiSettings('{"aiUsePlatformKey":false}').usePlatformKey).toBe(false);
  });

  it('shows only the last four characters', () => {
    expect(lastFourOf(SYNTHETIC_KEY)).toBe('9f3a');
    expect(looksLikeProviderKey(SYNTHETIC_KEY)).toBe(true);
    expect(looksLikeProviderKey('short')).toBe(false);
  });

  it('checks a new key with the provider models endpoint and does not save a rejected key', async () => {
    const fetchImpl = jest.fn().mockResolvedValue({ ok: false, status: 401 });
    await expect(
      validateProviderKey('xai', SYNTHETIC_KEY, fetchImpl as unknown as typeof fetch)
    ).rejects.toMatchObject({
      code: 'AI_KEY_REJECTED',
    });
    expect(fetchImpl).toHaveBeenCalledWith(
      'https://api.x.ai/v1/models',
      expect.objectContaining({
        method: 'GET',
        headers: { Authorization: `Bearer ${SYNTHETIC_KEY}` },
      })
    );
    expect(prismaMock.tenantAiProviderKey.upsert).not.toHaveBeenCalled();
  });

  it('stores an encrypted key and returns only the last four characters', async () => {
    const fetchImpl = jest.fn().mockResolvedValue({ ok: true, status: 200 });
    prismaMock.tenantAiProviderKey.findUnique.mockResolvedValue(null);
    prismaMock.tenantAiProviderKey.upsert.mockImplementation(async ({ create }) => ({
      ...create,
      createdAt: new Date('2026-12-31T10:00:00.000Z'),
      updatedAt: new Date('2026-12-31T10:00:00.000Z'),
    }));

    const saved = await saveTenantAiProviderKey({
      tenantId: 'tenant-1',
      userId: 'user-1',
      provider: 'xai',
      apiKey: SYNTHETIC_KEY,
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });

    expect(saved.lastFour).toBe('9f3a');
    expect(JSON.stringify(saved)).not.toContain(SYNTHETIC_KEY);
    const stored = prismaMock.tenantAiProviderKey.upsert.mock.calls[0][0].create;
    expect(stored.ciphertext).not.toContain(SYNTHETIC_KEY);
    expect(stored.wrappedDek).not.toContain(SYNTHETIC_KEY);
    expect(stored.keyLastFour).toBe('9f3a');
    const audit = prismaMock.activityLog.create.mock.calls[0][0].data;
    expect(audit.action).toBe('AI_PROVIDER_KEY_ADDED');
    expect(JSON.stringify(audit)).not.toContain(SYNTHETIC_KEY);
  });
});
