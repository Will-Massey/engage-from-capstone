import { APP_BASENAME } from '../utils/appBase';
import { isNativeApp } from './native';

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
  const path = pathname || '/';
  return PUBLIC_CLIENT_PREFIXES.some((prefix) => path.includes(prefix));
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
    navigator.serviceWorker.register(scriptUrl, { scope }).catch(() => undefined);
  });
}
