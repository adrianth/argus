import { describe, expect, it, vi } from 'vitest'
import { createNewRelicExtension } from './index'

describe('New Relic extension', () => {
  it('batches APM entity health and metric observations through NerdGraph', async () => {
    const fetchFn = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      expect(init?.headers).toMatchObject({ 'API-Key': 'secret' })
      const body = JSON.parse(String(init?.body)) as { query: string; variables: { guids: string[] } }
      expect(body.variables.guids).toEqual(['ENTITY_GUID'])
      expect(body.query).toContain('SINCE 15 MINUTES AGO')
      return new Response(
        JSON.stringify({
          data: {
            actor: {
              entities: [
                { guid: 'ENTITY_GUID', name: 'Checkout', reporting: true, alertSeverity: 'NOT_ALERTING' },
              ],
              account: {
                metric0: {
                  results: [
                    { beginTimeSeconds: 1_798_329_000, throughput: 42.5, errorRate: 1.25 },
                    { beginTimeSeconds: 1_798_329_060, throughput: 45, errorRate: 0.5 },
                  ],
                },
              },
            },
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      )
    })
    const extension = createNewRelicExtension(
      {
        defaultProfile: 'production',
        profiles: {
          production: { accountId: 123, apiKey: 'secret', region: 'us', windowMinutes: 15 },
        },
      },
      fetchFn as typeof fetch,
    )

    const observations = await extension.enrich(
      [
        {
          kind: 'component',
          id: 'checkout',
          name: 'Checkout',
          type: 'service',
          binding: { entityGuid: 'ENTITY_GUID', panels: ['health', 'throughput', 'errors'] },
        },
      ],
      { signal: new AbortController().signal, now: '2026-12-26T23:00:00.000Z' },
    )

    expect(fetchFn).toHaveBeenCalledTimes(1)
    expect(observations[0]).toMatchObject({
      status: 'fresh',
      badges: [{ id: 'health', label: 'Healthy', tone: 'success' }],
      stats: [
        { id: 'health', value: 'Healthy' },
        { id: 'throughput', value: 45, unit: 'rpm' },
        { id: 'error-rate', value: 0.5, unit: '%' },
      ],
    })
    expect(observations[0].timeSeries).toHaveLength(2)
    expect(observations[0].timeSeries[0].points).toHaveLength(2)
  })

  it('returns a target-level unavailable observation for an invalid binding', async () => {
    const extension = createNewRelicExtension({
      defaultProfile: 'production',
      profiles: {
        production: { accountId: 123, apiKey: 'secret', region: 'us', windowMinutes: 15 },
      },
    })
    const [observation] = await extension.enrich(
      [{ kind: 'component', id: 'checkout', name: 'Checkout', binding: { entityGuid: "bad'guid" } }],
      { signal: new AbortController().signal, now: '2026-12-26T23:00:00.000Z' },
    )
    expect(observation.status).toBe('unavailable')
    expect(observation.errors[0].code).toBe('invalid-binding')
  })
})
