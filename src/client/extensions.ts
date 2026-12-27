export const EXTENSION_SNAPSHOT_VERSION = '0.1' as const

export type ExtensionTargetKind = 'component' | 'connection'
export type ExtensionTone = 'neutral' | 'info' | 'success' | 'warning' | 'critical'
export type ExtensionObservationStatus = 'fresh' | 'stale' | 'unavailable'

export interface ExtensionTargetRef {
  kind: ExtensionTargetKind
  id: string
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

export interface ExtensionTimeSeriesPoint {
  timestamp: string
  value: number
}

export interface ExtensionTimeSeries {
  id: string
  label: string
  unit?: string
  points: ExtensionTimeSeriesPoint[]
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

/** One atomic set of extension-provided observations for an architecture target. */
export interface ExtensionTargetObservation {
  target: ExtensionTargetRef
  status: ExtensionObservationStatus
  badges: ExtensionBadge[]
  stats: ExtensionStat[]
  timeSeries: ExtensionTimeSeries[]
  provenance: ExtensionProvenance
  errors: ExtensionObservationError[]
}

/** Transient observations kept separate from architecture data and safe to embed in an export. */
export interface ExtensionSnapshot {
  version: typeof EXTENSION_SNAPSHOT_VERSION
  generatedAt: string
  observations: ExtensionTargetObservation[]
}

export const extensionTargetKey = (target: ExtensionTargetRef): string => `${target.kind}:${target.id}`

export function observationsForTarget(
  snapshot: ExtensionSnapshot | undefined,
  target: ExtensionTargetRef,
): ExtensionTargetObservation[] {
  const key = extensionTargetKey(target)
  return snapshot?.observations.filter((observation) => extensionTargetKey(observation.target) === key) ?? []
}
