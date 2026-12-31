/**
 * Staff-only recipients for internal queue notices.
 * A client address is never included, even if it matches a staff login.
 */

export function normaliseEmail(value: string | null | undefined): string {
  return (value || '').trim().toLowerCase();
}

export function staffNoticeRecipients(opts: {
  staffEmails: Array<string | null | undefined>;
  clientEmails: Array<string | null | undefined>;
}): string[] {
  const blocked = new Set(opts.clientEmails.map(normaliseEmail).filter(Boolean));
  const seen = new Set<string>();
  const recipients: string[] = [];
  for (const raw of opts.staffEmails) {
    const email = normaliseEmail(raw);
    if (!email || !email.includes('@')) continue;
    if (blocked.has(email)) continue;
    if (seen.has(email)) continue;
    seen.add(email);
    recipients.push(email);
  }
  return recipients;
}

export function isClientAddress(
  email: string,
  clientEmails: Array<string | null | undefined>
): boolean {
  const target = normaliseEmail(email);
  if (!target) return false;
  return clientEmails.some((client) => normaliseEmail(client) === target);
}
