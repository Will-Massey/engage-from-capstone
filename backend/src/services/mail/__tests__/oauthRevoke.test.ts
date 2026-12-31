const findUnique = jest.fn();
jest.mock('../../../config/database.js', () => ({
  prisma: {
    mailboxSyncState: {
      findUnique: (...args: unknown[]) => findUnique(...args),
    },
  },
}));

import { revokeGoogleRefreshToken, revokeMicrosoftMailboxGrant } from '../oauthRevoke.js';

describe('mailbox grant revoke', () => {
  const fetchMock = jest.fn();

  beforeEach(() => {
    jest.clearAllMocks();
    global.fetch = fetchMock as unknown as typeof fetch;
  });

  it('revokes a Google refresh token at the provider', async () => {
    fetchMock.mockResolvedValue({ ok: true, status: 200 });
    await expect(revokeGoogleRefreshToken('refresh-google')).resolves.toBe(true);
    expect(fetchMock).toHaveBeenCalledWith(
      'https://oauth2.googleapis.com/revoke',
      expect.objectContaining({ method: 'POST' })
    );
    const body = String(fetchMock.mock.calls[0][1].body);
    expect(body).toContain('refresh-google');
  });

  it('deletes the Microsoft Graph subscription on disconnect', async () => {
    findUnique.mockResolvedValue({ subscriptionId: 'sub-1' });
    fetchMock
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ access_token: 'access-1' }),
      })
      .mockResolvedValueOnce({ ok: true, status: 204 });

    await expect(
      revokeMicrosoftMailboxGrant({
        tenantId: 't1',
        clientId: 'client',
        clientSecret: 'secret',
        refreshToken: 'refresh-ms',
        scopes: ['Mail.Read', 'Mail.Send'],
      })
    ).resolves.toBe(true);

    expect(fetchMock.mock.calls[1][0]).toBe('https://graph.microsoft.com/v1.0/subscriptions/sub-1');
    expect(fetchMock.mock.calls[1][1].method).toBe('DELETE');
  });
});
