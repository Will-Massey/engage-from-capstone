import { assertRotationKeys, wantsApply } from '../reencryptSecrets';

describe('reencryptSecrets guards', () => {
  it('defaults to a dry run unless --apply is passed', () => {
    expect(wantsApply(['node', 'reencryptSecrets.ts'])).toBe(false);
    expect(wantsApply(['node', 'reencryptSecrets.ts', '--dry-run'])).toBe(false);
    expect(wantsApply(['node', 'reencryptSecrets.ts', '--apply'])).toBe(true);
  });

  it('requires both the current and previous encryption keys', () => {
    expect(() => assertRotationKeys({ ENCRYPTION_KEY: 'a'.repeat(32) })).toThrow(
      /ENCRYPTION_KEY_PREVIOUS/
    );
    expect(() => assertRotationKeys({ ENCRYPTION_KEY_PREVIOUS: 'b'.repeat(32) })).toThrow(
      /ENCRYPTION_KEY is required/
    );
    expect(() =>
      assertRotationKeys({
        ENCRYPTION_KEY: 'a'.repeat(32),
        ENCRYPTION_KEY_PREVIOUS: 'b'.repeat(32),
      })
    ).not.toThrow();
  });
});
