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
    expect(source).toContain('today&apos;s brief');
    expect(source).not.toContain('{brief.greeting}');
    expect(source).not.toContain(' - here');
    expect(source).toContain('break-all text-xs');
  });

  it('uses the singular for a single open job', () => {
    const source = readFileSync(path.resolve(__dirname, '../PracticeDayRail.tsx'), 'utf8');
    expect(source).toContain("open job${openJobs === 1 ? '' : 's'}");
  });
});
