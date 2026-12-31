/**
 * Per-practice AI provider keys.
 * The plaintext key is accepted once, checked with the provider, then stored
 * with envelope encryption. Reads return only the last four characters.
 */
import crypto from 'crypto';
import { prisma } from '../config/database.js';
import { ApiError } from '../middleware/errorHandler.js';
import {
  currentEncryptionKeyId,
  decrypt,
  encrypt,
  needsReencryption,
  reencrypt,
} from '../utils/encryption.js';
import type { AiProvider } from './ai/aiCredentials.js';

export const AI_KEY_ADMIN_ROLES = ['ADMIN', 'PARTNER', 'MD'] as const;
export const SUPPORTED_AI_PROVIDERS: AiProvider[] = ['xai', 'openai'];

const PLACEHOLDER_PREFIXES = ['sk-your', 'xai-your', 'your_api', 'changeme'];
const MIN_KEY_LENGTH = 16;

export type PublicAiProviderKey = {
  provider: AiProvider;
  lastFour: string;
  createdAt: string;
  updatedAt: string;
};

export type TenantAiKeyStatus = {
  keys: PublicAiProviderKey[];
  usePlatformKey: boolean;
  platformFallbackDefault: true;
};

function isSupportedProvider(value: string): value is AiProvider {
  return value === 'xai' || value === 'openai';
}

export function lastFourOf(secret: string): string {
  const trimmed = secret.trim();
  return trimmed.slice(-4);
}

export function looksLikeProviderKey(secret: string): boolean {
  const key = secret.trim();
  if (key.length < MIN_KEY_LENGTH) return false;
  const lower = key.toLowerCase();
  return !PLACEHOLDER_PREFIXES.some((prefix) => lower.startsWith(prefix));
}

function sealSecret(plain: string): {
  wrappedDek: string;
  ciphertext: string;
  encryptionKeyId: string;
} {
  const dek = crypto.randomBytes(32);
  const iv = crypto.randomBytes(16);
  const cipher = crypto.createCipheriv('aes-256-gcm', dek, iv);
  const encrypted = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    wrappedDek: encrypt(dek.toString('hex')),
    ciphertext: `${iv.toString('hex')}:${tag.toString('hex')}:${encrypted.toString('hex')}`,
    encryptionKeyId: currentEncryptionKeyId(),
  };
}

function openSecret(wrappedDek: string, ciphertext: string): string {
  const dekHex = decrypt(wrappedDek);
  const dek = Buffer.from(dekHex, 'hex');
  const parts = ciphertext.split(':');
  if (parts.length !== 3) {
    throw new Error('Could not read the stored provider key');
  }
  const decipher = crypto.createDecipheriv('aes-256-gcm', dek, Buffer.from(parts[0], 'hex'));
  decipher.setAuthTag(Buffer.from(parts[1], 'hex'));
  const plain = Buffer.concat([decipher.update(Buffer.from(parts[2], 'hex')), decipher.final()]);
  return plain.toString('utf8');
}

export function parseTenantAiSettings(settingsJson?: string | null): { usePlatformKey: boolean } {
  try {
    const parsed = JSON.parse(settingsJson || '{}') as { aiUsePlatformKey?: unknown };
    if (parsed.aiUsePlatformKey === false) return { usePlatformKey: false };
  } catch {
    /* default on */
  }
  return { usePlatformKey: true };
}

export async function getTenantAiKeyStatus(tenantId: string): Promise<TenantAiKeyStatus> {
  const [tenant, rows] = await Promise.all([
    prisma.tenant.findFirst({ where: { id: tenantId }, select: { settings: true } }),
    prisma.tenantAiProviderKey.findMany({
      where: { tenantId },
      orderBy: { provider: 'asc' },
      select: {
        provider: true,
        keyLastFour: true,
        createdAt: true,
        updatedAt: true,
      },
    }),
  ]);

  return {
    keys: rows
      .filter((row) => isSupportedProvider(row.provider))
      .map((row) => ({
        provider: row.provider as AiProvider,
        lastFour: row.keyLastFour,
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
      })),
    usePlatformKey: parseTenantAiSettings(tenant?.settings).usePlatformKey,
    platformFallbackDefault: true,
  };
}

