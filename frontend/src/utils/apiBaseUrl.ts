/**
 * Absolute API prefix from VITE_API_URL.
 * Production Engage is mounted at `/engage`, so this is
 * `https://capstonesoftware.co.uk/engage/api` - not a root-relative `/api` path,
 * which the marketing site answers with an HTML 404.
 */
const API_SEGMENT = 'api';

function configuredApiUrl(): string {
  const configured = import.meta.env.VITE_API_URL;
  const value = typeof configured === 'string' ? configured.trim() : '';
  return value || 'http://localhost:3101';
}

/** Origin + API prefix, with no trailing slash. */
export function apiBaseUrl(): string {
  const trimmed = configuredApiUrl().replace(/\/$/, '');
  const suffix = `/${API_SEGMENT}`;
  return trimmed.endsWith(suffix) ? trimmed : `${trimmed}${suffix}`;
}

/**
 * Absolute URL for an API path (`/jobs/files/:id/download` or a path that
 * already includes the API prefix).
 */
export function apiUrl(path: string): string {
  const normalized = path.startsWith('/') ? path : `/${path}`;
  const prefix = `/${API_SEGMENT}`;
  const base = apiBaseUrl();
  if (normalized === prefix || normalized.startsWith(`${prefix}/`)) {
    return `${base.slice(0, -prefix.length)}${normalized}`;
  }
  return `${base}${normalized}`;
}
