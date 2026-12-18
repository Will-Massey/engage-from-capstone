import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

describe('apiUrl', () => {
  beforeEach(() => {
    vi.resetModules();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  async function load(apiUrlEnv: string) {
    vi.stubEnv('VITE_API_URL', apiUrlEnv);
    return import('../apiBaseUrl');
  }

  it('builds an Engage-prefixed absolute URL for portal file downloads', async () => {
    const { apiUrl } = await load('https://capstonesoftware.co.uk/engage');
    const href = apiUrl('/proposals/portal/portal-token/files/file-1/download');
    expect(href).toBe(
      'https://capstonesoftware.co.uk/engage/api/proposals/portal/portal-token/files/file-1/download'
    );
    expect(href.startsWith('/')).toBe(false);
  });

  it('builds an Engage-prefixed absolute URL for staff job-file downloads', async () => {
    const { apiUrl } = await load('https://capstonesoftware.co.uk/engage');
    expect(apiUrl('/jobs/files/file-1/download')).toBe(
      'https://capstonesoftware.co.uk/engage/api/jobs/files/file-1/download'
    );
  });

  it('does not double the api prefix when VITE_API_URL already includes it', async () => {
    const { apiUrl } = await load('https://capstonesoftware.co.uk/engage/api/');
    expect(apiUrl('jobs/files/file-1/download')).toBe(
      'https://capstonesoftware.co.uk/engage/api/jobs/files/file-1/download'
    );
  });

  it('keeps a path that already names the api prefix on the configured origin', async () => {
    const { apiUrl } = await load('https://capstonesoftware.co.uk/engage');
    const prefixed = `/${'api'}/jobs/files/file-1/download`;
    expect(apiUrl(prefixed)).toBe(
      'https://capstonesoftware.co.uk/engage/api/jobs/files/file-1/download'
    );
  });
});
