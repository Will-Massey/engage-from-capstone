import { publishedPlanName } from '../publishedPlanName';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

describe('publishedPlanName', () => {
  it('maps stored tier keys to the published Solo and Practice names', () => {
    expect(publishedPlanName('STARTER')).toBe('Solo');
    expect(publishedPlanName('PROFESSIONAL')).toBe('Practice');
    expect(publishedPlanName('PROFESSIONAL_ANNUAL')).toBe('Practice');
  });

  it('prefers the billing config name when one is present', () => {
    expect(publishedPlanName('PROFESSIONAL', 'Practice')).toBe('Practice');
  });

  it('does not show the internal Professional key', () => {
    expect(publishedPlanName('PROFESSIONAL')).not.toBe('PROFESSIONAL');
    expect(publishedPlanName('UNKNOWN_TIER')).toBe('Current plan');
  });
});

describe('Subscription plan wording', () => {
  const source = readFileSync(resolve(__dirname, '../Subscription.tsx'), 'utf8');

  it('shows the published plan name rather than the stored tier key', () => {
    expect(source).toContain('publishedPlanName');
    expect(source).toContain('Active plan:');
    expect(source).not.toContain('Active plan: {activeTier}');
  });
});
