import { readdirSync, readFileSync, statSync } from 'fs';
import { join, relative, resolve } from 'path';
import { describe, expect, it } from 'vitest';

/**
 * A quote immediately followed by the API prefix is a root-relative URL.
 * It skips VITE_API_URL. On capstonesoftware.co.uk that request hits the
 * marketing site and returns an HTML 404. Document and download links must
 * use apiUrl() or the axios client, both of which include the configured base.
 */
const FRONTEND_ROOT = resolve(__dirname, '../../..');
const SKIP_DIRS = new Set([
  'node_modules',
  'dist',
  'coverage',
  'android',
  'ios',
  '.vite',
  '__tests__',
]);

function collect(dir: string, acc: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (SKIP_DIRS.has(name)) continue;
    const full = join(dir, name);
    const info = statSync(full);
    if (info.isDirectory()) {
      collect(full, acc);
      continue;
    }
    if (/\.(test|spec)\.[cm]?[jt]sx?$/.test(name)) continue;
    if (/\.(ts|tsx|js|jsx|mjs|html)$/.test(name)) acc.push(full);
  }
  return acc;
}

function bareApiLiterals(source: string): string[] {
  const quote = '[\'"`]';
  const matcher = new RegExp(`${quote}/${'api'}/`, 'g');
  const hits: string[] = [];
  source.split('\n').forEach((line, index) => {
    matcher.lastIndex = 0;
    if (matcher.test(line)) hits.push(`${index + 1}: ${line.trim()}`);
  });
  return hits;
}

describe('frontend API links', () => {
  it('does not use a root-relative api path in frontend source', () => {
    const offenders = collect(FRONTEND_ROOT).flatMap((file) =>
      bareApiLiterals(readFileSync(file, 'utf8')).map(
        (hit) => `${relative(FRONTEND_ROOT, file)}: ${hit}`
      )
    );
    expect(offenders).toEqual([]);
  });

  it('sends staff document downloads through the authenticated client and portal downloads through apiUrl', () => {
    const hub = readFileSync(
      resolve(FRONTEND_ROOT, 'src/pages/documents/DocumentsHub.tsx'),
      'utf8'
    );
    const detail = readFileSync(
      resolve(FRONTEND_ROOT, 'src/pages/clients/ClientDetail.tsx'),
      'utf8'
    );
    const portal = readFileSync(
      resolve(FRONTEND_ROOT, 'src/pages/public/ClientPortal.tsx'),
      'utf8'
    );

    expect(bareApiLiterals(hub)).toEqual([]);
    expect(bareApiLiterals(detail)).toEqual([]);
    expect(bareApiLiterals(portal)).toEqual([]);

    expect(hub).toContain('downloadStaffJobFile');
    expect(hub).toContain('apiUrl(');
    expect(detail).toContain('downloadStaffJobFile');
    expect(detail).toContain('apiUrl(');
    expect(portal).toContain('apiUrl(`/proposals/portal/');
  });
});
