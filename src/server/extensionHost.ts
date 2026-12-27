import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
import { Worker } from 'node:worker_threads'
import { parse } from 'yaml'
import type { DiagramWatcher } from './watcher.js'
import type { ExtensionRegistration, ExtensionServerConfig } from './extensionConfig.js'
import {
  EXTENSION_SDK_VERSION,
  EXTENSION_SNAPSHOT_VERSION,
  type ExtensionManifest,
  type ExtensionSnapshot,
  type ExtensionSnapshotProvider,
  type ExtensionTarget,
  type ExtensionTargetObservation,
} from './extensionTypes.js'

interface WorkerResponse {
  id: number
  ok: boolean
  value?: unknown
  error?: string
}

class ExtensionWorkerClient {
  private worker: Worker | undefined
  private initialized = false
  private nextId = 1
  private readonly pending = new Map<
    number,
    { resolve(value: unknown): void; reject(error: Error): void; timer: ReturnType<typeof setTimeout> }
  >()

  constructor(
    private readonly moduleUrl: string,
    private readonly config: Record<string, unknown>,
    private readonly timeoutMs: number,
  ) {}

  async initialize(): Promise<ExtensionManifest> {
    await this.ensureWorker()
    const manifest = (await this.request('init', {
      moduleUrl: this.moduleUrl,
      config: this.config,
    })) as ExtensionManifest
    this.initialized = true
    return manifest
  }

  async enrich(targets: ExtensionTarget[], now: string): Promise<unknown> {
    if (!this.initialized) await this.initialize()
    return this.request('enrich', { targets, now })
  }

  async close(): Promise<void> {
    if (!this.worker) return
    try {
      await this.request('close', {})
    } catch {
      // The worker is terminated below even when extension cleanup fails.
    }
    await this.terminate(new Error('Extension host closed.'))
  }

  private async ensureWorker(): Promise<void> {
    if (this.worker) return
    const runningTypeScript = import.meta.url.endsWith('.ts')
    const worker = new Worker(new URL(runningTypeScript ? './extensionWorker.ts' : './extensionWorker.js', import.meta.url), {
      execArgv: runningTypeScript ? ['--import', 'tsx'] : [],
      resourceLimits: { maxOldGenerationSizeMb: 128, stackSizeMb: 4 },
    })
    worker.on('message', (message: WorkerResponse) => this.handleMessage(message))
    worker.on('error', (error) =>
      void this.terminate(error instanceof Error ? error : new Error(String(error))),
    )
    worker.on('exit', (code) => {
      if (this.worker === worker && code !== 0) {
        void this.terminate(new Error(`Extension worker exited with code ${code}.`))
      }
    })
    this.worker = worker
  }

  private request(type: string, payload: Record<string, unknown>): Promise<unknown> {
    if (!this.worker) return Promise.reject(new Error('Extension worker is not available.'))
    const id = this.nextId++
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(new Error(`Extension request timed out after ${this.timeoutMs}ms.`))
        void this.terminate(new Error('Extension worker timed out.'))
      }, this.timeoutMs)
      this.pending.set(id, { resolve, reject, timer })
      this.worker!.postMessage({ id, type, ...payload })
    })
  }

  private handleMessage(message: WorkerResponse): void {
    const pending = this.pending.get(message.id)
    if (!pending) return
    this.pending.delete(message.id)
    clearTimeout(pending.timer)
    if (message.ok) pending.resolve(message.value)
    else pending.reject(new Error(message.error || 'Extension worker request failed.'))
  }

  private async terminate(error: Error): Promise<void> {
    const worker = this.worker
    this.worker = undefined
    this.initialized = false
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timer)
      pending.reject(error)
    }
    this.pending.clear()
    if (worker) await worker.terminate()
  }
}

interface LoadedExtension {
  registration: ExtensionRegistration
  manifest: ExtensionManifest
  worker: ExtensionWorkerClient
}

interface CachedSnapshot {
  expiresAt: number
  mtimeMs: number
  snapshot: ExtensionSnapshot
}

export class ExtensionHost implements ExtensionSnapshotProvider {
  readonly enabled: boolean
  readonly exportableExtensionIds: readonly string[]
  private readonly cache = new Map<string, CachedSnapshot>()
  private readonly lastSuccessful = new Map<string, ExtensionTargetObservation[]>()

  private constructor(
    private readonly watcher: DiagramWatcher,
    private readonly config: ExtensionServerConfig,
    private readonly extensions: LoadedExtension[],
  ) {
    this.enabled = extensions.length > 0
    this.exportableExtensionIds = extensions
      .filter((extension) => extension.registration.exportSnapshots)
      .map((extension) => extension.manifest.id)
  }

  static async create(watcher: DiagramWatcher, config: ExtensionServerConfig): Promise<ExtensionHost> {
    const requireFromConfig = createRequire(config.configPath)
    const loaded: LoadedExtension[] = []
    for (const registration of config.registrations) {
      if (!registration.enabled) continue
      try {
        const resolved = requireFromConfig.resolve(registration.package)
        const worker = new ExtensionWorkerClient(
          pathToFileURL(resolved).href,
          registration.config,
          config.limits.timeoutMs,
        )
        const manifest = await worker.initialize()
        if (
          manifest.sdkVersion !== EXTENSION_SDK_VERSION ||
          !manifest.id ||
          !manifest.version ||
          !manifest.capabilities?.includes('component')
        ) {
          await worker.close()
          throw new Error(`incompatible manifest for SDK ${EXTENSION_SDK_VERSION}`)
        }
        loaded.push({ registration, manifest, worker })
      } catch (error) {
        console.warn(
          `Argus extension "${registration.key}" disabled: ${error instanceof Error ? error.message : String(error)}`,
        )
      }
    }
    return new ExtensionHost(watcher, config, loaded)
  }

