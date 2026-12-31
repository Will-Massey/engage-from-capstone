/**
 * Existing firms, including Fortis, have no clientEmailMode stored.
 * Their automated reminders, chases and touchpoints must still send.
 */
const sendMock = jest.fn();
const queueMock = jest.fn();

jest.mock('../../services/tenantMailer.js', () => ({
  tenantMailer: { send: (...args: unknown[]) => sendMock(...args) },
}));

jest.mock('../../services/clientEmailApprovals/queue.js', () => ({
  findApprovalBySourceKey: jest.fn().mockResolvedValue(null),
  queueAutomaticClientEmail: (...args: unknown[]) => queueMock(...args),
}));

jest.mock('../../services/clientEmailApprovals/notify.js', () => ({
  notifyStaffAfterBatch: jest.fn().mockResolvedValue(undefined),
}));

jest.mock('../../services/ai/lifecycleAiEmailService.js', () => ({
  tryGenerateFollowUpEmail: jest.fn().mockResolvedValue(null),
  tryGenerateTouchpointEmail: jest.fn().mockResolvedValue(null),
}));

const prismaMock = {
  proposal: {
    findMany: jest.fn(),
    findUnique: jest.fn(),
    findFirst: jest.fn(),
    update: jest.fn(),
  },
  activityLog: { findFirst: jest.fn(), create: jest.fn() },
  touchpoint: { findMany: jest.fn(), update: jest.fn() },
  client: { findUnique: jest.fn(), update: jest.fn() },
  tenant: { findUnique: jest.fn() },
};

jest.mock('../../config/database.js', () => ({ prisma: prismaMock }));

import { runEmailAutomation } from '../emailAutomation.js';
import { runProposalChaseJob } from '../proposalChaseJob.js';
import { runTouchpointEngine } from '../touchpointEngine.js';

const existingTenant = { id: 'fortis', name: 'Fortis Accountancy', settings: '{}' };

beforeEach(() => {
  jest.clearAllMocks();
  sendMock.mockResolvedValue({ success: true, messageId: 'm1' });
  queueMock.mockResolvedValue({ id: 'q1', created: true });
  prismaMock.activityLog.findFirst.mockResolvedValue(null);
  prismaMock.activityLog.create.mockResolvedValue({});
  prismaMock.proposal.update.mockResolvedValue({});
  prismaMock.touchpoint.update.mockResolvedValue({});
});

describe('existing firm default fully_automated', () => {
  it('still sends automated reminders, chases and touchpoints unchanged', async () => {
    const sentAt = new Date(Date.now() - 4 * 24 * 60 * 60 * 1000);
    prismaMock.proposal.findMany.mockResolvedValue([
      {
        id: 'p1',
        tenantId: 'fortis',
        clientId: 'c1',
        createdById: 'u1',
        status: 'SENT',
        sentAt,
        viewedAt: null,
        validUntil: new Date(Date.now() + 20 * 24 * 60 * 60 * 1000),
        publicAccessEnabled: true,
        reference: 'P-1',
        title: 'Annual accounts',
        total: 1200,
        totalPence: 120000,
        shareToken: 'tok',
        emailHistory: '[]',
        client: {
          name: 'Acme Ltd',
          contactName: 'Ada',
          contactEmail: 'ada@acme.test',
          companyNumber: null,
        },
        tenant: existingTenant,
        services: [{ name: 'Accounts' }],
        createdBy: {
          firstName: 'Pat',
          lastName: 'Lee',
          role: 'PARTNER',
          email: 'pat@fortis.test',
        },
      },
    ]);

    await runEmailAutomation();
    expect(sendMock).toHaveBeenCalled();
    expect(queueMock).not.toHaveBeenCalled();

    sendMock.mockClear();
    queueMock.mockClear();
    prismaMock.proposal.findMany.mockResolvedValue([
      {
        id: 'p1',
        tenantId: 'fortis',
        clientId: 'c1',
        createdById: 'u1',
        reference: 'P-1',
        title: 'Annual accounts',
        totalPence: 120000,
        sentAt: new Date(Date.now() - 4 * 24 * 60 * 60 * 1000),
        shareToken: 'tok',
        emailHistory: '[]',
        client: {
          name: 'Acme Ltd',
          contactName: 'Ada',
          contactEmail: 'ada@acme.test',
          companyNumber: null,
        },
        tenant: {
          ...existingTenant,
          settings: JSON.stringify({
            proposals: { chaseSequenceEnabled: true, chaseSequenceDays: [3] },
          }),
        },
        services: [{ name: 'Accounts' }],
        createdBy: {
          firstName: 'Pat',
          lastName: 'Lee',
          role: 'PARTNER',
          email: 'pat@fortis.test',
        },
      },
    ]);

    await runProposalChaseJob();
    expect(sendMock).toHaveBeenCalled();
    expect(queueMock).not.toHaveBeenCalled();

    sendMock.mockClear();
    queueMock.mockClear();
    prismaMock.touchpoint.findMany.mockResolvedValue([
      {
        id: 'tp1',
        tenantId: 'fortis',
        clientId: 'c1',
        stage: 'PROPOSAL_ACCEPTED',
        status: 'PENDING',
        channel: 'EMAIL',
        requiresHumanApproval: false,
        scheduledFor: new Date(Date.now() - 1000),
        notes: null,
        client: {
          id: 'c1',
          name: 'Acme Ltd',
          contactName: 'Ada',
          contactEmail: 'ada@acme.test',
          lifecycleStage: 'PROPOSAL_ACCEPTED',
          marketingConsent: true,
          touchpointsPaused: false,
          tenantId: 'fortis',
        },
        template: {
          subject: 'Welcome {{client_name}}',
          body: '<p>Hello {{contact_name}}</p>',
          tone: 'WARM',
          isMarketing: false,
        },
        tenant: existingTenant,
      },
    ]);
    prismaMock.client.findUnique.mockResolvedValue({
      id: 'c1',
      tenantId: 'fortis',
      lifecycleStage: 'PROPOSAL_ACCEPTED',
    });

    await runTouchpointEngine();
    expect(sendMock).toHaveBeenCalled();
    expect(queueMock).not.toHaveBeenCalled();
  });
});
