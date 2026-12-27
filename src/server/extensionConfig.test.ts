import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { loadExtensionServerConfig } from './extensionConfig.js'

const tempDirs: string[] = []

afterEach(async () => {
  while (tempDirs.length > 0) await fs.rm(tempDirs.pop()!, { recursive: true, force: true })
})

async function writeConfig(source: string): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'argus-extension-config-'))
  tempDirs.push(dir)
  const configPath = path.join(dir, 'argus.config.yaml')
  await fs.writeFile(configPath, source, 'utf8')
  return configPath
}

describe('loadExtensionServerConfig', () => {
  it('loads explicit registrations, environment references, export policy, and limits', async () => {
    const configPath = await writeConfig(`
extensions:
  packages:
    - key: newrelic
      package: "@argus/newrelic"
      exportSnapshots: true
      config:
        apiKey: \${NEW_RELIC_API_KEY}
        windowMinutes: 15
  limits:
    timeoutMs: 5000
`)

    const config = await loadExtensionServerConfig(configPath, { NEW_RELIC_API_KEY: 'secret' })
    expect(config.registrations).toEqual([
      {
        key: 'newrelic',
        package: '@argus/newrelic',
        enabled: true,
        exportSnapshots: true,
        config: { apiKey: 'secret', windowMinutes: 15 },
      },
    ])
    expect(config.limits.timeoutMs).toBe(5000)
    expect(config.limits.maxTimeSeriesPoints).toBeGreaterThan(0)
  })

  it('rejects missing environment values and duplicate keys', async () => {
    const missingEnv = await writeConfig(`
extensions:
  packages:
    - key: newrelic
      package: "@argus/newrelic"
      config: {apiKey: "\${NEW_RELIC_API_KEY}"}
`)
    await expect(loadExtensionServerConfig(missingEnv, {})).rejects.toThrow('NEW_RELIC_API_KEY')

    const duplicate = await writeConfig(`
extensions:
  packages:
    - {key: newrelic, package: first}
    - {key: newrelic, package: second}
`)
    await expect(loadExtensionServerConfig(duplicate)).rejects.toThrow('Duplicate extension key')
  })
})
