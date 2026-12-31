import express from 'express';
import request from 'supertest';
import type { UserRole } from '@prisma/client';

const mintGrokToken = jest.fn();
const revokeGrokTokens = jest.fn();
const activeGrokTokenSummary = jest.fn();

jest.mock('../../config/logger.js', () => ({
  __esModule: true,
  default: { info: jest.fn(), warn: jest.fn(), error: jest.fn() },
}));

jest.mock('../../services/grok/grokKeys.js', () => ({
  GROK_STAFF_ROLES: ['ADMIN', 'PARTNER', 'MANAGER', 'SENIOR'],
  canManageGrokConnector: (role: string) => role !== 'JUNIOR',
  grokTokenExpiryReminder: (expiresAt: Date | null) => Boolean(expiresAt),
  activeGrokTokenSummary: (...args: unknown[]) => activeGrokTokenSummary(...args),
  mintGrokToken: (...args: unknown[]) => mintGrokToken(...args),
  revokeGrokTokens: (...args: unknown[]) => revokeGrokTokens(...args),
  publicGrokMcpUrl: () => 'https://capstonesoftware.co.uk/engage/api/grok/mcp',
}));

jest.mock('../../middleware/auth.js', () => ({
  authenticate: (req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (req.headers['x-test-user'] !== '1') {
      res.status(401).json({
        success: false,
        error: { code: 'UNAUTHORIZED', message: 'Access token is required' },
      });
      return;
    }
    const role = String(req.headers['x-test-role'] || 'PARTNER');
    const authed = req as express.Request & {
      tenantId?: string;
      user?: {
        id: string;
        role: string;
        email: string;
        firstName: string;
        lastName: string;
        tenantId: string;
      };
    };
    authed.tenantId = 't1';
    authed.user = {
      id: 'u1',
      email: 'caroline@example.test',
      firstName: 'Caroline',
      lastName: 'Marks',
      role: role as UserRole,
      tenantId: 't1',
    };
    next();
  },
  authorize:
    (...roles: string[]) =>
    (req: express.Request, res: express.Response, next: express.NextFunction) => {
      const role = (req as express.Request & { user?: { role?: string } }).user?.role;
      if (role === 'MD' || (role && roles.includes(role))) return next();
      res.status(403).json({
        success: false,
        error: { code: 'FORBIDDEN', message: 'Insufficient permissions' },
      });
    },
}));

import grokStaff from '../grokConnectorStaff';

const SECRET = 'eng_grok_secret_shown_once';

function app() {
  const a = express();
  a.use(express.json());
  a.use('/api/integrations/grok', grokStaff);
  return a;
}

describe('staff grok connector token', () => {
  beforeEach(() => {
    mintGrokToken.mockReset().mockResolvedValue({
      token: SECRET,
      prefix: 'eng_grok_abcd1234',
      previousRevoked: 0,
    });
    revokeGrokTokens.mockReset().mockResolvedValue(1);
    activeGrokTokenSummary.mockReset().mockResolvedValue({
      prefix: 'eng_grok_abcd1234',
      scopes: 'read,draft_proposals,send_proposals',
      createdAt: new Date('2026-12-10T09:00:00.000Z'),
      lastUsedAt: null,
      expiresAt: null,
    });
  });

  it('requires a signed-in user', async () => {
    const res = await request(app())
      .post('/api/integrations/grok/token')
      .send({ email: 'other@example.test' });
    expect(res.status).toBe(401);
    expect(mintGrokToken).not.toHaveBeenCalled();
  });

  it('refuses a junior', async () => {
    const res = await request(app())
      .post('/api/integrations/grok/token')
      .set('x-test-user', '1')
      .set('x-test-role', 'JUNIOR')
      .send({});
    expect(res.status).toBe(403);
    expect(mintGrokToken).not.toHaveBeenCalled();
  });

  it('mints a token for the signed-in user only and shows it once', async () => {
    const res = await request(app())
      .post('/api/integrations/grok/token')
      .set('x-test-user', '1')
      .set('x-test-role', 'PARTNER')
      .send({ email: 'someone-else@example.test', userId: 'other-user' });
    expect(res.status).toBe(201);
    expect(res.body.data.token).toBe(SECRET);
    expect(res.body.data.shown_once).toBe(true);
    expect(res.body.data.endpoint).toBe('https://capstonesoftware.co.uk/engage/api/grok/mcp');
    expect(mintGrokToken).toHaveBeenCalledWith({ userId: 'u1', name: 'Grok Bot' });
  });

  it('lists the prefix and does not return the secret', async () => {
    const res = await request(app()).get('/api/integrations/grok').set('x-test-user', '1');
    expect(res.status).toBe(200);
    expect(res.body.data.active.prefix).toBe('eng_grok_abcd1234');
    expect(res.body.data.token).toBeUndefined();
    expect(JSON.stringify(res.body)).not.toContain(SECRET);
    expect(activeGrokTokenSummary).toHaveBeenCalledWith('u1');
  });

  it('rotates the signed-in user token and shows the replacement once', async () => {
    const res = await request(app())
      .post('/api/integrations/grok/token/rotate')
      .set('x-test-user', '1')
      .set('x-test-role', 'PARTNER')
      .send({});
    expect(res.status).toBe(201);
    expect(res.body.data.token).toBe(SECRET);
    expect(mintGrokToken).toHaveBeenCalledWith({
      userId: 'u1',
      name: 'Grok Bot',
      rotate: true,
    });
  });

  it('revokes only the signed-in user', async () => {
    const res = await request(app())
      .delete('/api/integrations/grok/token')
      .set('x-test-user', '1')
      .send({ userId: 'other-user' });
    expect(res.status).toBe(200);
    expect(res.body.data.revoked).toBe(1);
    expect(revokeGrokTokens).toHaveBeenCalledWith({ userId: 'u1' });
  });
});
