import express from 'express';
import request from 'supertest';

let currentTenant = 't1';

jest.mock('../../middleware/auth.js', () => ({
  authenticate: (req: express.Request, _res: express.Response, next: express.NextFunction) => {
    const r = req as express.Request & { tenantId?: string; user?: unknown };
    r.tenantId = currentTenant;
    r.user = {
      id: 'u1',
      email: 'partner@practice.test',
      firstName: 'Pat',
      lastName: 'Lee',
      role: 'PARTNER',
      tenantId: currentTenant,
    };
    next();
  },
}));

jest.mock('../../middleware/tenant.js', () => ({
  validateTenantMembership: (
    _req: express.Request,
    _res: express.Response,
    next: express.NextFunction
  ) => next(),
}));

const listPendingApprovals = jest.fn();
const getApprovalSummary = jest.fn();
const getApprovalForTenant = jest.fn();
const approveAndSendApproval = jest.fn();
const rejectApproval = jest.fn();

jest.mock('../../config/database.js', () => ({
  prisma: {
    tenant: {
      findUnique: jest.fn().mockResolvedValue({
        settings: JSON.stringify({ clientEmailMode: 'approve_before_sending' }),
      }),
    },
  },
}));

jest.mock('../../services/clientEmailApprovals/queue.js', () => ({
  listPendingApprovals: (...a: unknown[]) => listPendingApprovals(...a),
  getApprovalSummary: (...a: unknown[]) => getApprovalSummary(...a),
  getApprovalForTenant: (...a: unknown[]) => getApprovalForTenant(...a),
  approveAndSendApproval: (...a: unknown[]) => approveAndSendApproval(...a),
  rejectApproval: (...a: unknown[]) => rejectApproval(...a),
}));

import emailApprovalsRoutes from '../emailApprovals.js';
import { errorHandler } from '../../middleware/errorHandler.js';

function makeApp() {
  const app = express();
  app.use(express.json());
  app.use('/api/email-approvals', emailApprovalsRoutes);
  app.use(errorHandler);
  return app;
}

describe('email approvals routes', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    currentTenant = 't1';
    getApprovalSummary.mockResolvedValue({
      pendingCount: 3,
      oldestCreatedAt: new Date('2026-12-30T12:00:00.000Z'),
      oldestWaitMs: 86400000,
      oldestWaitLabel: '24 hours',
    });
    listPendingApprovals.mockResolvedValue([]);
  });

  it('returns the badge count and oldest wait for the signed-in practice', async () => {
    const res = await request(makeApp()).get('/api/email-approvals/summary');
    expect(res.status).toBe(200);
    expect(res.body.data.pendingCount).toBe(3);
    expect(res.body.data.oldestWaitLabel).toBe('24 hours');
    expect(getApprovalSummary).toHaveBeenCalledWith('t1');
  });

  it('lists only the current practice queue', async () => {
    currentTenant = 't2';
    await request(makeApp()).get('/api/email-approvals');
    expect(listPendingApprovals).toHaveBeenCalledWith('t2');
  });
});
