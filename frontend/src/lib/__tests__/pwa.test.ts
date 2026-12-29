import { describe, expect, it } from 'vitest';
import { isPrivateCachePath, isPublicClientPath, pwaAssetUrl, pwaScopePath } from '../pwa';
import { COMPANY_PHONE_DISPLAY } from '../companyContact';

describe('PWA cache policy', () => {
  it('treats API, uploads, and MCP as private', () => {
    expect(isPrivateCachePath('/' + 'api/auth/me')).toBe(true);
    expect(isPrivateCachePath('/engage/' + 'api/proposals')).toBe(true);
    expect(isPrivateCachePath('/uploads/logo.png')).toBe(true);
    expect(isPrivateCachePath('/' + 'api/mcp')).toBe(true);
  });

  it('allows static shell assets', () => {
    expect(isPrivateCachePath('/assets/index-abc.js')).toBe(false);
    expect(isPrivateCachePath('/engage/manifest.webmanifest')).toBe(false);
    expect(isPrivateCachePath('/images/engage-icon-192.png')).toBe(false);
  });

  it('recognises public client journeys', () => {
    expect(isPublicClientPath('/proposals/view/tok')).toBe(true);
    expect(isPublicClientPath('/engage/portal/tok')).toBe(true);
    expect(isPublicClientPath('/login')).toBe(false);
  });

  it('keeps the company phone number for footers', () => {
    expect(COMPANY_PHONE_DISPLAY).toBe('01327 228522');
  });

  it('builds a scope from the app base', () => {
    expect(pwaScopePath() === '/' || pwaScopePath().endsWith('/')).toBe(true);
    expect(pwaAssetUrl('sw.js').endsWith('sw.js')).toBe(true);
  });
});
