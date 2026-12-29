function stripWrappingQuotes(value: string) {
  if (
    (value.startsWith('"') && value.endsWith('"')) ||
    (value.startsWith("'") && value.endsWith("'"))
  ) {
    return value.slice(1, -1)
  }
  return value
}

function cleanEnvValue(value: string | undefined) {
  return stripWrappingQuotes(
    (value ?? '')
      .replace(/\\r\\n|\\n|\\r/g, '')
      .replace(/[\r\n]+/g, '')
      .trim(),
  )
}

function cleanUrlEnvValue(value: string | undefined) {
  return cleanEnvValue(value).replace(/\/$/, '')
}

export const DEFAULT_X402_FACILITATOR_URL = 'https://x402.org/facilitator'

export const env = {
  get NODE_ENV() {
    return cleanEnvValue(process.env.NODE_ENV) || 'development'
  },
  get DATABASE_URL() {
    return cleanEnvValue(process.env.DATABASE_URL)
  },
  get NEXT_PUBLIC_APP_URL() {
    return cleanUrlEnvValue(process.env.NEXT_PUBLIC_APP_URL)
  },
  get ECOBE_API_URL() {
    return cleanUrlEnvValue(process.env.ECOBE_API_URL)
  },
  get ECOBE_ENGINE_URL() {
    return cleanUrlEnvValue(process.env.ECOBE_ENGINE_URL)
  },
  get ECOBE_ENGINE_INTERNAL_KEY() {
    return (
      cleanEnvValue(process.env.ECOBE_ENGINE_INTERNAL_KEY) ||
      cleanEnvValue(process.env.ECOBE_INTERNAL_API_KEY)
    )
  },
  get ECOBE_BROKER_ID() {
    return cleanEnvValue(process.env.ECOBE_BROKER_ID) || 'ecobe-mvp'
  },
  CO2ROUTER_LICENSE_FILE: cleanEnvValue(process.env.CO2ROUTER_LICENSE_FILE),
  CO2ROUTER_TRUST_STORE_FILE: cleanEnvValue(process.env.CO2ROUTER_TRUST_STORE_FILE),
  CO2ROUTER_INSTALLATION_ID: cleanEnvValue(process.env.CO2ROUTER_INSTALLATION_ID),
  CO2ROUTER_PRODUCT_MAJOR_VERSION: Number(
    cleanEnvValue(process.env.CO2ROUTER_PRODUCT_MAJOR_VERSION) || 1,
  ),
  CO2ROUTER_MCP_HTTP_TOKEN: cleanEnvValue(process.env.CO2ROUTER_MCP_HTTP_TOKEN),
  CO2ROUTER_MCP_ALLOWED_ORIGINS: cleanEnvValue(process.env.CO2ROUTER_MCP_ALLOWED_ORIGINS)
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean),
  CO2ROUTER_X402_ENABLED:
    process.env.CO2ROUTER_X402_ENABLED !== undefined
      ? process.env.CO2ROUTER_X402_ENABLED === 'true'
      : true,
  CO2ROUTER_PAY_TO:
    cleanEnvValue(process.env.CO2ROUTER_PAY_TO) ||
    cleanEnvValue(process.env.X402_RECEIVER_WALLET),
  CO2ROUTER_X402_PUBLIC_URL:
    cleanUrlEnvValue(process.env.CO2ROUTER_X402_PUBLIC_URL) || 'https://x402.co2router.com',
  CO2ROUTER_MCP_PUBLIC_URL:
    cleanUrlEnvValue(process.env.CO2ROUTER_MCP_PUBLIC_URL) || 'https://mcp.co2router.com',
  CO2ROUTER_X402_NETWORK:
    cleanEnvValue(process.env.CO2ROUTER_X402_NETWORK) ||
    cleanEnvValue(process.env.X402_NETWORK) ||
    'eip155:8453',
  CO2ROUTER_X402_FACILITATOR_URL:
    cleanUrlEnvValue(process.env.CO2ROUTER_X402_FACILITATOR_URL) ||
    DEFAULT_X402_FACILITATOR_URL,
  CO2ROUTER_X402_FACILITATOR_BEARER_TOKEN: cleanEnvValue(
    process.env.CO2ROUTER_X402_FACILITATOR_BEARER_TOKEN,
  ),
  CDP_API_KEY_ID: cleanEnvValue(process.env.CDP_API_KEY_ID),
  CDP_API_KEY_SECRET: cleanEnvValue(process.env.CDP_API_KEY_SECRET),
  CRON_SECRET: cleanEnvValue(process.env.CRON_SECRET),
  SANDBOX_WARM_TOKEN: cleanEnvValue(process.env.SANDBOX_WARM_TOKEN),
  get SEKED_URL() {
    return cleanUrlEnvValue(process.env.SEKED_URL)
  },
  get SEKED_INTERNAL_KEY() {
    return cleanEnvValue(process.env.SEKED_INTERNAL_KEY)
  },
  get CONVERGEOS_URL() {
    return cleanUrlEnvValue(process.env.CONVERGEOS_URL)
  },
  get CONVERGEOS_INTERNAL_KEY() {
    return cleanEnvValue(process.env.CONVERGEOS_INTERNAL_KEY)
  },
  get USE_LOCAL_GOVERNANCE_FALLBACK() {
    return process.env.USE_LOCAL_GOVERNANCE_FALLBACK !== undefined
      ? process.env.USE_LOCAL_GOVERNANCE_FALLBACK === 'true'
      : cleanEnvValue(process.env.NODE_ENV) !== 'production'
  },
  STRIPE_SECRET_KEY: cleanEnvValue(process.env.STRIPE_SECRET_KEY),
  STRIPE_WEBHOOK_SECRET: cleanEnvValue(process.env.STRIPE_WEBHOOK_SECRET),
  STRIPE_TIER_1_PRICE_ID: cleanEnvValue(process.env.STRIPE_TIER_1_PRICE_ID),
  STRIPE_TIER_2_PRICE_ID: cleanEnvValue(process.env.STRIPE_TIER_2_PRICE_ID),
  STRIPE_TIER_3_PRICE_ID: cleanEnvValue(process.env.STRIPE_TIER_3_PRICE_ID),
  STRIPE_CHECKOUT_SUCCESS_URL: cleanUrlEnvValue(process.env.STRIPE_CHECKOUT_SUCCESS_URL),
  STRIPE_CHECKOUT_CANCEL_URL: cleanUrlEnvValue(process.env.STRIPE_CHECKOUT_CANCEL_URL),
  STRIPE_PORTAL_RETURN_URL: cleanUrlEnvValue(process.env.STRIPE_PORTAL_RETURN_URL),
  AUDIT_SIGNING_SECRET: cleanEnvValue(process.env.AUDIT_SIGNING_SECRET) || 'development-audit-secret',
  WEBHOOK_SECRET_ENCRYPTION_KEY: cleanEnvValue(process.env.WEBHOOK_SECRET_ENCRYPTION_KEY),
  ECOBE_ADMIN_TOKEN: cleanEnvValue(process.env.ECOBE_ADMIN_TOKEN) || 'ecobe-admin-local',
  NEXT_PUBLIC_APP_NAME: cleanEnvValue(process.env.NEXT_PUBLIC_APP_NAME) || 'ECOBE Control Plane',
  OLLAMA_BASE_URL: cleanUrlEnvValue(process.env.OLLAMA_BASE_URL),
  OLLAMA_MODEL: cleanEnvValue(process.env.OLLAMA_MODEL) || 'qwen2.5:1.5b',
  OLLAMA_NUM_PREDICT: Number(cleanEnvValue(process.env.OLLAMA_NUM_PREDICT) || 4096),
  OLLAMA_MAX_ATTEMPTS: Number(cleanEnvValue(process.env.OLLAMA_MAX_ATTEMPTS) || 2),
}

