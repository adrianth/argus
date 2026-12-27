export const manifest = {
  id: 'example.observability',
  name: 'Example observability',
  version: '0.1.0',
  sdkVersion: '0.1',
  capabilities: ['component'],
}

export function createExtension() {
  return {
    async enrich(targets, context) {
      return targets.map((target) => ({
        target: { kind: target.kind, id: target.id },
        status: 'fresh',
        badges: [{ id: 'health', label: 'Healthy', tone: 'success' }],
        stats: [{ id: 'requests', label: 'Requests', value: 42, unit: 'rpm' }],
        timeSeries: [],
        provenance: {
          extensionId: manifest.id,
          extensionVersion: manifest.version,
          retrievedAt: context.now,
        },
        errors: [],
      }))
    },
  }
}
