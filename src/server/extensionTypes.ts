export const EXTENSION_SDK_VERSION = '0.1' as const
export const EXTENSION_SNAPSHOT_VERSION = '0.1' as const

export type ExtensionTargetKind = 'component' | 'connection'
export type ExtensionTone = 'neutral' | 'info' | 'success' | 'warning' | 'critical'
export type ExtensionObservationStatus = 'fresh' | 'stale' | 'unavailable'

export interface ExtensionTarget {
  kind: ExtensionTargetKind
  id: string
  name: string
  type?: string
  binding: Record<string, unknown>
}

export interface ExtensionBadge {
  id: string
  label: string
  tone: ExtensionTone
  tooltip?: string
  href?: string
}

export interface ExtensionStat {
  id: string
  label: string
  value: string | number
  unit?: string
  trend?: 'up' | 'down' | 'flat'
}

export interface ExtensionTimeSeries {
  id: string
  label: string
  unit?: string
  points: Array<{ timestamp: string; value: number }>
}

export interface ExtensionObservationError {
  code: string
  message: string
  retryable?: boolean
}

export interface ExtensionProvenance {
  extensionId: string
  extensionVersion: string
  profile?: string
  retrievedAt: string
  expiresAt?: string
}

export interface ExtensionTargetObservation {
  target: { kind: ExtensionTargetKind; id: string }
  status: ExtensionObservationStatus
  badges: ExtensionBadge[]
  stats: ExtensionStat[]
  timeSeries: ExtensionTimeSeries[]
  provenance: ExtensionProvenance
  errors: ExtensionObservationError[]
}

export interface ExtensionSnapshot {
  version: typeof EXTENSION_SNAPSHOT_VERSION
  generatedAt: string
  observations: ExtensionTargetObservation[]
}

export interface ExtensionManifest {
  id: string
  name: string
  version: string
  sdkVersion: typeof EXTENSION_SDK_VERSION
  capabilities: ExtensionTargetKind[]
  configSchema?: Record<string, unknown>
  bindingSchema?: Record<string, unknown>
}

export interface ExtensionContext {
  signal: AbortSignal
  now: string
}

export interface ArgusExtension {
  enrich(targets: ExtensionTarget[], context: ExtensionContext): Promise<ExtensionTargetObservation[]>
  close?(): Promise<void> | void
}

export interface ArgusExtensionModule {
  manifest: ExtensionManifest
  createExtension(config: Record<string, unknown>): Promise<ArgusExtension> | ArgusExtension
}

export interface ExtensionSnapshotProvider {
  enabled: boolean
  exportableExtensionIds: readonly string[]
  getSnapshot(filePath: string, options?: { refresh?: boolean }): Promise<ExtensionSnapshot>
  close(): Promise<void>
}