  async getSnapshot(filePath: string, options: { refresh?: boolean } = {}): Promise<ExtensionSnapshot> {
    const file = await this.watcher.readFile(filePath)
    if (!file) throw new Error(`Diagram file not found: ${filePath}`)
    const cached = this.cache.get(file.path)
    if (!options.refresh && cached && cached.mtimeMs === file.mtimeMs && cached.expiresAt > Date.now()) {
      return cached.snapshot
    }

    const generatedAt = new Date().toISOString()
    const observations: ExtensionTargetObservation[] = []
    for (const loaded of this.extensions) {
      const targets = extractTargets(file.yaml, loaded.registration.key)
      if (targets.length === 0) continue
      const lastKey = `${file.path}\0${loaded.registration.key}`
      try {
        const raw = await loaded.worker.enrich(targets, generatedAt)
        const normalized = normalizeObservations(raw, targets, loaded, this.config)
        observations.push(...normalized)
        this.lastSuccessful.set(lastKey, normalized.filter((observation) => observation.status === 'fresh'))
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        const previous = this.lastSuccessful.get(lastKey)
        if (previous?.length) {
          observations.push(
            ...previous.map((observation) => ({
              ...observation,
              status: 'stale' as const,
              errors: [...observation.errors, { code: 'refresh-failed', message, retryable: true }],
            })),
          )
        } else {
          observations.push(
            ...targets.map((target) =>
              unavailableObservation(target, loaded, generatedAt, 'extension-failed', message),
            ),
          )
        }
      }
    }

    const snapshot: ExtensionSnapshot = {
      version: EXTENSION_SNAPSHOT_VERSION,
      generatedAt,
      observations,
    }
    this.cache.set(file.path, {
      mtimeMs: file.mtimeMs,
      expiresAt: Date.now() + this.config.limits.cacheTtlMs,
      snapshot,
    })
    return snapshot
  }

  async close(): Promise<void> {
    await Promise.all(this.extensions.map((extension) => extension.worker.close()))
  }
}

function extractTargets(yaml: string, extensionKey: string): ExtensionTarget[] {
  const root = parse(yaml) as unknown
  if (!isRecord(root) || root.schemaVersion !== '2.0' || !Array.isArray(root.components)) return []
  const targets: ExtensionTarget[] = []
  for (const component of root.components) {
    if (!isRecord(component) || typeof component.id !== 'string' || !isRecord(component.extensions)) continue
    const binding = component.extensions[extensionKey]
    if (!isRecord(binding)) continue
    targets.push({
      kind: 'component',
      id: component.id,
      name: typeof component.name === 'string' ? component.name : component.id,
      type: typeof component.type === 'string' ? component.type : undefined,
      binding,
    })
  }
  return targets
}

function normalizeObservations(
  raw: unknown,
  targets: ExtensionTarget[],
  loaded: LoadedExtension,
  config: ExtensionServerConfig,
): ExtensionTargetObservation[] {
  const serialized = JSON.stringify(raw)
  if (Buffer.byteLength(serialized, 'utf8') > config.limits.maxResponseBytes) {
    throw new Error(`Extension response exceeded ${config.limits.maxResponseBytes} bytes.`)
  }
  if (!Array.isArray(raw)) throw new Error('Extension response must be a list of observations.')
  const targetIds = new Set(targets.map((target) => target.id))
  const byTarget = new Map<string, ExtensionTargetObservation>()
  for (const item of raw) {
    if (!isObservation(item) || item.target.kind !== 'component' || !targetIds.has(item.target.id)) continue
    byTarget.set(item.target.id, {
      ...item,
      badges: item.badges.slice(0, config.limits.maxBadgesPerTarget),
      timeSeries: item.timeSeries.map((series) => ({
        ...series,
        points: series.points.slice(-config.limits.maxTimeSeriesPoints),
      })),
      provenance: {
        ...item.provenance,
        extensionId: loaded.manifest.id,
        extensionVersion: loaded.manifest.version,
      },
    })
  }
  return targets.map(
    (target) =>
      byTarget.get(target.id) ??
      unavailableObservation(
        target,
        loaded,
        new Date().toISOString(),
        'missing-observation',
        'The extension returned no observation for this component.',
      ),
  )
}

function unavailableObservation(
  target: ExtensionTarget,
  loaded: LoadedExtension,
  retrievedAt: string,
  code: string,
  message: string,
): ExtensionTargetObservation {
  return {
    target: { kind: target.kind, id: target.id },
    status: 'unavailable',
    badges: [],
    stats: [],
    timeSeries: [],
    provenance: {
      extensionId: loaded.manifest.id,
      extensionVersion: loaded.manifest.version,
      retrievedAt,
    },
    errors: [{ code, message, retryable: true }],
  }
}

function isObservation(value: unknown): value is ExtensionTargetObservation {
  if (!isRecord(value) || !isRecord(value.target) || !isRecord(value.provenance)) return false
  return (
    (value.status === 'fresh' || value.status === 'stale' || value.status === 'unavailable') &&
    (value.target.kind === 'component' || value.target.kind === 'connection') &&
    typeof value.target.id === 'string' &&
    Array.isArray(value.badges) &&
    Array.isArray(value.stats) &&
    Array.isArray(value.timeSeries) &&
    Array.isArray(value.errors) &&
    typeof value.provenance.retrievedAt === 'string'
  )
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
