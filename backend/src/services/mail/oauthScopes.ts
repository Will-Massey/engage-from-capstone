/**
 * Least-privilege mailbox OAuth scopes.
 *
 * New connections ask only for what the two-way mailbox uses: read mail
 * (sync, attachments, Graph subscriptions) and send mail (staff-approved
 * inbox send). Write/modify scopes are no longer requested. Mark-as-read
 * still updates Engage locally; provider write-back is best-effort and
 * already swallowed on error.
 *
 * Existing grants that still hold the older, wider scopes keep working.
 * Refresh for those connections continues to request the scopes they were
 * granted, and the UI asks the practice to reconnect to update permissions.
 */

export const MICROSOFT_MAILBOX_SCOPES = [
  'offline_access',
  'User.Read',
  'Mail.Read',
  'Mail.Send',
] as const;

export const MICROSOFT_LEGACY_SCOPES = [
  'offline_access',
  'User.Read',
  'Mail.Read',
  'Mail.Send',
  'Mail.ReadWrite',
] as const;

export const MICROSOFT_REFRESH_SCOPE =
  'https://graph.microsoft.com/Mail.Read https://graph.microsoft.com/Mail.Send offline_access';

export const MICROSOFT_LEGACY_REFRESH_SCOPE =
  'https://graph.microsoft.com/Mail.ReadWrite https://graph.microsoft.com/Mail.Send offline_access';

export const GMAIL_MAILBOX_SCOPES = [
  'https://www.googleapis.com/auth/gmail.readonly',
  'https://www.googleapis.com/auth/gmail.send',
  'https://www.googleapis.com/auth/userinfo.email',
] as const;

export const GMAIL_LEGACY_SCOPES = [
  'https://www.googleapis.com/auth/gmail.modify',
  'https://www.googleapis.com/auth/gmail.send',
  'https://www.googleapis.com/auth/userinfo.email',
] as const;

export const RECONNECT_PERMISSIONS_NOTICE = 'Reconnect to update permissions';

const WIDE_SCOPE_MARKERS = [
  'Mail.ReadWrite',
  'gmail.modify',
  'https://mail.google.com/',
  'https://www.googleapis.com/auth/gmail.modify',
];

export function normaliseScopeList(raw: unknown): string[] {
  if (Array.isArray(raw)) {
    return raw.map((s) => String(s).trim()).filter(Boolean);
  }
  if (typeof raw === 'string' && raw.trim()) {
    return raw
      .split(/[,\s]+/)
      .map((s) => s.trim())
      .filter(Boolean);
  }
  return [];
}

export function mailboxScopesNeedUpdate(
  provider: 'gmail' | 'microsoft' | string,
  stored: unknown
): boolean {
  const scopes = normaliseScopeList(stored);
  // Connections made before scopes were recorded still hold the older grant.
  if (scopes.length === 0) return true;
  if (scopes.some((s) => WIDE_SCOPE_MARKERS.some((marker) => s.includes(marker)))) {
    return true;
  }
  if (provider === 'gmail') {
    return !scopes.some((s) => s.includes('gmail.readonly'));
  }
  return !scopes.some((s) => s === 'Mail.Read' || s.endsWith('/Mail.Read'));
}

export function microsoftRefreshScope(stored: unknown): string {
  const scopes = normaliseScopeList(stored);
  if (scopes.length === 0) return MICROSOFT_LEGACY_REFRESH_SCOPE;
  if (scopes.some((s) => s.includes('Mail.ReadWrite'))) {
    return MICROSOFT_LEGACY_REFRESH_SCOPE;
  }
  return MICROSOFT_REFRESH_SCOPE;
}

export function requestedScopesForProvider(provider: string): string[] {
  if (provider === 'gmail') return [...GMAIL_MAILBOX_SCOPES];
  return [...MICROSOFT_MAILBOX_SCOPES];
}
