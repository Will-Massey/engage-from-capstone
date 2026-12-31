import {
  getTenantSector,
  mergeSectorIntoSettings,
  tenantSectorPayload,
} from '../tenantSectorSettings.js';

describe('tenantSectorSettings', () => {
  it('resolves a missing sector as accountancy for existing firms', () => {
    expect(getTenantSector('{}')).toBe('accountancy');
    expect(tenantSectorPayload({ professionalBody: 'ACCA' })).toEqual({ sector: 'accountancy' });
  });

  it('merges sector into existing settings without dropping other keys', () => {
    const merged = JSON.parse(
      mergeSectorIntoSettings(
        JSON.stringify({
          integrations: { webhookFormat: 'zapier' },
          professionalBody: 'ICAEW',
        }),
        'agency'
      )
    );
    expect(merged).toEqual({
      integrations: { webhookFormat: 'zapier' },
      professionalBody: 'ICAEW',
      sector: 'agency',
    });
  });
});
