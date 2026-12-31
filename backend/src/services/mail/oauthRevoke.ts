/**
 * Best-effort revoke of a mailbox grant when a practice disconnects.
 * Google exposes a token revoke endpoint. Microsoft identity platform has no
 * per-app refresh-token revoke for a confidential client without signing the
 * user out of every application, so we delete the Graph mail subscription
 * (stops provider callbacks) and drop the stored grant.
 *
 * Never logs token values.
 */
import logger from '../../config/logger.js';
import { prisma } from '../../config/database.js';
import { decrypt } from '../../utils/encryption.js';
import { microsoftRefreshScope } from './oauthScopes.js';

const GOOGLE_REVOKE_URL = 'https://oauth2.googleapis.com/revoke';
const GRAPH_TOKEN_URL = 'https://login.microsoftonline.com/common/oauth2/v2.0/token';
const GRAPH_BASE = 'https://graph.microsoft.com/v1.0';

export async function revokeGoogleRefreshToken(refreshToken: string): Promise<boolean> {
  if (!refreshToken) return false;
  try {
    const res = await fetch(GOOGLE_REVOKE_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ token: refreshToken }),
    });
    return res.ok;
  } catch (err: any) {
    logger.warn('Google mailbox token revoke did not complete');
    void err;
    return false;
  }
}

async function microsoftAccessToken(input: {
  clientId: string;
  clientSecret: string;
  refreshToken: string;
  scopes?: unknown;
}): Promise<string | null> {
  try {
    const res = await fetch(GRAPH_TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: input.clientId,
        client_secret: input.clientSecret,
        refresh_token: input.refreshToken,
        grant_type: 'refresh_token',
        scope: microsoftRefreshScope(input.scopes),
      }),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { access_token?: string };
    return data.access_token || null;
  } catch {
    return null;
  }
}

export async function revokeMicrosoftMailboxGrant(input: {
  tenantId: string;
  clientId: string;
  clientSecret: string;
  refreshToken: string;
  scopes?: unknown;
}): Promise<boolean> {
  const accessToken = await microsoftAccessToken(input);
  if (!accessToken) return false;

  let removed = false;
  try {
    const syncState = await prisma.mailboxSyncState.findUnique({
      where: { tenantId: input.tenantId },
      select: { subscriptionId: true },
    });
    if (syncState?.subscriptionId) {
      const res = await fetch(`${GRAPH_BASE}/subscriptions/${syncState.subscriptionId}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${accessToken}` },
      });
      removed = res.ok || res.status === 404;
    } else {
      removed = true;
    }
  } catch {
    removed = false;
  }
  return removed;
}

export function decryptStoredSecret(value: string | undefined): string {
  if (!value) return '';
  try {
    return decrypt(value);
  } catch {
    return '';
  }
}
