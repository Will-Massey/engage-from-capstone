import express from 'express';
import request from 'supertest';
import type { UserRole } from '@prisma/client';

const confirmDraftForAssistant = jest.fn();
const assistantConfirmationStatus = jest.fn();

jest.mock('../../services/grok/grokConfirm.js', () => ({
  confirmDraftForAssistant: (...args: unknown[]) => confirmDraftForAssistant(...args),
  assistantConfirmationStatus: (...args: unknown[]) => assistantConfirmationStatus(...args),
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

import assistantConfirm from '../proposals/assistantConfirm';

function app() {
  const a = express();
  a.use(express.json());
  a.use('/api/proposals', assistantConfirm);
  return a;
}

describe('POST /api/proposals/:id/confirm-for-assistant', () => {
  beforeEach(() => {
    confirmDraftForAssistant.mockReset().mockResolvedValue({
      proposal_id: 'p1',
      reference: 'PROP-1',
      confirmed: true,
      confirmed_at: '2026-12-10T09:00:00.000Z',
      already_confirmed: false,
    });
    assistantConfirmationStatus.mockReset();
  });

  it('requires a staff session', async () => {
    const res = await request(app()).post('/api/proposals/p1/confirm-for-assistant').send({});
    expect(res.status).toBe(401);
    expect(confirmDraftForAssistant).not.toHaveBeenCalled();
  });

  it('refuses a junior', async () => {
    const res = await request(app())
      .post('/api/proposals/p1/confirm-for-assistant')
      .set('x-test-user', '1')
      .set('x-test-role', 'JUNIOR')
      .send({});
    expect(res.status).toBe(403);
    expect(confirmDraftForAssistant).not.toHaveBeenCalled();
  });

  it('confirms the current draft for the signed-in user and does not return a token', async () => {
    const res = await request(app())
      .post('/api/proposals/p1/confirm-for-assistant')
      .set('x-test-user', '1')
      .set('x-test-role', 'PARTNER')
      .send({ status: 'SENT', token: 'eng_grok_should_not_matter' });
    expect(res.status).toBe(200);
    expect(res.body.data.confirmed).toBe(true);
    expect(res.body.data.reference).toBe('PROP-1');
    expect(JSON.stringify(res.body)).not.toContain('eng_grok_');
    expect(confirmDraftForAssistant).toHaveBeenCalledWith({
      tenantId: 't1',
      userId: 'u1',
      proposalId: 'p1',
    });
  });
});
