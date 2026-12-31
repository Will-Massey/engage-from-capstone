import { readFileSync } from 'fs';
import { resolve } from 'path';
import { describe, expect, it } from 'vitest';

const files = [
  '../EmailApprovals.tsx',
  '../../components/dashboard/PendingClientEmailsFlag.tsx',
];

describe('email approvals UI copy', () => {
  it('uses plain UK English and avoids banned wording', () => {
    for (const relative of files) {
      const source = readFileSync(resolve(__dirname, relative), 'utf8');
      expect(source).not.toMatch(/[—]/);
      expect(source.toLowerCase()).not.toMatch(/\bfail(?:ed|ing|ure)?\b/);
    }
  });
});
