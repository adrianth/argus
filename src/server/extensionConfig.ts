import fs from 'node:fs/promises'
import path from 'node:path'
import { parse } from 'yaml'

export interface ExtensionLimits {
  timeoutMs: number
  cacheTtlMs: number
  maxResponseBytes: number
  maxTimeSeriesPoints: number
  maxBadgesPerTarget: number
}

export interface ExtensionRegistration {
  key: string
  package: string
  enabled: boolean
  exportSnapshots: boolean
  config: Record<string, unknown>
}

export interface ExtensionServerConfig {
  configPath: string
  registrations: ExtensionRegistration[]
  limits: ExtensionLimits
}

const DEFAULT_LIMITS: ExtensionLimits = {
  timeoutMs: 10_000,
  cacheTtlMs: 60_000,
  maxResponseBytes: 1_000_000,
  maxTimeSeriesPoints: 500,
  maxBadgesPerTarget: 3,
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

function positiveInteger(value: unknown, fallback: number, name: string): number {
  if (value === undefined) return fallback
  if (!Number.isInteger(value) || Number(value) <= 0) {
    throw new Error(`extensions.limits.${name} must be a positive integer.`)
  }
  return Number(value)
}

function resolveEnvironment(value: unknown, env: NodeJS.ProcessEnv): unknown {
  if (typeof value === 'string') {
    const match = /^\$\{([A-Z_][A-Z0-9_]*)\}$/.exec(value)
    if (!match) return value
    const resolved = env[match[1]]
    if (resolved === undefined) throw new Error(`Environment variable ${match[1]} is required by the extension configuration.`)
    return resolved
  }
  if (Array.isArray(value)) return value.map((item) => resolveEnvironment(item, env))
  if (!isRecord(value)) return value
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, resolveEnvironment(item, env)]))
}

export async function loadExtensionServerConfig(
  configPath: string,
  env: NodeJS.ProcessEnv = process.env,
): Promise<ExtensionServerConfig> {
  const absolutePath = path.resolve(configPath)
  const source = await fs.readFile(absolutePath, 'utf8')
  const parsed = parse(source) as unknown
  if (!isRecord(parsed)) throw new Error('Argus configuration must be a YAML mapping.')

  const rawExtensions = parsed.extensions
  const extensionSection = rawExtensions === undefined ? {} : rawExtensions
  if (!isRecord(extensionSection)) throw new Error('extensions must be a mapping.')

  const rawRegistrations = extensionSection.packages ?? []
  if (!Array.isArray(rawRegistrations)) throw new Error('extensions.packages must be a list.')

  const seenKeys = new Set<string>()
  const registrations = rawRegistrations.map((raw, index): ExtensionRegistration => {
    if (!isRecord(raw)) throw new Error(`extensions.packages[${index}] must be a mapping.`)
    const packageName = typeof raw.package === 'string' ? raw.package.trim() : ''
    const key = typeof raw.key === 'string' ? raw.key.trim() : ''
    if (!packageName) throw new Error(`extensions.packages[${index}].package must be a non-empty string.`)
    if (!key || !/^[a-z][a-z0-9-]*$/.test(key)) {
      throw new Error(`extensions.packages[${index}].key must use lowercase letters, digits, and hyphens.`)
    }
    if (seenKeys.has(key)) throw new Error(`Duplicate extension key "${key}".`)
    seenKeys.add(key)
    if (raw.config !== undefined && !isRecord(raw.config)) {
      throw new Error(`extensions.packages[${index}].config must be a mapping.`)
    }
    return {
      key,
      package: packageName,
      enabled: raw.enabled !== false,
      exportSnapshots: raw.exportSnapshots === true,
      config: resolveEnvironment(raw.config ?? {}, env) as Record<string, unknown>,
    }
  })

  const rawLimits = extensionSection.limits
  if (rawLimits !== undefined && !isRecord(rawLimits)) throw new Error('extensions.limits must be a mapping.')
  const limitsRecord = rawLimits ?? {}
  return {
    configPath: absolutePath,
    registrations,
    limits: {
      timeoutMs: positiveInteger(limitsRecord.timeoutMs, DEFAULT_LIMITS.timeoutMs, 'timeoutMs'),
      cacheTtlMs: positiveInteger(limitsRecord.cacheTtlMs, DEFAULT_LIMITS.cacheTtlMs, 'cacheTtlMs'),
      maxResponseBytes: positiveInteger(
        limitsRecord.maxResponseBytes,
        DEFAULT_LIMITS.maxResponseBytes,
        'maxResponseBytes',
      ),
      maxTimeSeriesPoints: positiveInteger(
        limitsRecord.maxTimeSeriesPoints,
        DEFAULT_LIMITS.maxTimeSeriesPoints,
        'maxTimeSeriesPoints',
      ),
      maxBadgesPerTarget: positiveInteger(
        limitsRecord.maxBadgesPerTarget,
        DEFAULT_LIMITS.maxBadgesPerTarget,
        'maxBadgesPerTarget',
      ),
    },
  }
}
