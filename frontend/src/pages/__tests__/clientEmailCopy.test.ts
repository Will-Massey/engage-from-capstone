import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const files = [
  'src/pages/EmailApprovals.tsx',
  'src/pages/auth/Onboarding.tsx',
  'src/pages/Settings.tsx',
  'src/components/dashboard/PendingClientEmailsFlag.tsx',
];

describe('client email approval copy', () => {
  it('uses the requested labels and avoids fail or leak in the new screens', () => {
    const approvals = readFileSync(resolve(__dirname, '../EmailApprovals.tsx'), 'utf8');
    const flag = readFileSync(
      resolve(__dirname, '../../components/dashboard/PendingClientEmailsFlag.tsx'),
      'utf8'
    );
    const onboarding = readFileSync(resolve(__dirname, '../auth/Onboarding.tsx'), 'utf8');

    expect(approvals).toContain('Email approvals');
    expect(flag).toContain('waiting for approval');
    expect(onboarding).toContain('Fully automated');
    expect(onboarding).toContain('Approve before sending');
    expect(onboarding).toContain('Client emails');

    for (const file of files) {
      const text = readFileSync(resolve(__dirname, '../../..', file), 'utf8').toLowerCase();
      const uiBits = text
        .split('\n')
        .filter(
          (line) => line.includes('>') || line.includes('toast.') || line.includes('placeholder')
        )
        .join('\n');
      expect(uiBits).not.toMatch(/\bfail\b/);
      expect(uiBits).not.toMatch(/\bleak\b/);
    }
  });
});
