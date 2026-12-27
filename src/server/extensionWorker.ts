import { parentPort } from 'node:worker_threads'
import type { ArgusExtension, ArgusExtensionModule, ExtensionTarget } from './extensionTypes.js'

if (!parentPort) throw new Error('Extension worker must run in a worker thread.')

let extension: ArgusExtension | undefined
let manifest: ArgusExtensionModule['manifest'] | undefined

parentPort.on('message', async (message: unknown) => {
  if (!isRecord(message) || typeof message.id !== 'number' || typeof message.type !== 'string') return
  const id = message.id
  try {
    if (message.type === 'init') {
      if (typeof message.moduleUrl !== 'string' || !isRecord(message.config)) {
        throw new Error('Invalid extension initialization payload.')
      }
      const imported = (await import(message.moduleUrl)) as Record<string, unknown>
      const candidate = (isRecord(imported.default) ? imported.default : imported) as unknown as Partial<ArgusExtensionModule>
      if (!candidate.manifest || typeof candidate.createExtension !== 'function') {
        throw new Error('Extension package must export manifest and createExtension.')
      }
      manifest = candidate.manifest
      extension = await candidate.createExtension(message.config)
      parentPort!.postMessage({ id, ok: true, value: manifest })
      return
    }

    if (message.type === 'enrich') {
      if (!extension || !manifest) throw new Error('Extension worker is not initialized.')
      if (!Array.isArray(message.targets) || typeof message.now !== 'string') {
        throw new Error('Invalid extension enrichment payload.')
      }
      const controller = new AbortController()
      const observations = await extension.enrich(message.targets as ExtensionTarget[], {
        signal: controller.signal,
        now: message.now,
      })
      parentPort!.postMessage({ id, ok: true, value: observations })
      return
    }

    if (message.type === 'close') {
      await extension?.close?.()
      parentPort!.postMessage({ id, ok: true })
      return
    }

    throw new Error(`Unknown extension worker message: ${message.type}`)
  } catch (error) {
    parentPort!.postMessage({
      id,
      ok: false,
      error: error instanceof Error ? error.message : String(error),
    })
  }
})

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
