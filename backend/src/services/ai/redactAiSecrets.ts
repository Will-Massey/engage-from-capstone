/**
 * Keep sharing tokens and signed or secret URLs out of prompts sent to AI
 * providers. Callers put the real link back only when the final email is built.
 */

export const PROPOSAL_LINK_PLACEHOLDER = '[proposal link]';
export const AML_PORTAL_PLACEHOLDER = '[AML portal link]';
export const CLIENT_PORTAL_PLACEHOLDER = '[client portal link]';

const SECRET_PATH_REPLACEMENTS: Array<{ pattern: RegExp; placeholder: string }> = [
  {
    pattern: /https?:\/\/[^\s"'<>]+\/proposals\/view\/[A-Za-z0-9._~-]+/gi,
    placeholder: PROPOSAL_LINK_PLACEHOLDER,
  },
  {
    pattern: /\/proposals\/view\/[A-Za-z0-9._~-]+/gi,
    placeholder: PROPOSAL_LINK_PLACEHOLDER,
  },
  {
    pattern: /https?:\/\/[^\s"'<>]+\/onboarding\/aml\/[A-Za-z0-9._~-]+/gi,
    placeholder: AML_PORTAL_PLACEHOLDER,
  },
  {
    pattern: /\/onboarding\/aml\/[A-Za-z0-9._~-]+/gi,
    placeholder: AML_PORTAL_PLACEHOLDER,
  },
  {
    pattern: /https?:\/\/[^\s"'<>]+\/portal\/[A-Za-z0-9._~-]+/gi,
    placeholder: CLIENT_PORTAL_PLACEHOLDER,
  },
  {
    pattern: /\/portal\/[A-Za-z0-9._~-]+/gi,
    placeholder: CLIENT_PORTAL_PLACEHOLDER,
  },
];

const SIGNED_QUERY =
  /([?&](?:token|shareToken|share_token|signature|sig|X-Amz-Signature|X-Amz-Credential|X-Amz-Security-Token)=)[^&\s"'<>]+/gi;

const JWT_PATTERN = /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g;

export const SECRET_TOKEN_PATTERNS: RegExp[] = [
  /\/proposals\/view\/[A-Za-z0-9._~-]+/i,
  /\/onboarding\/aml\/[A-Za-z0-9._~-]+/i,
  /\/portal\/[A-Za-z0-9._~-]+/i,
  /[?&](?:token|shareToken|share_token|signature|sig|X-Amz-Signature)=[^&\s"'<>]+/i,
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/,
];

export function redactSecretsFromAiText(text: string): string {
  let out = text ?? '';
  for (const { pattern, placeholder } of SECRET_PATH_REPLACEMENTS) {
    out = out.replace(pattern, placeholder);
  }
  out = out.replace(SIGNED_QUERY, '[redacted signed parameter]');
  out = out.replace(JWT_PATTERN, '[redacted token]');
  return out;
}

export function redactSecretsFromAiMessages<T extends { content: string }>(messages: T[]): T[] {
  return messages.map((message) => ({
    ...message,
    content: redactSecretsFromAiText(message.content),
  }));
}

export function promptContainsSecretToken(text: string): boolean {
  return SECRET_TOKEN_PATTERNS.some((pattern) => pattern.test(text));
}

export function restorePlaceholder(
  text: string,
  placeholder: string,
  realValue?: string | null
): string {
  if (!realValue) return text;
  return text.split(placeholder).join(realValue);
}
