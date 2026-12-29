import { readFileSync } from 'fs';
import { resolve } from 'path';
import { describe, expect, it } from 'vitest';

const LEGAL_PATHS = [
  '/legal/terms',
  '/legal/payment-collection-terms',
  '/legal/client-payment-authorisation',
  '/legal/privacy',
  '/legal/ai-disclosure',
  '/legal/soc2',
];

describe('public legal routes', () => {
  const appSource = readFileSync(resolve(__dirname, '../../App.tsx'), 'utf8');

  it.each(LEGAL_PATHS)('registers %s as a public route', (path) => {
    const routeIndex = appSource.indexOf(`path="${path}"`);
    expect(routeIndex).toBeGreaterThan(-1);

    const protectedIndex = appSource.indexOf('{/* Protected Routes */}');
    const publicLegalIndex = appSource.indexOf('{/* Legal pages (public) */}');
    expect(publicLegalIndex).toBeGreaterThan(protectedIndex);
    expect(routeIndex).toBeGreaterThan(publicLegalIndex);

    const routeSlice = appSource.slice(routeIndex, routeIndex + 280);
    expect(routeSlice).not.toContain('ProtectedRoute');
    expect(routeSlice).not.toContain('PublicRoute');
  });

  it('still sends signed-out visitors away from the dashboard', () => {
    expect(appSource).toContain('if (!isAuthenticated)');
    expect(appSource).toContain('<Navigate to="/login" replace />');
    expect(appSource).toContain('<ProtectedRoute>');
  });
});
