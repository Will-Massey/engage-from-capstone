import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const source = readFileSync(resolve(__dirname, '../PartnerProgramme.tsx'), 'utf8');

describe('Partner programme copy', () => {
  it('names the published Solo and Practice plans', () => {
    expect(source).toContain('Solo (£29 a month + VAT)');
    expect(source).toContain('Practice (£59 a month + VAT)');
    expect(source).toContain('7 days');
  });

  it('does not keep the old plan names, founding price, or a commission rate', () => {
    expect(source).not.toContain('Professional or Enterprise');
    expect(source).not.toContain('£79');
    expect(source).not.toContain('20%');
    expect(source).not.toMatch(/fail/i);
  });
});
