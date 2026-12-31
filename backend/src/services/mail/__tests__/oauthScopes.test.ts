import { EmailService } from '../../emailService.js';
import {
  GMAIL_MAILBOX_SCOPES,
  MICROSOFT_MAILBOX_SCOPES,
  mailboxScopesNeedUpdate,
  microsoftRefreshScope,
  MICROSOFT_LEGACY_REFRESH_SCOPE,
  MICROSOFT_REFRESH_SCOPE,
} from '../oauthScopes.js';

describe('mailbox OAuth scopes', () => {
  it('asks Microsoft for read and send, not ReadWrite', () => {
    const url = EmailService.generateMicrosoftAuthUrl(
      'client-id',
      'https://api.example.test/callback'
    );
    expect(url).toContain(encodeURIComponent(MICROSOFT_MAILBOX_SCOPES.join(' ')));
    expect(url).not.toContain('Mail.ReadWrite');
  });

  it('asks Gmail for readonly and send, not modify', () => {
    const url = EmailService.generateGmailAuthUrl(
      'client-id',
      'secret',
      'https://api.example.test/callback'
    );
    for (const scope of GMAIL_MAILBOX_SCOPES) {
      expect(decodeURIComponent(url)).toContain(scope);
    }
    expect(url).not.toContain('gmail.modify');
    expect(url).not.toContain('mail.google.com');
  });

  it('keeps existing grants working by refreshing with the legacy Graph scope when none are stored', () => {
    expect(microsoftRefreshScope(undefined)).toBe(MICROSOFT_LEGACY_REFRESH_SCOPE);
    expect(microsoftRefreshScope(['Mail.ReadWrite', 'Mail.Send'])).toBe(
      MICROSOFT_LEGACY_REFRESH_SCOPE
    );
  });

  it('refreshes a narrowed grant with read and send only', () => {
    expect(microsoftRefreshScope(['offline_access', 'User.Read', 'Mail.Read', 'Mail.Send'])).toBe(
      MICROSOFT_REFRESH_SCOPE
    );
  });

  it('asks an existing connection to reconnect to update permissions', () => {
    expect(mailboxScopesNeedUpdate('microsoft', undefined)).toBe(true);
    expect(mailboxScopesNeedUpdate('gmail', ['https://www.googleapis.com/auth/gmail.modify'])).toBe(
      true
    );
    expect(
      mailboxScopesNeedUpdate('gmail', ['https://www.googleapis.com/auth/gmail.readonly'])
    ).toBe(false);
  });
});
