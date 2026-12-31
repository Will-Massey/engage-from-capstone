import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ENGAGE_CACHE_VERSION,
  applyClientInstallPolicy,
  clearEngageScopeCache,
  isPrivateCachePath,
  isPublicClientPath,
  pwaAssetUrl,
  pwaScopePath,
  shouldOfferAppInstall,
  syncEngageCacheVersion,
} from '../pwa';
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

describe('PWA install and cache tidy', () => {
  const store = new Map<string, Response>();

  beforeEach(() => {
    store.clear();
    vi.stubGlobal('caches', {
      keys: async () => ['engage-shell-v1', 'engage-shell-v2', 'other-cache'],
      delete: async (key: string) => {
        store.delete(key);
        return true;
      },
      open: async () => ({
        match: async () => undefined,
        put: async () => undefined,
      }),
    });
  });

  it('does not offer install on client-facing pages', () => {
    expect(shouldOfferAppInstall('/proposals/view/sample-token')).toBe(false);
    expect(shouldOfferAppInstall('/engage/portal/sample-token')).toBe(false);
    expect(shouldOfferAppInstall('/letters/view/sample-token')).toBe(false);
    expect(shouldOfferAppInstall('/onboarding/aml/sample-token')).toBe(false);
    expect(shouldOfferAppInstall('/login')).toBe(true);
    expect(shouldOfferAppInstall('/proposals')).toBe(true);
  });

  it('removes the manifest on a client page', () => {
    document.head.innerHTML = '<link rel="manifest" href="/manifest.webmanifest" />';
    applyClientInstallPolicy('/proposals/view/sample-token');
    expect(document.querySelector('link[rel="manifest"]')).toBeNull();
  });

  it('clears Engage scope caches and leaves unrelated caches', async () => {
    const deleted: string[] = [];
    vi.stubGlobal('caches', {
      keys: async () => ['engage-shell-v1', 'engage-shell-v2', 'other-cache'],
      delete: async (key: string) => {
        deleted.push(key);
        return true;
      },
    });
    await clearEngageScopeCache();
    expect(deleted.sort()).toEqual(['engage-shell-v1', 'engage-shell-v2']);
  });

  it('clears the scope cache when the shell version changes', async () => {
    const memory = new Map<string, string>([['engage:sw-cache-version', 'engage-shell-v1']]);
    const deleted: string[] = [];
    vi.stubGlobal('caches', {
      keys: async () => ['engage-shell-v1'],
      delete: async (key: string) => {
        deleted.push(key);
        return true;
      },
    });
    const changed = await syncEngageCacheVersion({
      getItem: (key) => memory.get(key) ?? null,
      setItem: (key, value) => {
        memory.set(key, value);
      },
    });
    expect(changed).toBe(true);
    expect(deleted).toEqual(['engage-shell-v1']);
    expect(memory.get('engage:sw-cache-version')).toBe(ENGAGE_CACHE_VERSION);
  });
});
