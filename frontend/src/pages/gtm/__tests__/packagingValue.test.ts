import { comparePackaging, formatPackagingPitch, recommendEngageTier } from '../packagingValue';

describe('recommendEngageTier', () => {
  it('keeps a sole practitioner on Solo and a team on Practice', () => {
    expect(recommendEngageTier({ clients: 40, users: 1 }).tier.id).toBe('SOLO');
    expect(recommendEngageTier({ clients: 80, users: 2 }).tier.id).toBe('PRACTICE');
    expect(recommendEngageTier({ clients: 20, users: 6 }).tier.id).toBe('PRACTICE');
  });
});

describe('comparePackaging', () => {
  it('shows Engage cheaper on sticker at 120 clients without matching £9', () => {
    const cmp = comparePackaging({ clients: 120, users: 6 });
    expect(cmp.recommended.id).toBe('PRACTICE');
    expect(cmp.engagerMonthly).toBe(1080);
    expect(cmp.engageMonthly).toBe(59);
    expect(cmp.engageCheaperOnSticker).toBe(true);
    expect(cmp.engagePerClient).toBe(0.49);
  });
});

describe('formatPackagingPitch', () => {
  it('refuses a race to the bottom and names the published plans', () => {
    const comparison = comparePackaging({ clients: 40, users: 1 });
    const pitch = formatPackagingPitch({ clients: 40, users: 1, comparison });
    expect(pitch).toContain('Solo');
    expect(pitch).toContain('£29 a month + VAT');
    expect(pitch).toContain('£59 a month + VAT');
    expect(pitch).toContain('do not race to £8/client');
    expect(pitch).not.toMatch(/£8\/client\/mo/);
    expect(pitch).not.toContain('£79');
    expect(pitch).not.toContain('Professional');
  });
});