function clampTimeoutMs(raw: string | undefined, defaultMs: number, minMs: number, maxMs: number) {
  const cleaned = cleanEnvValue(raw)
  const parsed = cleaned ? Number(cleaned) : NaN
  if (!Number.isFinite(parsed) || parsed <= 0) return defaultMs
  return Math.min(Math.max(Math.trunc(parsed), minMs), maxMs)
}

export function getEngineTimeoutMs(overrideMs?: number) {
  if (typeof overrideMs === 'number' && Number.isFinite(overrideMs) && overrideMs > 0) {
    return Math.min(Math.max(Math.trunc(overrideMs), 1_000), 60_000)
  }
  return clampTimeoutMs(process.env.ECOBE_ENGINE_TIMEOUT_MS, 8_000, 1_000, 60_000)
}

export function getHealthTimeoutMs(overrideMs?: number) {
  if (typeof overrideMs === 'number' && Number.isFinite(overrideMs) && overrideMs > 0) {
    return Math.min(Math.max(Math.trunc(overrideMs), 1_000), 15_000)
  }
  return clampTimeoutMs(process.env.ECOBE_HEALTH_TIMEOUT_MS, 3_000, 1_000, 15_000)
}

export function getEngineBaseUrl() {
  return env.ECOBE_ENGINE_URL || env.ECOBE_API_URL
}

export function governanceFallbackAllowed() {
  return env.USE_LOCAL_GOVERNANCE_FALLBACK
}

export function engineConfigured() {
  return Boolean(getEngineBaseUrl() && env.ECOBE_ENGINE_INTERNAL_KEY)
}
