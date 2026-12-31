import { describe, expect, it } from 'vitest';
import { getTenantSector } from '@shared/tenantSector';

describe('getTenantSector', () => {
  it('defaults existing firm settings with no sector to accountancy', () => {
    expect(getTenantSector(undefined)).toBe('accountancy');
    expect(
      getTenantSector({
        professionalBody: 'ACCA',
        sectorOrRegion: 'Midlands',
      })
    ).toBe('accountancy');
  });

  it('reads agency when the firm setting is agency', () => {
    expect(getTenantSector({ sector: 'agency' })).toBe('agency');
  });
});
