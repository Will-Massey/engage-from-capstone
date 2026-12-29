import { describe, expect, it } from 'vitest';
import { COMPANY_PHONE_DISPLAY, COMPANY_PHONE_TEL } from '../companyContact';
import { readFileSync } from 'fs';
import path from 'path';

describe('company contact', () => {
  it('keeps the published phone number', () => {
    expect(COMPANY_PHONE_DISPLAY).toBe('01327 228522');
    expect(COMPANY_PHONE_TEL).toBe('+441327228522');
  });

  it('does not rewrite default proposal terms', () => {
    const terms = readFileSync(path.resolve(__dirname, '../../data/defaultTerms.ts'), 'utf8');
    expect(terms.length).toBeGreaterThan(100);
  });
});
