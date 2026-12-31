import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

describe('Hmrc648Track note handling', () => {
  const source = readFileSync(resolve(__dirname, '../Hmrc648Track.tsx'), 'utf8');

  it('sends an empty note so a cleared field is stored as cleared', () => {
    expect(source).toContain("note: nextNote?.trim() || ''");
  });

  it('reloads the note when the letter or its metadata changes', () => {
    expect(source).toContain('[letterId, metaJson]');
    expect(source).toContain("readHmrc648Track(metaJson)?.notes || ''");
  });
});