export async function loadFirmProviderSecret(
  tenantId: string,
  provider: AiProvider
): Promise<string | null> {
  const row = await prisma.tenantAiProviderKey.findUnique({
    where: { tenantId_provider: { tenantId, provider } },
    select: { wrappedDek: true, ciphertext: true },
  });
  if (!row) return null;
  return openSecret(row.wrappedDek, row.ciphertext);
}

export async function listFirmProviders(tenantId: string): Promise<AiProvider[]> {
  const rows = await prisma.tenantAiProviderKey.findMany({
    where: { tenantId },
    select: { provider: true },
  });
  return rows.map((row) => row.provider).filter(isSupportedProvider);
}

function providerModelsUrl(provider: AiProvider): string {
  if (provider === 'xai') {
    return `${(process.env.XAI_BASE_URL?.trim() || 'https://api.x.ai/v1').replace(/\/$/, '')}/models`;
  }
  return `${(process.env.OPENAI_BASE_URL?.trim() || 'https://api.openai.com/v1').replace(/\/$/, '')}/models`;
}

export async function validateProviderKey(
  provider: AiProvider,
  apiKey: string,
  fetchImpl: typeof fetch = fetch
): Promise<void> {
  if (!looksLikeProviderKey(apiKey)) {
    throw new ApiError('AI_KEY_INVALID', 'Enter a valid provider key.', 400);
  }

  let response: Response;
  try {
    response = await fetchImpl(providerModelsUrl(provider), {
      method: 'GET',
      headers: { Authorization: `Bearer ${apiKey.trim()}` },
    });
  } catch {
    throw new ApiError(
      'AI_KEY_UNCHECKED',
      'The provider could not be reached to check this key. Try again shortly.',
      502
    );
  }

  if (response.status === 401 || response.status === 403) {
    throw new ApiError('AI_KEY_REJECTED', 'The provider did not accept this key.', 400);
  }
  if (!response.ok) {
    throw new ApiError(
      'AI_KEY_UNCHECKED',
      'The provider could not confirm this key. Try again shortly.',
      502
    );
  }
}

async function writeAudit(input: {
  tenantId: string;
  userId?: string;
  action: string;
  provider: AiProvider;
  lastFour: string;
}): Promise<void> {
  await prisma.activityLog.create({
    data: {
      tenantId: input.tenantId,
      userId: input.userId,
      action: input.action,
      entityType: 'AI_PROVIDER_KEY',
      entityId: `${input.tenantId}:${input.provider}`,
      description: `${input.provider} key ending ${input.lastFour}`,
      metadata: JSON.stringify({
        provider: input.provider,
        lastFour: input.lastFour,
      }),
    },
  });
}

