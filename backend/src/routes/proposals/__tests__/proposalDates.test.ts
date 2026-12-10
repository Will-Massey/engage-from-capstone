/**
 * Staff API: quote date and valid until are stored, defaulted, and refused
 * on accepted or signed proposals.
 */
import express from 'express';
import request from 'supertest';
import {
  addCalendarDays,
  londonTodayIso,
  USUAL_PROPOSAL_EXPIRY_DAYS,
  VALID_UNTIL_BEFORE_QUOTE_DATE,
} from '@shared/proposalDates';

jest.mock('../../../middleware/auth.js', () => ({
  authenticate: (req: express.Request, _res: express.Response, next: express.NextFunction) => {
    const r = req as express.Request & { tenantId?: string; user?: unknown };
    r.tenantId = 't1';
    r.user = {
      id: 'u1',
      email: 'a@x.com',
      firstName: 'A',
      lastName: 'B',
      role: 'PARTNER',
      tenantId: 't1',
    };
    next();
  },
  authorize:
    (...roles: string[]) =>
    (req: express.Request, res: express.Response, next: express.NextFunction) => {
      const role = (req as express.Request & { user?: { role?: string } }).user?.role;
      if (role && roles.includes(role)) return next();
      res.status(403).json({ success: false, error: { message: 'Forbidden' } });
    },
}));

const proposalFindFirst = jest.fn();
const proposalCreate = jest.fn();
const proposalUpdate = jest.fn();
const proposalCount = jest.fn();
const signatureCount = jest.fn();
const activityLogCreate = jest.fn();
const clientFindFirst = jest.fn();
const serviceTemplateFindMany = jest.fn();
const tenantFindUnique = jest.fn();

jest.mock('../../../config/database.js', () => ({
  prisma: {
    proposal: {
      findFirst: proposalFindFirst,
      create: proposalCreate,
      update: proposalUpdate,
      count: proposalCount,
    },
    proposalSignature: { count: signatureCount },
    activityLog: { create: activityLogCreate },
    client: { findFirst: clientFindFirst },
    serviceTemplate: { findMany: serviceTemplateFindMany },
    tenant: { findUnique: tenantFindUnique },
  },
}));

jest.mock('../../../config/sentry.js', () => ({
  captureException: jest.fn(),
  initSentry: jest.fn(),
  Sentry: {},
}));

import crudRoutes from '../crud.js';
import { errorHandler } from '../../../middleware/errorHandler.js';

function app() {
  const a = express();
  a.use(express.json());
  a.use('/api/proposals', crudRoutes);
  a.use(errorHandler);
  return a;
}

const serviceBody = {
  clientId: 'c1',
  title: 'December quote',
  services: [{ serviceId: 's1', displayPrice: 100, billingFrequency: 'MONTHLY', quantity: 1 }],
  coverLetter: 'A letter long enough to be stored with the proposal for the client.',
};

beforeEach(() => {
  proposalFindFirst.mockReset();
  proposalCreate.mockReset().mockImplementation(async ({ data }) => ({
    id: 'p1',
    ...data,
    services: data.services?.create || [],
    client: { id: 'c1', name: 'Acme Ltd' },
    createdBy: { firstName: 'A', lastName: 'B' },
  }));
  proposalUpdate.mockReset().mockImplementation(async ({ data }) => ({
    id: 'p1',
    title: 'December quote',
    status: 'DRAFT',
    services: [],
    ...data,
  }));
  proposalCount.mockReset().mockResolvedValue(0);
  signatureCount.mockReset().mockResolvedValue(0);
  activityLogCreate.mockReset().mockResolvedValue({});
  clientFindFirst.mockReset().mockResolvedValue({ id: 'c1', tenantId: 't1', name: 'Acme Ltd' });
  serviceTemplateFindMany.mockReset().mockResolvedValue([
    {
      id: 's1',
      name: 'Bookkeeping',
      description: 'Books',
      priceAmount: 100,
      basePrice: 100,
      billingCycle: 'MONTHLY',
      defaultFrequency: 'MONTHLY',
      vatRate: 'STANDARD_20',
      isVatApplicable: true,
      tags: '',
    },
  ]);
  tenantFindUnique.mockReset().mockResolvedValue({
    id: 't1',
    name: 'Marks and Co',
    settings: '{}',
    subscriptionTier: 'PROFESSIONAL',
  });
});

