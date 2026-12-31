import express from 'express';
import request from 'supertest';

const getTenantAiKeyStatus = jest.fn();

jest.mock('../../services/tenantAiKeys.js', () => ({
  AI_KEY_ADMIN_ROLES: ['ADMIN', 'PARTNER', 'MD'],
  getTenantAiKeyStatus: (...args: unknown[]) => getTenantAiKeyStatus(...args),
  saveTenantAiProviderKey: jest.fn(),
  revokeTenantAiProviderKey: jest.fn(),
  setTenantPlatformKeyFallback: jest.fn(),
}));

jest.mock('../../middleware/auth.js', () => ({
  authenticate: (req: express.Request, _res: express.Response, next: express.NextFunction) => {
    const role = String(req.headers['x-test-role'] || 'SENIOR');
    (req as { user?: unknown }).user = {
      id: 'u1',
      email: 'staff@example.test',
      firstName: 'Sam',
      lastName: 'Staff',
      role,
      tenantId: 't1',
    };
    next();
  },
  authorize:
    (...roles: string[]) =>
    (req: express.Request, res: express.Response, next: express.NextFunction) => {
      const role = (req as express.Request & { user?: { role?: string } }).user?.role;
      if (role && roles.includes(role)) return next();
      res.status(403).json({ success: false, error: { code: 'FORBIDDEN' } });
    },
}));

import tenantAiKeyRoutes from '../tenantAiKeys';

describe('firm AI key visibility', () => {
  beforeEach(() => {
    getTenantAiKeyStatus.mockReset().mockResolvedValue({
      keys: [
        {
          provider: 'xai',
          lastFour: '9f3a',
          createdAt: '2026-12-31T10:00:00.000Z',
          updatedAt: '2026-12-31T10:00:00.000Z',
        },
      ],
      usePlatformKey: true,
      platformFallbackDefault: true,
    });
  });

  function app() {
    const a = express();
    a.use(express.json());
    a.use('/api/integrations/ai-keys', tenantAiKeyRoutes);
    return a;
  }

  it('hides the last four characters from ordinary staff', async () => {
    const res = await request(app()).get('/api/integrations/ai-keys').set('x-test-role', 'SENIOR');
    expect(res.status).toBe(200);
    expect(res.body.data.can_manage).toBe(false);
    expect(res.body.data.keys).toEqual([]);
    expect(JSON.stringify(res.body)).not.toContain('9f3a');
  });

  it('shows the last four characters to a practice admin', async () => {
    const res = await request(app()).get('/api/integrations/ai-keys').set('x-test-role', 'PARTNER');
    expect(res.status).toBe(200);
    expect(res.body.data.keys[0].lastFour).toBe('9f3a');
  });
});
