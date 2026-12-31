/**
 * Re-encrypt stored secrets with the current ENCRYPTION_KEY.
 *
 * Use this after rotating ENCRYPTION_KEY:
 *   1. Set ENCRYPTION_KEY_PREVIOUS to the old key
 *   2. Set ENCRYPTION_KEY to the new key and bump ENCRYPTION_KEY_ID
 *   3. Run this script (dry-run is the default)
 *   4. Re-run with --apply to write
 *   5. Remove ENCRYPTION_KEY_PREVIOUS once every value reports the new key id
 *
 * The script never prints secret values.
 *
 *   npx tsx src/scripts/reencryptSecrets.ts
 *   npx tsx src/scripts/reencryptSecrets.ts --apply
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

const BATCH_SIZE = 50;

export function wantsApply(argv: string[] = process.argv): boolean {
  return argv.includes('--apply');
}

export function assertRotationKeys(env: NodeJS.ProcessEnv = process.env): void {
  if (!env.ENCRYPTION_KEY?.trim()) {
    throw new Error('ENCRYPTION_KEY is required before re-encryption');
  }
  if (!env.ENCRYPTION_KEY_PREVIOUS?.trim()) {
    throw new Error('ENCRYPTION_KEY_PREVIOUS is required before re-encryption');
  }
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

async function writeBatches<T>(
  rows: T[],
  writeBatch: (batch: T[]) => Promise<void>
): Promise<void> {
  for (let i = 0; i < rows.length; i += BATCH_SIZE) {
    await writeBatch(rows.slice(i, i + BATCH_SIZE));
  }
}

async function main(): Promise<void> {
  if (!process.env.DATABASE_URL) {
    dotenv.config({ path: path.resolve(process.cwd(), '.env') });
  }
  if (!process.env.DATABASE_URL) {
    console.error('DATABASE_URL is not set.');
    process.exit(1);
  }

  assertRotationKeys();

  const apply = wantsApply();
  const keyId = currentEncryptionKeyId();
  console.log(`Current encryption key id: ${keyId}`);
  console.log(apply ? 'Writing re-encrypted values.' : 'Dry run: no rows will be written.');

  const tenants = await prisma.tenant.findMany({ select: { id: true, settings: true } });
  let tenantFields = 0;
  let tenantsUpdated = 0;
  const tenantWrites: Array<{ id: string; settings: string }> = [];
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
    tenantWrites.push({ id: tenant.id, settings: JSON.stringify(next) });
  }

  const users = await prisma.user.findMany({
    where: { twoFactorSecret: { not: null } },
    select: { id: true, twoFactorSecret: true },
  });
  const userWrites: Array<{ id: string; twoFactorSecret: string }> = [];
  for (const user of users) {
    const result = reencryptField(user.twoFactorSecret);
    if (!result.changed) continue;
    userWrites.push({ id: user.id, twoFactorSecret: String(result.next) });
  }

  const aiKeys = await rewrapTenantAiProviderKeys({ dryRun: true, batchSize: BATCH_SIZE });

  if (apply) {
    await writeBatches(tenantWrites, async (batch) => {
      await prisma.$transaction(
        batch.map((row) =>
          prisma.tenant.update({
            where: { id: row.id },
            data: { settings: row.settings },
          })
        )
      );
    });
    await writeBatches(userWrites, async (batch) => {
      await prisma.$transaction(
        batch.map((row) =>
          prisma.user.update({
            where: { id: row.id },
            data: { twoFactorSecret: row.twoFactorSecret },
          })
        )
      );
    });
    await rewrapTenantAiProviderKeys({ dryRun: false, batchSize: BATCH_SIZE });
  }

  console.log(`Tenants scanned: ${tenants.length}`);
  console.log(
    `Tenant secret fields to rewrite: ${tenantFields} across ${tenantsUpdated} practices`
  );
  console.log(`User two-factor secrets to rewrite: ${userWrites.length}`);
  console.log(`Firm AI keys to rewrap: ${aiKeys.updated} (already current: ${aiKeys.skipped})`);
}

const invokedName = process.argv[1] ? path.basename(process.argv[1]) : '';
const invokedDirectly =
  invokedName === 'reencryptSecrets.ts' || invokedName === 'reencryptSecrets.js';

if (invokedDirectly) {
  main()
    .catch((err: unknown) => {
      const message = err instanceof Error ? err.message : 'Re-encryption could not complete';
      console.error(message);
      process.exit(1);
    })
    .finally(async () => {
      await prisma.$disconnect();
    });
}
