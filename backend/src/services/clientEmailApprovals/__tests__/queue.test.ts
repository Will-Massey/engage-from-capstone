const tenantFindUnique = jest.fn();
const approvalFindUnique = jest.fn();
const approvalCreate = jest.fn();
const approvalFindFirst = jest.fn();
const approvalUpdateMany = jest.fn();
const approvalUpdate = jest.fn();
const approvalCount = jest.fn();
const noticeCreate = jest.fn();
const activityCreate = jest.fn();
const userFindMany = jest.fn();
const clientFindMany = jest.fn();
const tenantUpdate = jest.fn();
const mailerSend = jest.fn();

jest.mock('../../../config/database.js', () => ({
  prisma: {
    tenant: { findUnique: tenantFindUnique, update: tenantUpdate },
    clientEmailApproval: {
      findUnique: approvalFindUnique,
      create: approvalCreate,
      findFirst: approvalFindFirst,
      updateMany: approvalUpdateMany,
      update: approvalUpdate,
      count: approvalCount,
      findMany: jest.fn(),
    },
    clientEmailNotice: { create: noticeCreate },
    activityLog: { create: activityCreate },
    user: { findMany: userFindMany },
    client: { findMany: clientFindMany },
    touchpoint: { updateMany: jest.fn() },
    proposal: { findFirst: jest.fn(), update: jest.fn() },
    mailAiReplyDraft: { findFirst: jest.fn() },
  },
}));

jest.mock('../../tenantMailer.js', () => ({
  tenantMailer: { send: (...args: unknown[]) => mailerSend(...args) },
}));

jest.mock('../../../config/urls.js', () => ({
  getFrontendUrl: () => 'https://engage.example.test',
}));

import {
  approveAndSendApproval,
  sendOrHoldAutomatedClientEmail,
} from '../queue.js';
import { notifyStaffOfWaitingApprovals } from '../notify.js';

const baseInput = {
  tenantId: 'fortis',
  source: 'EMAIL_AUTOMATION' as const,
  sourceKey: 'emailAutomation:p1:unopened-3d',
  recipientEmail: 'client@example.test',
  subject: 'Following up',
  bodyText: 'Hello',
  messageType: 'FOLLOW_UP',
};

beforeEach(() => {
  jest.clearAllMocks();
  approvalFindUnique.mockResolvedValue(null);
  approvalCreate.mockResolvedValue({ id: 'a1' });
  approvalCount.mockResolvedValue(1);
  noticeCreate.mockResolvedValue({ id: 'n1' });
  activityCreate.mockResolvedValue({});
  userFindMany.mockResolvedValue([{ email: 'owner@fortis.test' }]);
  clientFindMany.mockResolvedValue([{ contactEmail: 'client@example.test' }]);
  tenantFindUnique.mockResolvedValue({ name: 'Fortis', settings: '{}' });
  mailerSend.mockResolvedValue({ success: true, messageId: 'm1' });
});

describe('sendOrHoldAutomatedClientEmail', () => {
  it('sends immediately for an existing firm with no stored mode', async () => {
    tenantFindUnique.mockResolvedValue({ settings: '{}' });
    const result = await sendOrHoldAutomatedClientEmail({
      ...baseInput,
      settingsJson: '{}',
    });
    expect(result.outcome).toBe('sent');
    expect(mailerSend).toHaveBeenCalledTimes(1);
    expect(approvalCreate).not.toHaveBeenCalled();
  });

  it('holds the email when the firm requires approval', async () => {
    const result = await sendOrHoldAutomatedClientEmail({
      ...baseInput,
      settingsJson: JSON.stringify({ clientEmailMode: 'approve_before_sending' }),
    });
    expect(result.outcome).toBe('held');
    expect(approvalCreate).toHaveBeenCalledTimes(1);
    expect(mailerSend).toHaveBeenCalledWith(
      expect.objectContaining({
        message: expect.objectContaining({ to: 'owner@fortis.test' }),
      })
    );
    expect(mailerSend).not.toHaveBeenCalledWith(
      expect.objectContaining({
        message: expect.objectContaining({ to: 'client@example.test' }),
      })
    );
  });

  it('does not send a held email after the firm switches back to fully automated', async () => {
    approvalFindUnique.mockResolvedValue({ id: 'a1', status: 'PENDING' });
    const result = await sendOrHoldAutomatedClientEmail({
      ...baseInput,
      settingsJson: JSON.stringify({ clientEmailMode: 'fully_automated' }),
    });
    expect(result).toMatchObject({ outcome: 'already_handled', status: 'PENDING' });
    expect(mailerSend).not.toHaveBeenCalled();
    expect(approvalCreate).not.toHaveBeenCalled();
  });
});

describe('approveAndSendApproval', () => {
  const pending = {
    id: 'a1',
    tenantId: 'fortis',
    status: 'PENDING',
    source: 'EMAIL_AUTOMATION',
    recipientEmail: 'client@example.test',
    subject: 'Following up',
    bodyText: 'Hello',
    bodyHtml: null,
    replyTo: null,
    messageType: 'FOLLOW_UP',
    relatedProposalId: 'p1',
    relatedClientId: 'c1',
    relatedTouchpointId: null,
    relatedMailDraftId: null,
    relatedDocumentRequestId: null,
    payloadJson: JSON.stringify({ actionTag: 'unopened-3d' }),
  };

  it('sends once when two owners approve at the same time', async () => {
    approvalFindFirst.mockResolvedValue(pending);
    approvalUpdateMany
      .mockResolvedValueOnce({ count: 1 })
      .mockResolvedValueOnce({ count: 0 });
    approvalUpdate.mockResolvedValue({ ...pending, status: 'SENT' });

    const first = approveAndSendApproval({ tenantId: 'fortis', id: 'a1', userId: 'u1' });
    const second = approveAndSendApproval({ tenantId: 'fortis', id: 'a1', userId: 'u2' });
    const results = await Promise.allSettled([first, second]);

    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(results.filter((r) => r.status === 'rejected')).toHaveLength(1);
    expect(mailerSend).toHaveBeenCalledTimes(1);
    expect(approvalUpdateMany.mock.calls[0][0].where.status).toBe('PENDING');
    expect(approvalUpdateMany.mock.calls[0][0].data.status).toBe('SENDING');
  });
});

describe('staff notices', () => {
  it('emails firm users once and does not write tenant settings', async () => {
    approvalCount.mockResolvedValue(2);
    const result = await notifyStaffOfWaitingApprovals('fortis');
    expect(result.notified).toBe(true);
    expect(noticeCreate).toHaveBeenCalledWith({
      data: { tenantId: 'fortis', noticeDay: expect.any(String) },
    });
    expect(activityCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ action: 'CLIENT_EMAILS_WAITING' }),
      })
    );
    expect(tenantUpdate).not.toHaveBeenCalled();
    expect(mailerSend).toHaveBeenCalledTimes(1);
  });

  it('does not send a second notice email on the same day', async () => {
    noticeCreate.mockRejectedValue({ code: 'P2002' });
    const result = await notifyStaffOfWaitingApprovals('fortis');
    expect(result.notified).toBe(false);
    expect(mailerSend).not.toHaveBeenCalled();
    expect(tenantUpdate).not.toHaveBeenCalled();
  });
});
