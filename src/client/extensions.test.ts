import { describe, expect, it } from 'vitest'
import { EXTENSION_SNAPSHOT_VERSION, observationsForTarget, type ExtensionSnapshot } from './extensions'

describe('extension observations', () => {
  it('selects observations by target kind and ID', () => {
    const snapshot: ExtensionSnapshot = {
      version: EXTENSION_SNAPSHOT_VERSION,
      generatedAt: '2026-12-26T23:00:00.000Z',
      observations: [
        {
          target: { kind: 'component', id: 'api' },
          status: 'fresh',
          badges: [{ id: 'health', label: 'Healthy', tone: 'success' }],
          stats: [],
          timeSeries: [],
          provenance: {
            extensionId: 'argus.newrelic',
            extensionVersion: '0.1.0',
            retrievedAt: '2026-12-26T23:00:00.000Z',
          },
          errors: [],
        },
        {
          target: { kind: 'connection', id: 'api' },
          status: 'unavailable',
          badges: [],
          stats: [],
          timeSeries: [],
          provenance: {
            extensionId: 'argus.newrelic',
            extensionVersion: '0.1.0',
            retrievedAt: '2026-12-26T23:00:00.000Z',
          },
          errors: [{ code: 'not-supported', message: 'Connection observations are not available yet.' }],
        },
      ],
    }

    expect(observationsForTarget(snapshot, { kind: 'component', id: 'api' })).toHaveLength(1)
    expect(observationsForTarget(snapshot, { kind: 'connection', id: 'api' })[0]?.status).toBe('unavailable')
    expect(observationsForTarget(snapshot, { kind: 'component', id: 'missing' })).toEqual([])
  })
})
