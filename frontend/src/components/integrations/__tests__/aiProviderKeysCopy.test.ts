import { describe, expect, it } from 'vitest';
import { readFileSync } from 'fs';
import path from 'path';

const FORBIDDEN = /\b(fail|failed|failing|failure)\b/i;

describe('practice AI key and connector copy', () => {
  it('keeps UI copy in UK English without forbidden failure wording', () => {
    const files = [
      path.resolve(__dirname, '../AiProviderKeys.tsx'),
      path.resolve(__dirname, '../GrokConnect.tsx'),
    ];
    for (const file of files) {
      const source = readFileSync(file, 'utf8');
      expect(source).not.toMatch(FORBIDDEN);
      expect(source).not.toContain('—');
    }
  });
});
