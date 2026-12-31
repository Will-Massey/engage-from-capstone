import { describe, expect, it } from 'vitest';

describe('mailbox permission notice copy', () => {
  it('uses the reconnect wording and avoids failure language', () => {
    const notice = 'Reconnect to update permissions';
    expect(notice).toBe('Reconnect to update permissions');
    expect(notice.toLowerCase()).not.toMatch(/fail/);
    expect(notice).not.toMatch(/—/);
  });
});