export async function saveTenantAiProviderKey(input: {
  tenantId: string;
  userId?: string;
  provider: string;
  apiKey: string;
  fetchImpl?: typeof fetch;
}): Promise<PublicAiProviderKey> {
  if (!isSupportedProvider(input.provider)) {
    throw new ApiError('AI_PROVIDER_UNSUPPORTED', 'Choose xAI or OpenAI.', 400);
  }
  const apiKey = input.apiKey.trim();
  await validateProviderKey(input.provider, apiKey, input.fetchImpl);

  const existing = await prisma.tenantAiProviderKey.findUnique({
    where: { tenantId_provider: { tenantId: input.tenantId, provider: input.provider } },
    select: { id: true },
  });

  const sealed = sealSecret(apiKey);
  const lastFour = lastFourOf(apiKey);
  const row = await prisma.tenantAiProviderKey.upsert({
    where: { tenantId_provider: { tenantId: input.tenantId, provider: input.provider } },
    create: {
      tenantId: input.tenantId,
      provider: input.provider,
      wrappedDek: sealed.wrappedDek,
      ciphertext: sealed.ciphertext,
      encryptionKeyId: sealed.encryptionKeyId,
      keyLastFour: lastFour,
      createdByUserId: input.userId,
    },
    update: {
      wrappedDek: sealed.wrappedDek,
      ciphertext: sealed.ciphertext,
      encryptionKeyId: sealed.encryptionKeyId,
      keyLastFour: lastFour,
    },
  });

  await writeAudit({
    tenantId: input.tenantId,
    userId: input.userId,
    action: existing ? 'AI_PROVIDER_KEY_ROTATED' : 'AI_PROVIDER_KEY_ADDED',
    provider: input.provider,
    lastFour,
  });

  return {
    provider: input.provider,
    lastFour: row.keyLastFour,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export async function revokeTenantAiProviderKey(input: {
  tenantId: string;
  userId?: string;
  provider: string;
}): Promise<{ revoked: boolean }> {
  if (!isSupportedProvider(input.provider)) {
    throw new ApiError('AI_PROVIDER_UNSUPPORTED', 'Choose xAI or OpenAI.', 400);
  }
  const existing = await prisma.tenantAiProviderKey.findUnique({
    where: { tenantId_provider: { tenantId: input.tenantId, provider: input.provider } },
    select: { keyLastFour: true },
  });
  if (!existing) return { revoked: false };

  await prisma.tenantAiProviderKey.delete({
    where: { tenantId_provider: { tenantId: input.tenantId, provider: input.provider } },
  });
  await writeAudit({
    tenantId: input.tenantId,
    userId: input.userId,
    action: 'AI_PROVIDER_KEY_REVOKED',
    provider: input.provider,
    lastFour: existing.keyLastFour,
  });
  return { revoked: true };
}

export async function setTenantPlatformKeyFallback(input: {
  tenantId: string;
  userId?: string;
  usePlatformKey: boolean;
}): Promise<{ usePlatformKey: boolean }> {
  const tenant = await prisma.tenant.findFirst({
    where: { id: input.tenantId },
    select: { settings: true },
  });
  if (!tenant) throw new ApiError('NOT_FOUND', 'Practice not found.', 404);

  let settings: Record<string, unknown> = {};
  try {
    settings = JSON.parse(tenant.settings || '{}') as Record<string, unknown>;
  } catch {
    settings = {};
  }
  settings.aiUsePlatformKey = input.usePlatformKey;
  await prisma.tenant.update({
    where: { id: input.tenantId },
    data: { settings: JSON.stringify(settings) },
  });
  await prisma.activityLog.create({
    data: {
      tenantId: input.tenantId,
      userId: input.userId,
      action: 'AI_PLATFORM_KEY_FALLBACK_UPDATED',
      entityType: 'TENANT',
      entityId: input.tenantId,
      description: input.usePlatformKey
        ? 'Platform AI key fallback switched on'
        : 'Platform AI key fallback switched off',
      metadata: JSON.stringify({ usePlatformKey: input.usePlatformKey }),
    },
  });
  return { usePlatformKey: input.usePlatformKey };
}

export async function rewrapTenantAiProviderKeys(options?: {
  dryRun?: boolean;
  batchSize?: number;
}): Promise<{ updated: number; skipped: number }> {
  const dryRun = options?.dryRun !== false;
  const batchSize = options?.batchSize ?? 50;
  const rows = await prisma.tenantAiProviderKey.findMany({
    select: { id: true, wrappedDek: true, encryptionKeyId: true },
  });
  let updated = 0;
  let skipped = 0;
  const pending: Array<{ id: string; wrappedDek: string }> = [];
  for (const row of rows) {
    if (!needsReencryption(row.wrappedDek) && row.encryptionKeyId === currentEncryptionKeyId()) {
      skipped += 1;
      continue;
    }
    pending.push({ id: row.id, wrappedDek: reencrypt(row.wrappedDek) });
  }
  updated = pending.length;
  if (dryRun || pending.length === 0) return { updated, skipped };

  for (let i = 0; i < pending.length; i += batchSize) {
    const batch = pending.slice(i, i + batchSize);
    await prisma.$transaction(
      batch.map((row) =>
        prisma.tenantAiProviderKey.update({
          where: { id: row.id },
          data: {
            wrappedDek: row.wrappedDek,
            encryptionKeyId: currentEncryptionKeyId(),
          },
        })
      )
    );
  }
  return { updated, skipped };
}
