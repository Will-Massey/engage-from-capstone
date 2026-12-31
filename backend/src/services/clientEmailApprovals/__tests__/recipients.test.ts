import { isClientAddress, staffNoticeRecipients } from '../recipients.js';

describe('staff notice recipients', () => {
  it('keeps staff addresses and drops client addresses', () => {
    const recipients = staffNoticeRecipients({
      staffEmails: ['partner@practice.test', 'junior@practice.test', 'shared@client.test'],
      clientEmails: ['ada@client.test', 'shared@client.test'],
    });
    expect(recipients).toEqual(['partner@practice.test', 'junior@practice.test']);
  });

  it('never treats a staff notice as safe for a client address', () => {
    expect(isClientAddress('ada@client.test', ['ada@client.test'])).toBe(true);
    expect(isClientAddress('partner@practice.test', ['ada@client.test'])).toBe(false);
  });

  it('deduplicates staff addresses', () => {
    expect(
      staffNoticeRecipients({
        staffEmails: ['Partner@Practice.test', 'partner@practice.test'],
        clientEmails: [],
      })
    ).toEqual(['partner@practice.test']);
  });
});