describe('POST /api/proposals dates', () => {
  it('defaults the quote date to today in London and valid until to the usual period', async () => {
    const res = await request(app()).post('/api/proposals').send(serviceBody);
    expect(res.status).toBe(201);
    const created = proposalCreate.mock.calls[0][0].data;
    const today = londonTodayIso();
    expect(created.quoteDate.toISOString().slice(0, 10)).toBe(today);
    expect(created.validUntil.toISOString().slice(0, 10)).toBe(
      addCalendarDays(today, USUAL_PROPOSAL_EXPIRY_DAYS)
    );
    expect(activityLogCreate.mock.calls[0][0].data.description).toMatch(/Quote date/);
  });

  it('stores explicit quote and valid until dates', async () => {
    const res = await request(app())
      .post('/api/proposals')
      .send({ ...serviceBody, quoteDate: '2026-12-01', validUntil: '2026-12-14' });
    expect(res.status).toBe(201);
    const created = proposalCreate.mock.calls[0][0].data;
    expect(created.quoteDate.toISOString()).toBe('2026-12-01T12:00:00.000Z');
    expect(created.validUntil.toISOString()).toBe('2026-12-14T12:00:00.000Z');
  });

  it('rejects 30 February and month 13 with a 400', async () => {
    const february = await request(app())
      .post('/api/proposals')
      .send({ ...serviceBody, quoteDate: '2026-02-30', validUntil: '2026-03-14' });
    expect(february.status).toBe(400);
    expect(february.body.error.message).toBe('That quote date is not a real calendar date.');
    expect(proposalCreate).not.toHaveBeenCalled();

    const month = await request(app())
      .post('/api/proposals')
      .send({ ...serviceBody, quoteDate: '2026-12-01', validUntil: '2026-13-01' });
    expect(month.status).toBe(400);
    expect(month.body.error.message).toBe('That valid until date is not a real calendar date.');
    expect(proposalCreate).not.toHaveBeenCalled();
  });

  it('rejects a valid until date before the quote date', async () => {
    const res = await request(app())
      .post('/api/proposals')
      .send({ ...serviceBody, quoteDate: '2026-12-14', validUntil: '2026-12-01' });
    expect(res.status).toBe(400);
    expect(res.body.error.message).toBe(VALID_UNTIL_BEFORE_QUOTE_DATE);
    expect(proposalCreate).not.toHaveBeenCalled();
  });
});

describe('PUT /api/proposals/:id dates', () => {
  const existing = {
    id: 'p1',
    tenantId: 't1',
    title: 'December quote',
    status: 'DRAFT',
    quoteDate: new Date('2026-11-26T09:00:00.000Z'),
    validUntil: new Date('2026-12-26T12:00:00.000Z'),
    viewedAt: null,
    shareToken: null,
    shareTokenExpiry: null,
    publicAccessEnabled: false,
    signature: null,
    customFields: '{}',
    services: [],
    client: { id: 'c1' },
  };

  it('stores a new quote date and valid until date and writes an audit note', async () => {
    proposalFindFirst.mockResolvedValue(existing);
    const res = await request(app())
      .put('/api/proposals/p1')
      .send({ quoteDate: '2026-12-01', validUntil: '2026-12-14' });
    expect(res.status).toBe(200);
    const data = proposalUpdate.mock.calls[0][0].data;
    expect(data.quoteDate.toISOString()).toBe('2026-12-01T12:00:00.000Z');
    expect(data.validUntil.toISOString()).toBe('2026-12-14T12:00:00.000Z');
    expect(activityLogCreate.mock.calls[0][0].data.description).toMatch(
      /Quote date 1 December 2026/
    );
    expect(activityLogCreate.mock.calls[0][0].data.description).toMatch(/14 December 2026/);
  });

  it('leaves a stored quote date unchanged when the same day is sent back', async () => {
    proposalFindFirst.mockResolvedValue({
      ...existing,
      quoteDate: new Date('2026-12-01T08:15:00.000Z'),
      validUntil: new Date('2026-12-14T12:00:00.000Z'),
    });
    const res = await request(app())
      .put('/api/proposals/p1')
      .send({ title: 'December quote', quoteDate: '2026-12-01', validUntil: '2026-12-14' });
    expect(res.status).toBe(200);
    const data = proposalUpdate.mock.calls[0][0].data;
    expect(data.quoteDate).toBeUndefined();
    expect(data.validUntil).toBeUndefined();
  });

  it('refuses date edits on an accepted proposal', async () => {
    proposalFindFirst.mockResolvedValue({ ...existing, status: 'ACCEPTED' });
    const res = await request(app())
      .put('/api/proposals/p1')
      .send({ quoteDate: '2026-12-01', validUntil: '2026-12-14' });
    expect(res.status).toBe(400);
    expect(res.body.error.message).toMatch(/accepted/i);
    expect(proposalUpdate).not.toHaveBeenCalled();
  });

  it('refuses date edits on a signed sent proposal', async () => {
    proposalFindFirst.mockResolvedValue({ ...existing, status: 'SENT', signature: 'signed' });
    signatureCount.mockResolvedValue(1);
    const res = await request(app())
      .put('/api/proposals/p1')
      .send({ quoteDate: '2026-12-01', validUntil: '2026-12-14' });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('SIGNED_PROPOSAL');
    expect(proposalUpdate).not.toHaveBeenCalled();
  });
});
