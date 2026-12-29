import { readFileSync } from 'fs';
import { resolve } from 'path';
import { describe, expect, it } from 'vitest';

describe('Onboarding review legal links', () => {
  const source = readFileSync(resolve(__dirname, '../Onboarding.tsx'), 'utf8');

  it('points Terms of Service and Privacy Policy at the public legal pages', () => {
    expect(source).toContain('to="/legal/terms"');
    expect(source).toContain('to="/legal/privacy"');
    expect(source).toContain('Terms of Service');
    expect(source).toContain('Privacy Policy');
    expect(source).not.toMatch(/href=["']#["']/);
  });

  it('opens those pages in a new tab so the signup form is kept', () => {
    expect(source).toMatch(/to="\/legal\/terms"[\s\S]*?target="_blank"/);
    expect(source).toMatch(/to="\/legal\/privacy"[\s\S]*?target="_blank"/);
    expect(source).toContain('rel="noopener noreferrer"');
  });
});
