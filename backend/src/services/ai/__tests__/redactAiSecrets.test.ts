import {
  buildFollowUpPrompt,
} from '../lifecycleAiEmailService.js';
import {
  promptContainsSecretToken,
  PROPOSAL_LINK_PLACEHOLDER,
  redactSecretsFromAiText,
} from '../redactAiSecrets.js';

jest.mock('../../../config/database.js', () => ({ prisma: {} }));
jest.mock('../proposalAiService.js', () => ({
  logAiUsage: jest.fn(),
}));

describe('AI prompt secret redaction', () => {
  const shareToken = 'shareTok_9f3c2a1b7e6d4c5a';
  const viewUrl = `https://capstonesoftware.co.uk/engage/proposals/view/${shareToken}`;

  it('builds a follow-up prompt that contains no sharing token or secret URL', () => {
    const prompt = buildFollowUpPrompt({
      tone: 'professional',
      practiceName: 'Demo Accounting Practice',
      senderName: 'Alex Partner',
      senderRole: 'PARTNER',
      clientName: 'Acme Ltd',
      contactName: 'Ada',
      title: 'Annual accounts',
      reference: 'PROP-1001',
      totalPence: 120000,
      status: 'SENT',
      validUntil: new Date('2026-12-31T00:00:00Z'),
      daysUntilExpiry: 10,
      daysSinceSent: 7,
      services: ['Annual accounts'],
      viewHistory: 'View 1: 2026-12-20',
      activitySummary: '2026-12-18 PROPOSAL_SENT: sent',
    });

    expect(prompt).toContain(PROPOSAL_LINK_PLACEHOLDER);
    expect(prompt).not.toContain(shareToken);
    expect(prompt).not.toContain(viewUrl);
    expect(promptContainsSecretToken(prompt)).toBe(false);
  });

  it('redacts proposal, portal and signed URLs from any text sent to a provider', () => {
    const raw = [
      `Open ${viewUrl}`,
      'https://example.test/onboarding/aml/amlTok_123456',
      'https://example.test/portal/portalTok_abcdef',
      'https://files.example.test/doc?X-Amz-Signature=abc123&token=secret',
    ].join('\n');

    const redacted = redactSecretsFromAiText(raw);
    expect(redacted).not.toContain(shareToken);
    expect(redacted).not.toContain('amlTok_123456');
    expect(redacted).not.toContain('portalTok_abcdef');
    expect(promptContainsSecretToken(redacted)).toBe(false);
    expect(redacted).toContain(PROPOSAL_LINK_PLACEHOLDER);
  });
});
