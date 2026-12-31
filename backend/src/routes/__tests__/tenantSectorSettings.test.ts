/**
 * Sector is stored on Tenant.settings JSON. Existing firms with no key read as
 * accountancy. Later changes are administrator-only and logged.
 */
import express from 'express';
import request from 'supertest';

let currentRole: 'ADMIN' | 'PARTNER' | 'MANAGER' | 'MD' = 'ADMIN';

jest.mock('../../middleware/auth.js', () => ({
  authenticate: (req: express.Request, _res: express.Response, next: express.NextFunction) => {
    const r = req as express.Request & { tenantId?: string; user?: unknown };
    r.tenantId = 't1';
    r.user = {
      id: 'u1',
      email: 'admin@example.test',
      firstName: 'Ada',
      lastName: 'Admin',
      role: currentRole,
      tenantId: 't1',
    };
    next();
  },
  authorize:
    (...roles: string[]) =>
    (req: express.Request, res: express.Response, next: express.NextFunction) => {
      const role = (req as express.Request & { user?: { role?: string } }).user?.role;
      if (role === 'ADMIN' || role === 'MD' || (role && roles.includes(role))) return next();
      res.status(403).json({ success: false, error: { message: 'Forbidden' } });
    },
}));

const tenantFindUnique = jest.fn();
const tenantUpdate = jest.fn();
const activityLogCreate = jest.fn();

jest.mock('../../config/database.js', () => ({
  prisma: {
    tenant: { findUnique: tenantFindUnique, update: tenantUpdate },
    activityLog: { create: activityLogCreate },
    tenantPayoutSettings: { findUnique: jest.fn() },
  },
}));

jest.mock('../../services/proposalTermsService.js', () => ({
  getEngageDefaultTermsTemplate: jest.fn(),
  getEngageDefaultTermsTemplateForTenant: jest.fn(),
  previewEngageDefaultTermsForTenant: jest.fn(),
}));

jest.mock('../../services/integrationEvents.js', () => ({
  sendTestIntegrationWebhook: jest.fn(),
}));

import settingsRoutes from '../tenants/settings.js';
import { errorHandler } from '../../middleware/errorHandler.js';

function makeApp() {
  const app = express();
  app.use(express.json());
  app.use('/api/tenants', settingsRoutes);
  app.use(errorHandler);
  return app;
}

const FORTIS_LIKE_SETTINGS = {
  professionalBody: 'ACCA',
  governingLaw: 'England and Wales',
  integrations: { webhookUrl: 'https://hooks.example.test/engage', webhookFormat: 'default' },
  proposals: { defaultPaymentTermsDays: 7 },
};

describe('GET /api/tenants/settings sector', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    currentRole = 'ADMIN';
    tenantFindUnique.mockResolvedValue({
      id: 't1',
      name: 'Fortis Example Practice',
      logo: null,
      primaryColor: '#0ea5e9',
      secondaryColor: '#0284c7',
      vatRegistered: true,
      vatNumber: null,
      defaultVatRate: 'STANDARD_20',
      autoApplyVat: true,
      settings: JSON.stringify(FORTIS_LIKE_SETTINGS),
    });
  });

  it('returns accountancy when an existing firm has no stored sector', async () => {
    const res = await request(makeApp()).get('/api/tenants/settings');
    expect(res.status).toBe(200);
    expect(res.body.data.sector).toBe('accountancy');
    expect(res.body.data.professionalBody).toBe('ACCA');
    expect(res.body.data.integrations).toEqual(FORTIS_LIKE_SETTINGS.integrations);
  });
});

describe('PUT /api/tenants/settings sector', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    currentRole = 'ADMIN';
    tenantFindUnique.mockResolvedValue({
      settings: JSON.stringify(FORTIS_LIKE_SETTINGS),
    });
    tenantUpdate.mockImplementation(async ({ data }: { data: { settings: string } }) => ({
      vatRegistered: true,
      vatNumber: null,
      defaultVatRate: 'STANDARD_20',
      autoApplyVat: true,
      name: 'Fortis Example Practice',
      logo: null,
      primaryColor: '#0ea5e9',
      secondaryColor: '#0284c7',
      settings: data.settings,
    }));
    activityLogCreate.mockResolvedValue({});
  });

  it('lets an administrator change sector and keeps unrelated settings', async () => {
    const res = await request(makeApp()).put('/api/tenants/settings').send({ sector: 'agency' });
    expect(res.status).toBe(200);
    const stored = JSON.parse(tenantUpdate.mock.calls[0][0].data.settings);
    expect(stored.sector).toBe('agency');
    expect(stored.integrations).toEqual(FORTIS_LIKE_SETTINGS.integrations);
    expect(stored.professionalBody).toBe('ACCA');
    expect(activityLogCreate).toHaveBeenCalledWith({
      data: expect.objectContaining({
        action: 'TENANT_SECTOR_CHANGED',
        tenantId: 't1',
      }),
    });
  });

  it('refuses a sector change from a partner', async () => {
    currentRole = 'PARTNER';
    const res = await request(makeApp()).put('/api/tenants/settings').send({ sector: 'agency' });
    expect(res.status).toBe(403);
    expect(tenantUpdate).not.toHaveBeenCalled();
  });

  it('does not write a sector key when a partner saves other settings', async () => {
    currentRole = 'PARTNER';
    const res = await request(makeApp())
      .put('/api/tenants/settings')
      .send({ phone: '01327 000000' });
    expect(res.status).toBe(200);
    const stored = JSON.parse(tenantUpdate.mock.calls[0][0].data.settings);
    expect(stored.sector).toBeUndefined();
    expect(stored.integrations).toEqual(FORTIS_LIKE_SETTINGS.integrations);
  });
});
