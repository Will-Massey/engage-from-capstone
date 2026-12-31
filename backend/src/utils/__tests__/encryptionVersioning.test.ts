import crypto from 'crypto';

describe('versioned encryption', () => {
  const ORIGINAL = { ...process.env };

  beforeEach(() => {
    process.env = { ...ORIGINAL };
    jest.resetModules();
  });

  afterEach(() => {
    process.env = { ...ORIGINAL };
    jest.resetModules();
  });

  async function loadEncryption() {
    return import('../encryption.js');
  }

  function legacyEncrypt(plain: string, material: string): string {
    const key = crypto.createHash('sha256').update(material).digest();
    const iv = crypto.randomBytes(16);
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    let encrypted = cipher.update(plain, 'utf8', 'hex');
    encrypted += cipher.final('hex');
    return `${iv.toString('hex')}:${cipher.getAuthTag().toString('hex')}:${encrypted}`;
  }

  it('writes a key id and still decrypts the earlier iv:tag:ciphertext form', async () => {
    process.env.NODE_ENV = 'test';
    process.env.ENCRYPTION_KEY = 'a'.repeat(32);
    process.env.ENCRYPTION_KEY_ID = '1';
    const { encrypt, decrypt } = await loadEncryption();

    const versioned = encrypt('mailbox-secret');
    expect(versioned.startsWith('enc:v1:1:')).toBe(true);
    expect(decrypt(versioned)).toBe('mailbox-secret');

    const legacy = legacyEncrypt('mailbox-secret', process.env.ENCRYPTION_KEY);
    expect(decrypt(legacy)).toBe('mailbox-secret');
  });

  it('decrypts a legacy value with the previous key after rotation', async () => {
    const oldKey = 'b'.repeat(32);
    const newKey = 'c'.repeat(32);
    const legacy = legacyEncrypt('refresh-token', oldKey);

    process.env.NODE_ENV = 'test';
    process.env.ENCRYPTION_KEY = newKey;
    process.env.ENCRYPTION_KEY_ID = '2';
    process.env.ENCRYPTION_KEY_PREVIOUS = oldKey;
    process.env.ENCRYPTION_KEY_PREVIOUS_ID = '1';

    const { decrypt, reencrypt, needsReencryption } = await loadEncryption();
    expect(decrypt(legacy)).toBe('refresh-token');
    expect(needsReencryption(legacy)).toBe(true);
    const rotated = reencrypt(legacy);
    expect(rotated.startsWith('enc:v1:2:')).toBe(true);
    expect(decrypt(rotated)).toBe('refresh-token');
  });

  it('refuses an unknown key id instead of trying the rest of the key ring', async () => {
    process.env.NODE_ENV = 'test';
    process.env.ENCRYPTION_KEY = 'e'.repeat(32);
    process.env.ENCRYPTION_KEY_ID = '1';
    const first = await loadEncryption();
    const versioned = first.encrypt('mailbox-secret');

    jest.resetModules();
    process.env.ENCRYPTION_KEY = 'f'.repeat(32);
    process.env.ENCRYPTION_KEY_ID = '2';
    delete process.env.ENCRYPTION_KEY_PREVIOUS;
    const second = await loadEncryption();
    expect(() => second.decrypt(versioned)).toThrow(/Could not decrypt data/);
  });

  it('still decrypts a versioned value written before key-id additional data', async () => {
    process.env.NODE_ENV = 'test';
    process.env.ENCRYPTION_KEY = 'g'.repeat(32);
    process.env.ENCRYPTION_KEY_ID = '1';
    const key = crypto.createHash('sha256').update(process.env.ENCRYPTION_KEY).digest();
    const iv = crypto.randomBytes(16);
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    let encrypted = cipher.update('pre-aad-secret', 'utf8', 'hex');
    encrypted += cipher.final('hex');
    const legacyVersioned = `enc:v1:1:${iv.toString('hex')}:${cipher.getAuthTag().toString('hex')}:${encrypted}`;

    const { decrypt } = await loadEncryption();
    expect(decrypt(legacyVersioned)).toBe('pre-aad-secret');
  });

  it('returns legacy plain values unchanged', async () => {
    process.env.NODE_ENV = 'test';
    process.env.ENCRYPTION_KEY = 'd'.repeat(32);
    const { decrypt } = await loadEncryption();
    expect(decrypt('plain-legacy-value')).toBe('plain-legacy-value');
  });
});
