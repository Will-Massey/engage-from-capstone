import {
  DEFAULT_TENANT_SECTOR,
  getTenantSector,
  isAgencySector,
  isTenantSector,
} from '../tenantSector';

describe('getTenantSector', () => {
  it('defaults missing, empty and invalid settings to accountancy', () => {
    for (const raw of [undefined, null, '', '{}', 'not-json', '[]', 42, { clara: {} }]) {
      expect(getTenantSector(raw)).toBe('accountancy');
    }
    expect(DEFAULT_TENANT_SECTOR).toBe('accountancy');
  });

  it('treats a Fortis-style settings document with no sector key as accountancy', () => {
    const fortisLike = JSON.stringify({
      professionalBody: 'ACCA',
      governingLaw: 'England and Wales',
      proposals: { defaultPaymentTermsDays: 7, termsSource: 'engage_default' },
      integrations: { webhookFormat: 'default' },
      sectorOrRegion: 'Midlands',
    });
    expect(getTenantSector(fortisLike)).toBe('accountancy');
    expect(isAgencySector(fortisLike)).toBe(false);
  });

  it('reads an explicit agency or accountancy value from a string or object', () => {
    expect(getTenantSector('{"sector":"agency"}')).toBe('agency');
    expect(getTenantSector({ sector: 'agency' })).toBe('agency');
    expect(getTenantSector({ sector: 'accountancy' })).toBe('accountancy');
    expect(isAgencySector({ sector: 'agency' })).toBe(true);
  });

  it('ignores unrecognised sector values rather than switching the firm', () => {
    expect(getTenantSector({ sector: 'marketing' })).toBe('accountancy');
    expect(getTenantSector({ sector: 'AGENCY' })).toBe('accountancy');
    expect(isTenantSector('agency')).toBe(true);
    expect(isTenantSector('practice')).toBe(false);
  });
});
