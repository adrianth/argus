import type {
  ArgusExtension,
  ArgusExtensionModule,
  ExtensionContext,
  ExtensionManifest,
  ExtensionTarget,
  ExtensionTargetObservation,
  ExtensionTone,
} from '@argus-diagrams/extension-sdk'

interface NewRelicProfile {
  accountId: number
  apiKey: string
  region: 'us' | 'eu'
  windowMinutes: number
}

interface NewRelicConfig {
  defaultProfile: string
  profiles: Record<string, NewRelicProfile>
}

interface NewRelicBinding {
  entityGuid: string
  profile: string
  panels: Array<'health' | 'throughput' | 'errors'>
}

interface NerdGraphResponse {
  data?: {
    actor?: {
      entities?: Array<{
        guid?: string
        name?: string
        reporting?: boolean
        alertSeverity?: string
      } | null>
      account?: Record<string, { results?: unknown[] } | unknown>
    }
  }
  errors?: Array<{ message?: string }>
}

export const manifest: ExtensionManifest = {
  id: 'argus.newrelic',
  name: 'New Relic',
  version: '0.1.0',
  sdkVersion: '0.1',
  capabilities: ['component'],
  configSchema: {
    type: 'object',
    required: ['profiles'],
    properties: {
      defaultProfile: { type: 'string' },
      profiles: {
        type: 'object',
        additionalProperties: {
          type: 'object',
          required: ['accountId', 'apiKey'],
          properties: {
            accountId: { type: 'integer', minimum: 1 },
            apiKey: { type: 'string', minLength: 1 },
            region: { enum: ['us', 'eu'], default: 'us' },
            windowMinutes: { type: 'integer', minimum: 1, maximum: 1440, default: 15 },
          },
        },
      },
    },
  },
  bindingSchema: {
    type: 'object',
    required: ['entityGuid'],
    properties: {
      entityGuid: { type: 'string', minLength: 1 },
      profile: { type: 'string' },
      panels: {
        type: 'array',
        items: { enum: ['health', 'throughput', 'errors'] },
        uniqueItems: true,
      },
    },
  },
}

export const createExtension: ArgusExtensionModule['createExtension'] = (rawConfig) =>
  createNewRelicExtension(parseConfig(rawConfig))

export function createNewRelicExtension(config: NewRelicConfig, fetchFn: typeof fetch = fetch): ArgusExtension {
  return {
    async enrich(targets, context) {
      const observations = new Map<string, ExtensionTargetObservation>()
      const grouped = new Map<string, Array<{ target: ExtensionTarget; binding: NewRelicBinding }>>()

      for (const target of targets) {
        try {
          const binding = parseBinding(target.binding, config)
          const group = grouped.get(binding.profile) ?? []
          group.push({ target, binding })
          grouped.set(binding.profile, group)
        } catch (error) {
          observations.set(
            target.id,
            unavailable(target, context.now, 'invalid-binding', error instanceof Error ? error.message : String(error)),
          )
        }
      }

      await Promise.all(
        Array.from(grouped.entries()).map(async ([profileName, entries]) => {
          const profile = config.profiles[profileName]
          try {
            const response = await queryProfile(profile, entries, context, fetchFn)
            for (const observation of normalizeProfileResponse(profileName, entries, response, context.now)) {
              observations.set(observation.target.id, observation)
            }
          } catch (error) {
            const message = error instanceof Error ? error.message : String(error)
            for (const { target } of entries) {
              observations.set(target.id, unavailable(target, context.now, 'newrelic-query-failed', message, profileName))
            }
          }
        }),
      )

      return targets.map(
        (target) =>
          observations.get(target.id) ??
          unavailable(target, context.now, 'missing-observation', 'New Relic returned no observation.'),
      )
    },
  }
}

