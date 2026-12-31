import {
  letterSignConsentText,
  parseLetterMeta,
  readHmrc648Track,
  readLetterSign,
} from '../letterTrack';

describe('letterTrack helpers', () => {
  it('reads a stored signature and 64-8 stage', () => {
    const json = JSON.stringify({
      sign: { signedBy: 'Jane', signedAt: '2026-08-30T10:00:00.000Z' },
      hmrc64_8: {
        stage: 'LIVE',
        updatedAt: '2026-08-30T11:00:00.000Z',
        notes: 'Seen in Agent Services',
        history: [
          { stage: 'PACK_DRAFT', at: '2026-08-29T11:00:00.000Z' },
          { stage: 'LIVE', at: '2026-08-30T11:00:00.000Z', note: 'Seen in Agent Services' },
        ],
      },
    });
    expect(readLetterSign(json)?.signedBy).toBe('Jane');
    expect(readHmrc648Track(json)?.stage).toBe('LIVE');
    expect(readHmrc648Track(json)?.history).toHaveLength(2);
    expect(readHmrc648Track(json)?.notes).toBe('Seen in Agent Services');
    expect(parseLetterMeta('not-json')).toEqual({});
  });

  it('names the client in the consent sentence', () => {
    expect(letterSignConsentText('Fortis Ltd')).toContain('Fortis Ltd');
  });

  it('reads a cleared tracking note as empty', () => {
    const json = JSON.stringify({
      sign: { signedBy: 'Jane Client', signedAt: '2026-08-30T10:00:00.000Z' },
      hmrc64_8: {
        stage: 'SENT_TO_CLIENT',
        updatedAt: '2026-08-30T11:00:00.000Z',
        history: [{ stage: 'SENT_TO_CLIENT', at: '2026-08-30T11:00:00.000Z' }],
      },
    });
    expect(readHmrc648Track(json)?.notes).toBeUndefined();
    expect(readLetterSign(json)?.signedBy).toBe('Jane Client');
  });
});
