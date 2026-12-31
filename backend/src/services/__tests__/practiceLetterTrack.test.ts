import {
  applyHmrc648Stage,
  applyLetterSignature,
  applySignLink,
  createLetterSignToken,
  getHmrc648Track,
  getLetterSign,
  hashLetterToken,
  letterIdFromSignToken,
  letterMetaIsReadable,
  parseLetterMeta,
  seedHmrc648Track,
} from '../practiceLetterTrack.js';

describe('letter sign tokens', () => {
  it('encodes the letter id and verifies the hash', () => {
    const letterId = '11111111-1111-4111-8111-111111111111';
    const { token, tokenHash } = createLetterSignToken(letterId);
    expect(letterIdFromSignToken(token)).toBe(letterId);
    expect(hashLetterToken(token)).toBe(tokenHash);
    expect(letterIdFromSignToken('not-a-token')).toBeNull();
  });
});

describe('letter meta + signature', () => {
  it('rotates a sign link and records a signature', () => {
    const meta = applySignLink(parseLetterMeta('{"reason":"move"}'), 'abc123');
    expect(getLetterSign(meta)?.tokenHash).toBe('abc123');
    const signed = applyLetterSignature(meta, {
      signedBy: 'Jane Client',
      signerEmail: 'jane@example.com',
      signatureData: 'data:image/png;base64,xx',
      consentText: 'I agree',
    });
    expect(getLetterSign(signed)?.signedBy).toBe('Jane Client');
    expect(signed.reason).toBe('move');
  });
});

describe('64-8 track', () => {
  it('seeds draft and records history when advancing', () => {
    expect(seedHmrc648Track().stage).toBe('PACK_DRAFT');
    const next = applyHmrc648Stage({}, 'LIVE', 'Seen in Agent Services');
    const track = getHmrc648Track(next);
    expect(track?.stage).toBe('LIVE');
    expect(track?.history.some((h) => h.stage === 'LIVE' && h.note)).toBe(true);
  });

  it('clears a stored tracking note when an empty note is saved', () => {
    const withNote = applyHmrc648Stage({}, 'SENT_TO_CLIENT', 'Chased the client');
    expect(getHmrc648Track(withNote)?.notes).toBe('Chased the client');
    const cleared = applyHmrc648Stage(withNote, 'SENT_TO_CLIENT', '');
    expect(getHmrc648Track(cleared)?.notes).toBeUndefined();
  });

  it('keeps the stored note when the note field is omitted', () => {
    const withNote = applyHmrc648Stage({}, 'SENT_TO_CLIENT', 'Chased the client');
    const next = applyHmrc648Stage(withNote, 'CLIENT_AUTHORISED');
    expect(getHmrc648Track(next)?.notes).toBe('Chased the client');
  });

  it('keeps signature metadata when the 64-8 track is updated', () => {
    const signed = applyLetterSignature(applySignLink({ hmrc64_8: seedHmrc648Track() }, 'abc123'), {
      signedBy: 'Jane Client',
      signerEmail: 'jane@example.com',
      signatureData: 'data:image/png;base64,xx',
      consentText: 'I agree',
    });
    const next = applyHmrc648Stage(signed, 'LIVE', 'Seen in Agent Services');
    expect(getLetterSign(next)?.signedBy).toBe('Jane Client');
    expect(getLetterSign(next)?.tokenHash).toBe('abc123');
    expect(getHmrc648Track(next)?.stage).toBe('LIVE');
  });

  it('treats unreadable letter metadata as unsafe to overwrite', () => {
    expect(letterMetaIsReadable('{"sign":{"tokenHash":"abc"}}')).toBe(true);
    expect(letterMetaIsReadable('not-json')).toBe(false);
  });
});
