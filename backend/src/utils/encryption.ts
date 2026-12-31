import crypto from 'crypto';

const MIN_KEY_LENGTH = 32;
const ALGORITHM = 'aes-256-gcm';
const IV_LENGTH = 16;
const VERSION_PREFIX = 'enc:v1:';
const KEY_ID_RE = /^[A-Za-z0-9_-]{1,32}$/;
const LEGACY_KEY_ID = 'legacy';

type KeyRecord = { id: string; material: string };

function readEnv(name: string): string | undefined {
  const value = process.env[name]?.trim();
  return value ? value : undefined;
}

function assertProductionKey(name: string, value: string | undefined, required: boolean): void {
  if (!value) {
    if (required && process.env.NODE_ENV === 'production') {
      throw new Error(`${name} environment variable is required in production`);
    }
    return;
  }
  if (process.env.NODE_ENV === 'production' && value.length < MIN_KEY_LENGTH) {
    throw new Error(
      `${name} must be at least ${MIN_KEY_LENGTH} characters in production (got ${value.length})`
    );
  }
}

const ENCRYPTION_KEY = readEnv('ENCRYPTION_KEY');
assertProductionKey('ENCRYPTION_KEY', ENCRYPTION_KEY, true);

if (!ENCRYPTION_KEY) {
  console.warn(
    '[encryption] ENCRYPTION_KEY not set — using ephemeral dev key (not for production)'
  );
}

const previousKey = readEnv('ENCRYPTION_KEY_PREVIOUS');
if (previousKey) {
  assertProductionKey('ENCRYPTION_KEY_PREVIOUS', previousKey, false);
}

function parseKeyId(raw: string | undefined, fallback: string): string {
  const id = (raw || fallback).trim();
  if (!KEY_ID_RE.test(id)) {
    throw new Error('ENCRYPTION_KEY_ID must be 1 to 32 letters, digits, underscores or hyphens');
  }
  return id;
}

function parseExtraKeys(): KeyRecord[] {
  const raw = readEnv('ENCRYPTION_KEYS');
  if (!raw) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error('ENCRYPTION_KEYS must be a JSON object of key id to key material');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('ENCRYPTION_KEYS must be a JSON object of key id to key material');
  }
  const records: KeyRecord[] = [];
  for (const [id, material] of Object.entries(parsed as Record<string, unknown>)) {
    if (!KEY_ID_RE.test(id) || typeof material !== 'string' || !material.trim()) {
      throw new Error('ENCRYPTION_KEYS entries must use a valid key id and a non-empty key');
    }
    if (process.env.NODE_ENV === 'production' && material.trim().length < MIN_KEY_LENGTH) {
      throw new Error(`ENCRYPTION_KEYS entry ${id} must be at least ${MIN_KEY_LENGTH} characters`);
    }
    records.push({ id, material: material.trim() });
  }
  return records;
}

const currentKeyMaterial =
  ENCRYPTION_KEY || crypto.createHash('sha256').update('engage-dev-encryption-key').digest('hex');

const currentKeyId = parseKeyId(readEnv('ENCRYPTION_KEY_ID'), '1');
const previousKeyId = previousKey
  ? parseKeyId(readEnv('ENCRYPTION_KEY_PREVIOUS_ID'), LEGACY_KEY_ID)
  : null;

function keyRing(): KeyRecord[] {
  const records: KeyRecord[] = [{ id: currentKeyId, material: currentKeyMaterial }];
  if (previousKey && previousKeyId && previousKeyId !== currentKeyId) {
    records.push({ id: previousKeyId, material: previousKey });
  }
  for (const extra of parseExtraKeys()) {
    if (!records.some((row) => row.id === extra.id)) records.push(extra);
  }
  return records;
}

const deriveKey = (key: string): Buffer => {
  return crypto.createHash('sha256').update(key).digest();
};

function materialForId(keyId: string): string | null {
  return keyRing().find((row) => row.id === keyId)?.material ?? null;
}

function decryptWithMaterial(
  material: string,
  ivHex: string,
  tagHex: string,
  cipherHex: string,
  aad?: string
): string {
  const iv = Buffer.from(ivHex, 'hex');
  const authTag = Buffer.from(tagHex, 'hex');
  const key = deriveKey(material);
  const decipher = crypto.createDecipheriv(ALGORITHM, key, iv);
  if (aad) decipher.setAAD(Buffer.from(aad, 'utf8'));
  decipher.setAuthTag(authTag);
  let decrypted = decipher.update(cipherHex, 'hex', 'utf8');
  decrypted += decipher.final('utf8');
  return decrypted;
}

