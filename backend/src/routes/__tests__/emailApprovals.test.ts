import express from 'express';
import request from 'supertest';

let role = 'MANAGER';

jest.mock('../../middleware/auth.js', () => ({
  authenticate: (req: express.Request, _res: express.Response, next: express.NextFunction) => {
    const r = req as express.Request & { tenantId?: string; user?: unknown };
    r.tenantId = 't1';
    r.user = {
      id: 'u1',
      email: 'staff@x.com',
      firstName: 'A',
      lastName: 'B',
      role: role as any,
      tenantId: 't1',
    };
    next();
  },
  authorize:
    (...roles: string[]) =>
    (req: express.Request, res: express.Response, next: express.NextFunction) => {
      const userRole = (req as express.Request & { user?: { role?: string } }).user?.role;
      if (userRole === 'ADMIN' || userRole === 'MD' || (userRole && roles.includes(userRole))) {
        return next();
      }
      res.status(403).json({ success: false, error: { message: 'Forbidden' } });
    },
}));

jest.mock('../../middleware/tenant.js', () => ({
  validateTenantMembership: (
    _req: express.Request,
    _res: express.Response,
    next: express.NextFunction
  ) => next(),
}));

const approve = jest.fn();
const reject = jest.fn();

jest.mock('../../services/clientEmailApprovals/queue.js', () => ({
  approveAndSendApproval: (...args: unknown[]) => approve(...args),
  rejectApproval: (...args: unknown[]) => reject(...args),
  getApprovalForTenant: jest.fn(),
  getApprovalSummary: jest.fn().mockResolvedValue({ pendingCount: 0 }),
  listPendingApprovals: jest.fn().mockResolvedValue([]),
}));

jest.mock('../../config/database.js', () => ({
  prisma: {
    tenant: { findUnique: jest.fn().mockResolvedValue({ settings: '{}' }) },
  },
}));

import emailApprovalsRoutes from '../emailApprovals.js';
import { errorHandler } from '../../middleware/errorHandler.js';

function app() {
  const a = express();
  a.use(express.json());
  a.use('/api/email-approvals', emailApprovalsRoutes);
  a.use(errorHandler);
  return a;
}

beforeEach(() => {
  jest.clearAllMocks();
  approve.mockResolvedValue(undefined);
  reject.mockResolvedValue(undefined);
});

describe('email approval permissions', () => {
  it('lets a partner approve a held email', async () => {
    role = 'PARTNER';
    const res = await request(app()).post('/api/email-approvals/a1/approve');
    expect(res.status).toBe(200);
    expect(approve).toHaveBeenCalled();
  });

  it('does not let a manager approve a held email', async () => {
    role = 'MANAGER';
    const res = await request(app()).post('/api/email-approvals/a1/approve');
    expect(res.status).toBe(403);
    expect(approve).not.toHaveBeenCalled();
  });

  it('does not let a senior reject a held email', async () => {
    role = 'SENIOR';
    const res = await request(app()).post('/api/email-approvals/a1/reject').send({});
    expect(res.status).toBe(403);
    expect(reject).not.toHaveBeenCalled();
  });
});
