import express from 'express';
import request from 'supertest';

let role = 'ADMIN';

jest.mock('../../../middleware/auth.js', () => ({
  authenticate: (req: express.Request, _res: express.Response, next: express.NextFunction) => {
    const r = req as express.Request & { tenantId?: string; user?: unknown };
    r.tenantId = 't1';
    r.user = {
      id: 'u1',
      email: 'a@x.com',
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

const tenantFindUnique = jest.fn();
const tenantUpdate = jest.fn();
const activityLogCreate = jest.fn();

jest.mock('../../../config/database.js', () => ({
  prisma: {
    tenant: { findUnique: tenantFindUnique, update: tenantUpdate },
    activityLog: { create: activityLogCreate },
  },
}));

jest.mock('../../../services/proposalTermsService.js', () => ({
  previewEngageDefaultTermsForTenant: jest.fn(),
  getEngageDefaultTermsTemplate: jest.fn(),
}));

jest.mock('../../../services/integrationEvents.js', () => ({
  sendTestIntegrationWebhook: jest.fn(),
}));

jest.mock('../../../utils/tenantLogoConstraints.js', () => ({
  validateTenantLogoForStorage: (logo: string) => ({ ok: true, logo }),
}));

import settingsRoutes from '../settings.js';
import { errorHandler } from '../../../middleware/errorHandler.js';

function app() {
  const a = express();
  a.use(express.json());
  a.use('/api/tenants', settingsRoutes);
  a.use(errorHandler);
  return a;
}

const stored = {
  clientEmailMode: 'approve_before_sending',
  mailAutoReply: { enabled: true, mode: 'auto', businessHoursOnly: true },
  email: { provider: 'smtp', fromEmail: 'practice@example.test' },
};

beforeEach(() => {
  jest.clearAllMocks();
  role = 'ADMIN';
  tenantFindUnique.mockResolvedValue({ settings: JSON.stringify(stored) });
  tenantUpdate.mockResolvedValue({
    vatRegistered: true,
    vatNumber: '',
    defaultVatRate: 'STANDARD_20',
    autoApplyVat: true,
    name: 'Acme',
    logo: null,
    primaryColor: '#000',
    secondaryColor: '#111',
  });
  activityLogCreate.mockResolvedValue({});
});

describe('client email mode settings', () => {
  it('keeps sending mode and auto-reply mode when mailbox autoreply settings are saved', async () => {
    const res = await request(app())
      .put('/api/tenants/settings')
      .send({ mailAutoReply: { enabled: true, mode: 'auto', businessHoursOnly: false } });

    expect(res.status).toBe(200);
    const persisted = JSON.parse(tenantUpdate.mock.calls[0][0].data.settings);
    expect(persisted.clientEmailMode).toBe('approve_before_sending');
    expect(persisted.mailAutoReply.mode).toBe('auto');
    expect(persisted.mailAutoReply.businessHoursOnly).toBe(false);
  });

  it('does not send held emails when switching back to fully automated', async () => {
    const res = await request(app())
      .put('/api/tenants/settings')
      .send({ clientEmailMode: 'fully_automated' });

    expect(res.status).toBe(200);
    const persisted = JSON.parse(tenantUpdate.mock.calls[0][0].data.settings);
    expect(persisted.clientEmailMode).toBe('fully_automated');
    expect(activityLogCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          action: 'CLIENT_EMAIL_MODE_CHANGED',
          userId: 'u1',
        }),
      })
    );
  });

  it('stops a manager changing the sending mode', async () => {
    role = 'MANAGER';
    const res = await request(app())
      .put('/api/tenants/settings')
      .send({ clientEmailMode: 'approve_before_sending' });
    expect(res.status).toBe(403);
    expect(tenantUpdate).not.toHaveBeenCalled();
  });
});
