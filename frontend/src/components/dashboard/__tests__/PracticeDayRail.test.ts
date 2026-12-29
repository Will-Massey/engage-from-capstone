import { readFileSync } from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';

describe('dashboard phone copy', () => {
  it('lets shortcut labels wrap instead of truncating', () => {
    const source = readFileSync(path.resolve(__dirname, '../PracticeDayRail.tsx'), 'utf8');
    expect(source).toContain('New proposal');
    expect(source).not.toMatch(/truncate text-sm font-semibold/);
    expect(source).toContain('break-words text-sm font-semibold');
  });

  it('does not repeat the dashboard greeting in the morning brief', () => {
    const source = readFileSync(path.resolve(__dirname, '../ClaraMorningBrief.tsx'), 'utf8');
    expect(source).toContain('Here&apos;s your focus');
    expect(source).not.toContain('{brief.greeting}');
    expect(source).not.toContain(' - here');
  });
});
