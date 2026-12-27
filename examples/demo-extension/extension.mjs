import { EXTENSION_SDK_VERSION } from '@argus-diagrams/extension-sdk'

/** @type {import('@argus-diagrams/extension-sdk').ExtensionManifest} */
export const manifest = {
  id: 'demo.observability',
  name: 'Demo Observability',
  version: '0.1.0',
  sdkVersion: EXTENSION_SDK_VERSION,
  capabilities: ['component'],
}

/** @type {Record<string, { label: string, tone: import('@argus-diagrams/extension-sdk').ExtensionTone }>} */
const STATUS_BADGE = {
  healthy: { label: 'Healthy', tone: 'success' },
  degraded: { label: 'Degraded', tone: 'warning' },
  incident: { label: 'Alerting', tone: 'critical' },
}

function buildSeries(nowIso, baseValue, jitter, pointsCount = 12) {
  const endMs = Date.parse(nowIso) || Date.now()
  const stepMs = 60_000
  return Array.from({ length: pointsCount }, (_, index) => {
    const timestamp = new Date(endMs - (pointsCount - 1 - index) * stepMs).toISOString()
    const wave = Math.sin(index * 0.8) * jitter
    const value = Math.max(0, Number((baseValue + wave).toFixed(2)))
    return { timestamp, value }
  })
}

/** @type {import('@argus-diagrams/extension-sdk').ArgusExtensionModule['createExtension']} */
export function createExtension(config = {}) {
  const profile = typeof config.environment === 'string' && config.environment.trim()
    ? config.environment.trim()
    : 'demo'

  return {
    async enrich(targets, context) {
      return targets.map((target) => {
        const binding = target.binding ?? {}
        const statusKey = typeof binding.status === 'string' && binding.status in STATUS_BADGE
          ? binding.status
          : 'healthy'
        const badge = STATUS_BADGE[statusKey]
        const rpm = typeof binding.rpm === 'number' ? binding.rpm : 120
        const errorRate = typeof binding.errorRate === 'number' ? binding.errorRate : 0.2
        const latencyMs = typeof binding.latencyMs === 'number' ? binding.latencyMs : 45

        /** @type {import('@argus-diagrams/extension-sdk').ExtensionTargetObservation} */
        return {
          target: { kind: target.kind, id: target.id },
          status: 'fresh',
          badges: [
            {
              id: 'health',
              label: badge.label,
              tone: badge.tone,
              tooltip: `Simulated ${profile} health state for ${target.name}`,
            }
          ],
          stats: [
            {
              id: 'throughput',
              label: 'Throughput',
              value: rpm,
              unit: 'rpm',
              trend: statusKey === 'healthy' ? 'flat' : 'up',
            },
            {
              id: 'error-rate',
              label: 'Error rate',
              value: errorRate,
              unit: '%',
              trend: errorRate >= 2 ? 'up' : 'flat',
            },
            {
              id: 'latency',
              label: 'P95 latency',
              value: latencyMs,
              unit: 'ms',
              trend: latencyMs >= 200 ? 'up' : 'down',
            },
          ],
          timeSeries: [
            {
              id: 'throughput',
              label: 'Throughput',
              unit: 'rpm',
              points: buildSeries(context.now, rpm, Math.max(5, rpm * 0.08)),
            },
            {
              id: 'error-rate',
              label: 'Error rate',
              unit: '%',
              points: buildSeries(context.now, errorRate, Math.max(0.1, errorRate * 0.25)),
            },
          ],
          provenance: {
            extensionId: manifest.id,
            extensionVersion: manifest.version,
            profile,
            retrievedAt: context.now,
          },
          errors: [],
        }
      })
    },
  }
}
