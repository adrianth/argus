import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import { ExtensionHost } from './extensionHost.js'
import type { ExtensionServerConfig } from './extensionConfig.js'
import { DiagramWatcher } from './watcher.js'

const tempDirs: string[] = []
const watchers: DiagramWatcher[] = []
const hosts: ExtensionHost[] = []

afterEach(async () => {
  while (hosts.length > 0) await hosts.pop()!.close()
  while (watchers.length > 0) await watchers.pop()!.close()
  while (tempDirs.length > 0) await fs.rm(tempDirs.pop()!, { recursive: true, force: true })
})

describe('ExtensionHost', () => {
  it('loads an explicit package in a worker and enriches bindings from a server-owned file', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'argus-extension-host-'))
    tempDirs.push(dir)
    await fs.writeFile(
      path.join(dir, 'demo.yaml'),
      `schemaVersion: "2.0"
document: {id: demo, name: Demo}
components:
  - id: checkout
    name: Checkout
    extensions:
      example: {enabled: true}
`,
      'utf8',
    )
    const watcher = new DiagramWatcher({ targetPath: dir, debounceMs: 10 })
    watchers.push(watcher)
    await watcher.start()

    const fixturePath = fileURLToPath(new URL('./test-fixtures/extension.mjs', import.meta.url))
    const config: ExtensionServerConfig = {
      configPath: path.resolve('argus.config.yaml'),
      registrations: [
        {
          key: 'example',
          package: fixturePath,
          enabled: true,
          exportSnapshots: true,
          config: {},
        },
      ],
      limits: {
        timeoutMs: 5_000,
        cacheTtlMs: 60_000,
        maxResponseBytes: 100_000,
        maxTimeSeriesPoints: 100,
        maxBadgesPerTarget: 1,
      },
    }
    const host = await ExtensionHost.create(watcher, config)
    hosts.push(host)

    expect(host.enabled).toBe(true)
    expect(host.exportableExtensionIds).toEqual(['example.observability'])
    const snapshot = await host.getSnapshot('demo.yaml')
    expect(snapshot.observations).toMatchObject([
      {
        target: { kind: 'component', id: 'checkout' },
        status: 'fresh',
        badges: [{ id: 'health', label: 'Healthy', tone: 'success' }],
      },
    ])
  })
})