function parseConfig(raw: Record<string, unknown>): NewRelicConfig {
  if (!isRecord(raw.profiles)) throw new Error('New Relic configuration requires a profiles mapping.')
  const profiles: Record<string, NewRelicProfile> = {}
  for (const [name, value] of Object.entries(raw.profiles)) {
    if (!isRecord(value)) throw new Error(`New Relic profile "${name}" must be a mapping.`)
    const accountId = Number(value.accountId)
    const apiKey = typeof value.apiKey === 'string' ? value.apiKey : ''
    const region = value.region === undefined ? 'us' : value.region
    const windowMinutes = value.windowMinutes === undefined ? 15 : Number(value.windowMinutes)
    if (!Number.isInteger(accountId) || accountId <= 0) throw new Error(`Profile "${name}" has an invalid accountId.`)
    if (!apiKey) throw new Error(`Profile "${name}" requires apiKey.`)
    if (region !== 'us' && region !== 'eu') throw new Error(`Profile "${name}" region must be "us" or "eu".`)
    if (!Number.isInteger(windowMinutes) || windowMinutes < 1 || windowMinutes > 1440) {
      throw new Error(`Profile "${name}" windowMinutes must be between 1 and 1440.`)
    }
    profiles[name] = { accountId, apiKey, region, windowMinutes }
  }
  const names = Object.keys(profiles)
  if (names.length === 0) throw new Error('At least one New Relic profile is required.')
  const defaultProfile = typeof raw.defaultProfile === 'string' ? raw.defaultProfile : names[0]
  if (!profiles[defaultProfile]) throw new Error(`Default New Relic profile "${defaultProfile}" does not exist.`)
  return { defaultProfile, profiles }
}

function parseBinding(raw: Record<string, unknown>, config: NewRelicConfig): NewRelicBinding {
  const entityGuid = typeof raw.entityGuid === 'string' ? raw.entityGuid : ''
  if (!/^[A-Za-z0-9+/=_-]+$/.test(entityGuid)) throw new Error('entityGuid is missing or malformed.')
  const profile = typeof raw.profile === 'string' ? raw.profile : config.defaultProfile
  if (!config.profiles[profile]) throw new Error(`New Relic profile "${profile}" is not configured.`)
  const requested = raw.panels === undefined ? ['health', 'throughput', 'errors'] : raw.panels
  if (!Array.isArray(requested)) throw new Error('panels must be a list.')
  const panels = requested.filter(
    (panel): panel is NewRelicBinding['panels'][number] =>
      panel === 'health' || panel === 'throughput' || panel === 'errors',
  )
  if (panels.length !== requested.length) throw new Error('panels contains an unsupported panel ID.')
  return { entityGuid, profile, panels }
}

async function queryProfile(
  profile: NewRelicProfile,
  entries: Array<{ target: ExtensionTarget; binding: NewRelicBinding }>,
  context: ExtensionContext,
  fetchFn: typeof fetch,
): Promise<NerdGraphResponse> {
  const aliases = entries.map(
    ({ binding }, index) =>
      `metric${index}: nrql(query: "${escapeGraphQl(metricQuery(binding.entityGuid, profile.windowMinutes))}") { results }`,
  )
  const query = `query ArgusNewRelic($guids: [EntityGuid!]!) {
    actor {
      entities(guids: $guids) {
        guid
        name
        reporting
        ... on AlertableEntityOutline { alertSeverity }
      }
      account(id: ${profile.accountId}) {
        ${aliases.join('\n')}
      }
    }
  }`
  const endpoint = profile.region === 'eu' ? 'https://api.eu.newrelic.com/graphql' : 'https://api.newrelic.com/graphql'
  const response = await fetchFn(endpoint, {
    method: 'POST',
    signal: context.signal,
    headers: { 'Content-Type': 'application/json', 'API-Key': profile.apiKey },
    body: JSON.stringify({ query, variables: { guids: entries.map(({ binding }) => binding.entityGuid) } }),
  })
  if (!response.ok) throw new Error(`New Relic NerdGraph request failed (${response.status}).`)
  const payload = (await response.json()) as NerdGraphResponse
  if (payload.errors?.length) {
    throw new Error(payload.errors.map((error) => error.message || 'Unknown NerdGraph error').join('; '))
  }
  return payload
}

function metricQuery(entityGuid: string, windowMinutes: number): string {
  return `SELECT rate(count(apm.service.transaction.duration), 1 minute) AS throughput, count(apm.service.error.count) / count(apm.service.transaction.duration) * 100 AS errorRate FROM Metric WHERE entity.guid = '${entityGuid}' SINCE ${windowMinutes} MINUTES AGO TIMESERIES AUTO`
}

