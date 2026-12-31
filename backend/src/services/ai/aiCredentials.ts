import { prisma } from '../../config/database.js';
import { ApiError } from '../../middleware/errorHandler.js';
import { AI_COPILOT } from '../../config/aiCopilot.js';
import {
  listFirmProviders,
  loadFirmProviderSecret,
  parseTenantAiSettings,
} from '../tenantAiKeys.js';
import { getAiTenantId } from './aiTenantContext.js';

export type AiProvider = 'xai' | 'openai';

const PLACEHOLDER_PREFIXES = ['sk-your', 'xai-your', 'your_api', 'changeme'];

export type ResolvedAiCredentials = {
  provider: AiProvider;
  apiKey: string;
  baseUrl: string;
  label: string;
  model: string;
  source: 'firm' | 'platform';
};

function isRealKey(key?: string | null): boolean {
  const k = key?.trim();
  if (!k || k.length < 10) return false;
  const lower = k.toLowerCase();
  return !PLACEHOLDER_PREFIXES.some((p) => lower.startsWith(p));
}

export function platformAiProvider(): AiProvider | null {
  const forced = process.env.AI_PROVIDER?.trim().toLowerCase();
  if (forced === 'xai' && isRealKey(process.env.XAI_API_KEY)) return 'xai';
  if (forced === 'openai' && isRealKey(process.env.OPENAI_API_KEY)) return 'openai';
  if (isRealKey(process.env.XAI_API_KEY)) return 'xai';
  if (isRealKey(process.env.OPENAI_API_KEY)) return 'openai';
  return null;
}

function platformCredentials(): ResolvedAiCredentials | null {
  const provider = platformAiProvider();
  if (!provider) return null;
  if (provider === 'xai') {
    return {
      provider,
      apiKey: process.env.XAI_API_KEY!.trim(),
      baseUrl: (process.env.XAI_BASE_URL?.trim() || 'https://api.x.ai/v1').replace(/\/$/, ''),
      label: 'xAI',
      model: process.env.XAI_MODEL?.trim() || 'grok-3-mini',
      source: 'platform',
    };
  }
  return {
    provider,
    apiKey: process.env.OPENAI_API_KEY!.trim(),
    baseUrl: (process.env.OPENAI_BASE_URL?.trim() || 'https://api.openai.com/v1').replace(
      /\/$/,
      ''
    ),
    label: 'OpenAI',
    model: process.env.OPENAI_MODEL?.trim() || 'gpt-4o-mini',
    source: 'platform',
  };
}

function firmCredentials(provider: AiProvider, apiKey: string): ResolvedAiCredentials {
  if (provider === 'xai') {
    return {
      provider,
      apiKey,
      baseUrl: (process.env.XAI_BASE_URL?.trim() || 'https://api.x.ai/v1').replace(/\/$/, ''),
      label: 'xAI',
      model: process.env.XAI_MODEL?.trim() || 'grok-3-mini',
      source: 'firm',
    };
  }
  return {
    provider,
    apiKey,
    baseUrl: (process.env.OPENAI_BASE_URL?.trim() || 'https://api.openai.com/v1').replace(
      /\/$/,
      ''
    ),
    label: 'OpenAI',
    model: process.env.OPENAI_MODEL?.trim() || 'gpt-4o-mini',
    source: 'firm',
  };
}

function chooseFirmProvider(available: AiProvider[]): AiProvider | null {
  const forced = process.env.AI_PROVIDER?.trim().toLowerCase();
  if ((forced === 'xai' || forced === 'openai') && available.includes(forced)) return forced;
  if (available.includes('xai')) return 'xai';
  if (available.includes('openai')) return 'openai';
  return null;
}

export async function resolveAiCredentials(
  explicitTenantId?: string
): Promise<ResolvedAiCredentials> {
  const tenantId = explicitTenantId || getAiTenantId();
  if (tenantId) {
    const providers = await listFirmProviders(tenantId);
    const firmProvider = chooseFirmProvider(providers);
    if (firmProvider) {
      const secret = await loadFirmProviderSecret(tenantId, firmProvider);
      if (secret) return firmCredentials(firmProvider, secret);
    }

    const tenant = await prisma.tenant.findFirst({
      where: { id: tenantId },
      select: { settings: true },
    });
    const { usePlatformKey } = parseTenantAiSettings(tenant?.settings);
    if (!usePlatformKey) {
      throw new ApiError(
        'AI_NOT_CONFIGURED',
        `${AI_COPILOT.name} is not available for this practice. Add a provider key or switch the platform key back on.`,
        503
      );
    }
  }

  const platform = platformCredentials();
  if (!platform) {
    throw new ApiError(
      'AI_NOT_CONFIGURED',
      `${AI_COPILOT.name} is not available on this server. Contact your administrator.`,
      503
    );
  }
  return platform;
}

export async function tenantHasAiCredentials(tenantId?: string): Promise<boolean> {
  const id = tenantId || getAiTenantId();
  if (id) {
    try {
      const providers = await listFirmProviders(id);
      if (providers.length > 0) return true;
    } catch {
      /* fall through to the platform key */
    }
  }
  try {
    await resolveAiCredentials(id);
    return true;
  } catch {
    return false;
  }
}

export function redactProviderError(text: string, apiKey: string): string {
  if (!text) return text;
  return apiKey ? text.split(apiKey).join('[redacted]') : text;
}
