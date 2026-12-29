import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('react-hot-toast', () => ({
  default: {
    error: vi.fn(),
    success: vi.fn(),
  },
}));

vi.mock('../../stores/authStore', () => ({
  useAuthStore: {
    getState: () => ({
      token: null,
      tenant: null,
      clearAuth: vi.fn(),
    }),
  },
}));

describe('isPublicLegalPage', () => {
  const originalAppBase = import.meta.env.VITE_APP_BASE;

  beforeEach(() => {
    vi.stubEnv('VITE_APP_BASE', '/engage');
    vi.resetModules();
  });

  afterEach(() => {
    vi.stubEnv('VITE_APP_BASE', originalAppBase);
    vi.resetModules();
  });

  async function loadHelpers(pathname: string) {
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: { pathname },
    });
    return import('../api');
  }

  it.each([
    '/engage/legal/terms',
    '/engage/legal/payment-collection-terms',
    '/engage/legal/client-payment-authorisation',
    '/engage/legal/privacy',
    '/engage/legal/ai-disclosure',
    '/engage/legal/soc2',
  ])('treats %s as a public legal page', async (pathname) => {
    const { isPublicLegalPage, isSignedOutReadablePage, isAuthPage } = await loadHelpers(pathname);
    expect(isPublicLegalPage()).toBe(true);
    expect(isSignedOutReadablePage()).toBe(true);
    expect(isAuthPage()).toBe(false);
  });

  it('does not treat staff routes as public legal pages', async () => {
    const { isPublicLegalPage, isSignedOutReadablePage } = await loadHelpers('/engage/clients');
    expect(isPublicLegalPage()).toBe(false);
    expect(isSignedOutReadablePage()).toBe(false);
  });

  it('does not treat register or login as legal pages', async () => {
    const register = await loadHelpers('/engage/register');
    expect(register.isPublicLegalPage()).toBe(false);
    expect(register.isAuthPage()).toBe(true);

    vi.resetModules();
    const login = await loadHelpers('/engage/login');
    expect(login.isPublicLegalPage()).toBe(false);
    expect(login.isAuthPage()).toBe(true);
  });
});
