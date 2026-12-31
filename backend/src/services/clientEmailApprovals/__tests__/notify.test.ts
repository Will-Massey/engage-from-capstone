const prismaMock = {
  tenant: { findUnique: jest.fn(), update: jest.fn() },
  clientEmailApproval: { findMany: jest.fn() },
  user: { findMany: jest.fn() },
  client: { findMany: jest.fn() },
  activityLog: { create: jest.fn() },
};

jest.mock('../../../config/database.js', () => ({ prisma: prismaMock }));

const sendMock = jest.fn();
jest.mock('../../tenantMailer.js', () => ({
  tenantMailer: { send: (...args: unknown[]) => sendMock(...args) },
}));

jest.mock('../queue.js', () => ({
  expireOverdueApprovals: jest.fn().mockResolvedValue(0),
}));

import {
  notifyStaffAfterBatch,
  notifyStaffOfWaitingApprovals,
  reminderIsDue,
} from '../notify.js';

describe('staff notices for waiting client emails', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    prismaMock.tenant.findUnique.mockResolvedValue({
      id: 't1',
      name: 'Demo Practice',
      settings: JSON.stringify({ clientEmailMode: 'approve_before_sending' }),
    });
    prismaMock.tenant.update.mockResolvedValue({});
    prismaMock.clientEmailApproval.findMany.mockResolvedValue([
      { createdAt: new Date('2026-12-30T12:00:00.000Z') },
      { createdAt: new Date('2026-12-31T10:00:00.000Z') },
    ]);
    prismaMock.user.findMany.mockResolvedValue([
      { email: 'partner@practice.test' },
      { email: 'manager@practice.test' },
    ]);
    prismaMock.client.findMany.mockResolvedValue([{ contactEmail: 'ada@client.test' }]);
    prismaMock.activityLog.create.mockResolvedValue({});
    sendMock.mockResolvedValue({ success: true });
  });

  it('sends one summary per firm for a batch, not one email per item', async () => {
    await notifyStaffAfterBatch(['t1', 't1']);
    expect(sendMock).toHaveBeenCalledTimes(2); // two staff, one summary each
    const subjects = sendMock.mock.calls.map((call) => call[0].message.subject);
    expect(new Set(subjects).size).toBe(1);
    expect(subjects[0]).toContain('2 client emails waiting');
  });

  it('emails staff only and never a client address', async () => {
    prismaMock.user.findMany.mockResolvedValue([
      { email: 'partner@practice.test' },
      { email: 'ada@client.test' },
    ]);
    await notifyStaffOfWaitingApprovals('t1', 'summary', new Date('2026-12-31T12:00:00.000Z'));
    const recipients = sendMock.mock.calls.map((call) => call[0].message.to);
    expect(recipients).toEqual(['partner@practice.test']);
    expect(recipients).not.toContain('ada@client.test');
  });

  it('includes the count, oldest age and queue link', async () => {
    await notifyStaffOfWaitingApprovals('t1', 'reminder', new Date('2026-12-31T12:00:00.000Z'));
    const body = sendMock.mock.calls[0][0].message.text as string;
    expect(body).toContain('2 client emails');
    expect(body).toContain('24 hours');
    expect(body).toContain('/email-approvals');
  });
});

describe('24h reminder with per-firm override', () => {
  const now = new Date('2026-12-31T12:00:00.000Z');

  it('is due after the default 24 hours', () => {
    expect(reminderIsDue('2026-12-30T12:00:00.000Z', 24, now)).toBe(true);
    expect(reminderIsDue('2026-12-30T13:00:00.000Z', 24, now)).toBe(false);
  });

  it('honours a shorter per-firm interval', () => {
    expect(reminderIsDue('2026-12-31T06:00:00.000Z', 6, now)).toBe(true);
    expect(reminderIsDue('2026-12-31T07:00:00.000Z', 6, now)).toBe(false);
  });
});