function normalizeProfileResponse(
  profileName: string,
  entries: Array<{ target: ExtensionTarget; binding: NewRelicBinding }>,
  response: NerdGraphResponse,
  retrievedAt: string,
): ExtensionTargetObservation[] {
  const actor = response.data?.actor
  const entities = new Map(
    (actor?.entities ?? []).flatMap((entity) =>
      entity?.guid ? [[entity.guid, entity] as const] : [],
    ),
  )
  const account = actor?.account
  return entries.map(({ target, binding }, index) => {
    const entity = entities.get(binding.entityGuid)
    const rows = metricRows(account?.[`metric${index}`])
    const last = rows.at(-1)
    const panels = new Set(binding.panels)
    const severity = entity?.alertSeverity ?? (entity?.reporting === false ? 'NOT_REPORTING' : 'UNKNOWN')
    return {
      target: { kind: 'component', id: target.id },
      status: entity ? 'fresh' : 'unavailable',
      badges: panels.has('health')
        ? [
            {
              id: 'health',
              label: severityLabel(severity),
              tone: severityTone(severity),
              tooltip: `New Relic alert severity: ${severityLabel(severity)}`,
            },
          ]
        : [],
      stats: [
        ...(panels.has('health') ? [{ id: 'health', label: 'Status', value: severityLabel(severity) }] : []),
        ...(panels.has('throughput') && numberValue(last?.throughput) !== undefined
          ? [{ id: 'throughput', label: 'Throughput', value: round(numberValue(last?.throughput)!), unit: 'rpm' }]
          : []),
        ...(panels.has('errors') && numberValue(last?.errorRate) !== undefined
          ? [{ id: 'error-rate', label: 'Error rate', value: round(numberValue(last?.errorRate)!), unit: '%' }]
          : []),
      ],
      timeSeries: [
        ...(panels.has('throughput')
          ? [series('throughput', 'Throughput', 'rpm', rows, 'throughput')]
          : []),
        ...(panels.has('errors') ? [series('error-rate', 'Error rate', '%', rows, 'errorRate')] : []),
      ],
      provenance: {
        extensionId: manifest.id,
        extensionVersion: manifest.version,
        profile: profileName,
        retrievedAt,
      },
      errors: entity ? [] : [{ code: 'entity-not-found', message: 'New Relic did not return this APM entity.' }],
    }
  })
}

function metricRows(value: unknown): Array<Record<string, unknown>> {
  if (!isRecord(value) || !Array.isArray(value.results)) return []
  return value.results.filter(isRecord)
}

function series(
  id: string,
  label: string,
  unit: string,
  rows: Array<Record<string, unknown>>,
  field: string,
) {
  return {
    id,
    label,
    unit,
    points: rows.flatMap((row) => {
      const value = numberValue(row[field])
      const seconds = numberValue(row.beginTimeSeconds)
      return value === undefined || seconds === undefined
        ? []
        : [{ timestamp: new Date(seconds * 1000).toISOString(), value }]
    }),
  }
}

function unavailable(
  target: ExtensionTarget,
  retrievedAt: string,
  code: string,
  message: string,
  profile?: string,
): ExtensionTargetObservation {
  return {
    target: { kind: target.kind, id: target.id },
    status: 'unavailable',
    badges: [],
    stats: [],
    timeSeries: [],
    provenance: {
      extensionId: manifest.id,
      extensionVersion: manifest.version,
      profile,
      retrievedAt,
    },
    errors: [{ code, message, retryable: code === 'newrelic-query-failed' }],
  }
}

function severityLabel(severity: string): string {
  return (
    {
      CRITICAL: 'Critical',
      WARNING: 'Warning',
      NOT_ALERTING: 'Healthy',
      NOT_CONFIGURED: 'Not configured',
      NOT_REPORTING: 'Not reporting',
      UNKNOWN: 'Unknown',
    }[severity] ?? severity.toLowerCase().replaceAll('_', ' ')
  )
}

function severityTone(severity: string): ExtensionTone {
  if (severity === 'CRITICAL') return 'critical'
  if (severity === 'WARNING' || severity === 'NOT_REPORTING') return 'warning'
  if (severity === 'NOT_ALERTING') return 'success'
  return 'neutral'
}

function escapeGraphQl(value: string): string {
  return value.replaceAll('\\', '\\\\').replaceAll('"', '\\"')
}

function numberValue(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

function round(value: number): number {
  return Math.round(value * 100) / 100
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
