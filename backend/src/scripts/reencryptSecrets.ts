/**
 * Re-encrypt stored secrets with the current ENCRYPTION_KEY.
 *
 * Use this after rotating ENCRYPTION_KEY:
 *   1. Set ENCRYPTION_KEY_PREVIOUS to the old key
 *   2. Set ENCRYPTION_KEY to the new key and bump ENCRYPTION_KEY_ID
 *   3. Run this script
 *   4. Remove ENCRYPTION_KEY_PREVIOUS once every value reports the new key id
 *
 * The script never prints secret values.
 *
 *   npx tsx src/scripts/reencryptSecrets.ts --dry-run
 *   npx tsx src/scripts/reencryptSecrets.ts
 */
import path from 'path';
import dotenv from 'dotenv';
import { prisma } from '../config/database.js';
import { currentEncryptionKeyId, needsReencryption, reencrypt } from '../utils/encryption.js';
import { rewrapTenantAiProviderKeys } from '../services/tenantAiKeys.js';

const EMAIL_SECRET_FIELDS = [
  'clientSecret',
  'refreshToken',
  'accessToken',
  'pass',
  'password',
] as const;

function argFlag(flag: string): boolean {
  return process.argv.includes(flag);
}

function reencryptField(value: unknown): { next: unknown; changed: boolean } {
  if (typeof value !== 'string' || !value) return { next: value, changed: false };
  if (!needsReencryption(value) && value.startsWith('enc:v1:'))
    return { next: value, changed: false };
  if (!value.includes(':')) return { next: value, changed: false };
  return { next: reencrypt(value), changed: true };
}

function reencryptSettings(settings: Record<string, unknown>): {
  next: Record<string, unknown>;
  changed: number;
} {
  let changed = 0;
  const next: Record<string, unknown> = { ...settings };

  const email = next.email;
  if (email && typeof email === 'object') {
    const emailCopy = { ...(email as Record<string, unknown>) };
    for (const blockName of ['smtp', 'gmail', 'outlook'] as const) {
      const block = emailCopy[blockName];
      if (!block || typeof block !== 'object') continue;
      const blockCopy = { ...(block as Record<string, unknown>) };
      for (const field of EMAIL_SECRET_FIELDS) {
        const result = reencryptField(blockCopy[field]);
        if (result.changed) {
          blockCopy[field] = result.next;
          changed += 1;
        }
      }
      emailCopy[blockName] = blockCopy;
    }
    next.email = emailCopy;
  }

  for (const provider of ['xero', 'quickbooks'] as const) {
    const block = next[provider];
    if (!block || typeof block !== 'object') continue;
    const blockCopy = { ...(block as Record<string, unknown>) };
    for (const field of ['refreshToken', 'accessToken', 'idToken'] as const) {
      const result = reencryptField(blockCopy[field]);
      if (result.changed) {
        blockCopy[field] = result.next;
        changed += 1;
      }
    }
    next[provider] = blockCopy;
  }

  return { next, changed };
}

async function main(): Promise<void> {
  if (!process.env.DATABASE_URL) {
    dotenv.config({ path: path.resolve(process.cwd(), '.env') });
  }
  if (!process.env.DATABASE_URL) {
    console.error('DATABASE_URL is not set.');
    process.exit(1);
  }

  const dryRun = argFlag('--dry-run');
  const keyId = currentEncryptionKeyId();
  console.log(`Current encryption key id: ${keyId}`);
  console.log(dryRun ? 'Dry run: no rows will be written.' : 'Writing re-encrypted values.');

  const tenants = await prisma.tenant.findMany({ select: { id: true, settings: true } });
  let tenantFields = 0;
  let tenantsUpdated = 0;
  for (const tenant of tenants) {
    let parsed: Record<string, unknown> = {};
    try {
      parsed = JSON.parse(tenant.settings || '{}') as Record<string, unknown>;
    } catch {
      console.error(`Skipped tenant ${tenant.id}: settings are not valid JSON`);
      continue;
    }
    const { next, changed } = reencryptSettings(parsed);
    if (!changed) continue;
    tenantFields += changed;
    tenantsUpdated += 1;
    if (!dryRun) {
      await prisma.tenant.update({
        where: { id: tenant.id },
        data: { settings: JSON.stringify(next) },
      });
    }
  }

  const users = await prisma.user.findMany({
    where: { twoFactorSecret: { not: null } },
    select: { id: true, twoFactorSecret: true },
  });
  let userSecrets = 0;
  for (const user of users) {
    const result = reencryptField(user.twoFactorSecret);
    if (!result.changed) continue;
    userSecrets += 1;
    if (!dryRun) {
      await prisma.user.update({
        where: { id: user.id },
        data: { twoFactorSecret: String(result.next) },
      });
    }
  }

  const aiKeys = dryRun ? { updated: 0, skipped: 0 } : await rewrapTenantAiProviderKeys();
  if (dryRun) {
    const rows = await prisma.tenantAiProviderKey.findMany({
      select: { wrappedDek: true, encryptionKeyId: true },
    });
    aiKeys.updated = rows.filter(
      (row) => needsReencryption(row.wrappedDek) || row.encryptionKeyId !== keyId
    ).length;
    aiKeys.skipped = rows.length - aiKeys.updated;
  }

  console.log(`Tenants scanned: ${tenants.length}`);
  console.log(
    `Tenant secret fields to rewrite: ${tenantFields} across ${tenantsUpdated} practices`
  );
  console.log(`User two-factor secrets to rewrite: ${userSecrets}`);
  console.log(`Firm AI keys to rewrap: ${aiKeys.updated} (already current: ${aiKeys.skipped})`);
}

main()
  .catch((err: unknown) => {
    const message = err instanceof Error ? err.message : 'Re-encryption could not complete';
    console.error(message);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