function decryptVersioned(
  material: string,
  keyId: string,
  ivHex: string,
  tagHex: string,
  cipherHex: string
): string {
  try {
    return decryptWithMaterial(material, ivHex, tagHex, cipherHex, keyId);
  } catch {
    // Rows written before key-id AAD still decrypt with the named key only.
    return decryptWithMaterial(material, ivHex, tagHex, cipherHex);
  }
}

function tryDecryptWithRing(ivHex: string, tagHex: string, cipherHex: string): string {
  let lastError: unknown;
  for (const record of keyRing()) {
    try {
      return decryptWithMaterial(record.material, ivHex, tagHex, cipherHex);
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError instanceof Error ? lastError : new Error('Could not decrypt data');
}

export function currentEncryptionKeyId(): string {
  return currentKeyId;
}

export function isVersionedCiphertext(value: string): boolean {
  return value.startsWith(VERSION_PREFIX);
}

export function ciphertextKeyId(value: string): string | null {
  if (!isVersionedCiphertext(value)) return null;
  const parts = value.split(':');
  return parts.length === 6 ? parts[2] : null;
}

export function needsReencryption(value: string): boolean {
  if (!value) return false;
  if (!value.includes(':')) return false;
  if (!isVersionedCiphertext(value)) return true;
  return ciphertextKeyId(value) !== currentKeyId;
}

/**
 * Encrypt sensitive data (like OAuth credentials).
 * New values carry a key id so ENCRYPTION_KEY can be rotated.
 */
export function encrypt(text: string): string {
  if (!text) return '';

  try {
    const iv = crypto.randomBytes(IV_LENGTH);
    const key = deriveKey(currentKeyMaterial);
    const cipher = crypto.createCipheriv(ALGORITHM, key, iv);
    cipher.setAAD(Buffer.from(currentKeyId, 'utf8'));

    let encrypted = cipher.update(text, 'utf8', 'hex');
    encrypted += cipher.final('hex');

    const authTag = cipher.getAuthTag();

    return `${VERSION_PREFIX}${currentKeyId}:${iv.toString('hex')}:${authTag.toString('hex')}:${encrypted}`;
  } catch (error) {
    console.error(
      'Encryption could not complete:',
      error instanceof Error ? error.message : 'unknown'
    );
    throw new Error('Could not encrypt data');
  }
}

/**
 * Decrypt sensitive data.
 * Accepts versioned values, the earlier iv:tag:ciphertext form, and legacy plain text.
 */
export function decrypt(encryptedData: string): string {
  if (!encryptedData) return '';

  if (!encryptedData.includes(':')) {
    return encryptedData;
  }

  try {
    if (isVersionedCiphertext(encryptedData)) {
      const parts = encryptedData.split(':');
      if (parts.length !== 6 || parts[0] !== 'enc' || parts[1] !== 'v1') {
        throw new Error('Invalid encrypted data format');
      }
      const keyId = parts[2];
      const material = materialForId(keyId);
      if (!material) {
        throw new Error('Unknown encryption key id');
      }
      return decryptVersioned(material, keyId, parts[3], parts[4], parts[5]);
    }

    const parts = encryptedData.split(':');
    if (parts.length !== 3) {
      throw new Error('Invalid encrypted data format');
    }

    return tryDecryptWithRing(parts[0], parts[1], parts[2]);
  } catch (error) {
    console.error(
      'Decryption could not complete:',
      error instanceof Error ? error.message : 'unknown'
    );
    throw new Error('Could not decrypt data');
  }
}

export function reencrypt(encryptedData: string): string {
  if (!encryptedData) return '';
  if (!needsReencryption(encryptedData) && isVersionedCiphertext(encryptedData)) {
    return encryptedData;
  }
  return encrypt(decrypt(encryptedData));
}

/**
 * Encrypt an object (like OAuth credentials)
 */
export function encryptObject(obj: Record<string, string>): Record<string, string> {
  const encrypted: Record<string, string> = {};

  for (const [key, value] of Object.entries(obj)) {
    if (['clientSecret', 'refreshToken', 'accessToken', 'pass', 'password'].includes(key)) {
      encrypted[key] = encrypt(value);
    } else {
      encrypted[key] = value;
    }
  }

  return encrypted;
}

/**
 * Decrypt an object
 */
export function decryptObject(obj: Record<string, string>): Record<string, string> {
  const decrypted: Record<string, string> = {};

  for (const [key, value] of Object.entries(obj)) {
    if (['clientSecret', 'refreshToken', 'accessToken', 'pass', 'password'].includes(key)) {
      decrypted[key] = decrypt(value);
    } else {
      decrypted[key] = value;
    }
  }

  return decrypted;
}

export default { encrypt, decrypt, encryptObject, decryptObject };
