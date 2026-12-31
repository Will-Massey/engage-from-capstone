import { APP_BASENAME, appRelativePath } from '../utils/appBase';
import { isNativeApp } from './native';

/** Bump when the cached shell changes so old scope caches are dropped. */
export const ENGAGE_CACHE_VERSION = 'engage-shell-v2';
const CACHE_VERSION_KEY = 'engage:sw-cache-version';

const PUBLIC_CLIENT_PREFIXES = [
  '/portal/',
  '/proposals/view/',
  '/letters/view/',
  '/onboarding/aml/',
];

/** Paths that must never be stored by the service worker. */
export function isPrivateCachePath(pathname: string): boolean {
  const path = pathname || '/';
  const parts = path.split('/').filter(Boolean);
  return (
    parts.includes('api') ||
    parts.includes('uploads') ||
    parts.includes('socket') ||
    parts.includes('mcp')
  );
}

export function isPublicClientPath(pathname: string): boolean {
  let path = appRelativePath(pathname || '/');
  if (path === '/engage' || path.startsWith('/engage/')) {
    path = path.slice('/engage'.length) || '/';
  }
  return PUBLIC_CLIENT_PREFIXES.some((prefix) => path.startsWith(prefix));
}

/** Staff pages may offer install. Client signing, portal, letter, and AML pages may not. */
export function shouldOfferAppInstall(pathname: string): boolean {
  return !isPublicClientPath(pathname);
}

export function isEngageScopeCache(name: string): boolean {
  return name.startsWith('engage-shell');
}

/** Drop every Engage scope cache. Safe to call when Cache Storage is unavailable. */
export async function clearEngageScopeCache(): Promise<void> {
  if (typeof caches === 'undefined') return;
  const keys = await caches.keys();
  await Promise.all(keys.filter(isEngageScopeCache).map((key) => caches.delete(key)));
  if (typeof navigator !== 'undefined' && navigator.serviceWorker?.controller) {
    navigator.serviceWorker.controller.postMessage({ type: 'CLEAR_ENGAGE_CACHE' });
  }
}

/** Clear the scope cache when the shell version changes. */
export async function syncEngageCacheVersion(
  storage: Pick<Storage, 'getItem' | 'setItem'> | null = typeof localStorage === 'undefined'
    ? null
    : localStorage
): Promise<boolean> {
  if (!storage) return false;
  const previous = storage.getItem(CACHE_VERSION_KEY);
  const changed = Boolean(previous && previous !== ENGAGE_CACHE_VERSION);
  if (changed) await clearEngageScopeCache();
  storage.setItem(CACHE_VERSION_KEY, ENGAGE_CACHE_VERSION);
  return changed;
}

/**
 * Client-facing pages must not advertise an installable app. Remove the
 * manifest and swallow the browser install prompt on those routes.
 */
export function applyClientInstallPolicy(
  pathname: string = typeof window === 'undefined' ? '/' : window.location.pathname
): void {
  if (typeof document === 'undefined') return;
  const offer = shouldOfferAppInstall(pathname);
  const manifest = document.querySelector('link[rel="manifest"]');
  if (!offer) {
    manifest?.remove();
    document
      .querySelector('meta[name="apple-mobile-web-app-capable"]')
      ?.setAttribute('content', 'no');
    document.querySelector('meta[name="mobile-web-app-capable"]')?.setAttribute('content', 'no');
    return;
  }
  if (!manifest) {
    const link = document.createElement('link');
    link.rel = 'manifest';
    link.href = pwaAssetUrl('manifest.webmanifest');
    document.head.appendChild(link);
  }
  document
    .querySelector('meta[name="apple-mobile-web-app-capable"]')
    ?.setAttribute('content', 'yes');
  document.querySelector('meta[name="mobile-web-app-capable"]')?.setAttribute('content', 'yes');
}

export function installPromptAllowed(pathname: string): boolean {
  return shouldOfferAppInstall(pathname);
}

export function pwaScopePath(): string {
  return APP_BASENAME ? `${APP_BASENAME}/` : '/';
}

export function pwaAssetUrl(file: string): string {
  const base = pwaScopePath();
  return `${base}${file.replace(/^\//, '')}`;
}

/**
 * Register the Engage service worker for the web app. Native shells already
 * ship as installed apps, and Vite HMR must not fight a worker in development.
 */
export function registerEngageServiceWorker(): void {
  if (typeof window === 'undefined') return;
  if (!('serviceWorker' in navigator)) return;
  if (isNativeApp()) return;
  if (import.meta.env.DEV) return;

  const scope = pwaScopePath();
  const scriptUrl = pwaAssetUrl('sw.js');

  window.addEventListener('load', () => {
    void syncEngageCacheVersion().finally(() => {
      navigator.serviceWorker.register(scriptUrl, { scope }).catch(() => undefined);
    });
  });
}

/** Keep install prompts off client pages as the SPA route changes. */
export function watchClientInstallPolicy(): void {
  if (typeof window === 'undefined') return;
  const apply = () => applyClientInstallPolicy(window.location.pathname);
  apply();
  window.addEventListener('popstate', apply);
  window.addEventListener('beforeinstallprompt', (event) => {
    if (!installPromptAllowed(window.location.pathname)) {
      event.preventDefault();
    }
  });
}
