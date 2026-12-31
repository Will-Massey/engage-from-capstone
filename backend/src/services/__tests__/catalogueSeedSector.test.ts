/**
 * Catalogue seeding follows Tenant.settings.sector. A missing key keeps the
 * accountancy import path used by every existing firm.
 */
const tenantFindUnique = jest.fn();
const serviceFindFirst = jest.fn();
const serviceCreate = jest.fn();
const serviceCount = jest.fn();

jest.mock('../../config/database.js', () => ({
  prisma: {
    tenant: { findUnique: (...args: unknown[]) => tenantFindUnique(...args) },
    serviceTemplate: {
      findFirst: (...args: unknown[]) => serviceFindFirst(...args),
      create: (...args: unknown[]) => serviceCreate(...args),
      count: (...args: unknown[]) => serviceCount(...args),
    },
  },
}));

import { ensureTenantUkServiceCatalogue } from '../catalogueSeedService.js';

describe('ensureTenantUkServiceCatalogue sector branching', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    serviceFindFirst.mockResolvedValue(null);
    serviceCreate.mockResolvedValue({});
    serviceCount.mockResolvedValue(1);
  });

  it('imports accountancy services when settings have no sector key', async () => {
    tenantFindUnique.mockResolvedValue({
      settings: JSON.stringify({
        professionalBody: 'ACCA',
        integrations: { webhookFormat: 'default' },
      }),
    });

    await ensureTenantUkServiceCatalogue('fortis-like-tenant');

    const createdNames = serviceCreate.mock.calls.map(
      (call: [{ data: { name: string } }]) => call[0].data.name
    );
    expect(createdNames).toContain('Statutory Annual Accounts');
    expect(createdNames).toContain('Personal Tax Return (SA100)');
    expect(createdNames).not.toContain('Monthly marketing retainer');
    expect(createdNames).not.toContain('Website build project');
  });

  it('imports agency services when sector is agency', async () => {
    tenantFindUnique.mockResolvedValue({
      settings: JSON.stringify({ sector: 'agency' }),
    });

    await ensureTenantUkServiceCatalogue('agency-tenant');

    const createdNames = serviceCreate.mock.calls.map(
      (call: [{ data: { name: string } }]) => call[0].data.name
    );
    expect(createdNames).toContain('Monthly marketing retainer');
    expect(createdNames).toContain('Hourly support');
    expect(createdNames).toContain('Paid media management');
    expect(createdNames).not.toContain('Statutory Annual Accounts');
    expect(createdNames).not.toContain('MTD ITSA Quarterly Return');
  });
});
