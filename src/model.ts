export type EntityKind = 'container' | 'component' | 'connection' | 'source' | 'artifact'

export interface Described {
  id: string
  name?: string
  description?: string
  sources: string[]
  artifacts: string[]
  metadata?: Record<string, unknown>
}

export interface Container extends Described {}

export interface Component extends Described {
  type?: string
  container?: string
  technology: string[]
  owner?: string
  repoUrl: string[]
  aliases: string[]
  confidence?: Confidence
  lifecycle?: Lifecycle
}

/** Whether the caller waits for a response (`sync`) or not (`async`). */
export type Interaction = 'sync' | 'async'

/** How the connection is scheduled or carried. */
export type Style = 'request-response' | 'event' | 'command' | 'batch' | 'stream'

/** How well the entity is supported by the sources: checked, written down, deduced, or not known. */
export type Confidence = 'verified' | 'documented' | 'inferred' | 'unknown'

/** Where the entity is in its life: planned, in service, being phased out, or gone. */
export type Lifecycle = 'proposed' | 'current' | 'deprecated' | 'historical'

export const LIFECYCLES: readonly Lifecycle[] = ['proposed', 'current', 'deprecated', 'historical']
export const INTERACTIONS: readonly Interaction[] = ['sync', 'async']
export const STYLES: readonly Style[] = ['request-response', 'event', 'command', 'batch', 'stream']
export const CONFIDENCES: readonly Confidence[] = ['verified', 'documented', 'inferred', 'unknown']

export interface Connection extends Described {
  from?: string
  to?: string
  interaction?: Interaction
  style?: Style
  protocol?: string
  confidence?: Confidence
  lifecycle?: Lifecycle
}

export interface FlowStep {
  connection: string
  name?: string
  description?: string
}

export interface Flow {
  id: string
  name?: string
  description?: string
  confidence?: Confidence
  lifecycle?: Lifecycle
  sources: string[]
  artifacts: string[]
  steps: FlowStep[]
}

export interface Source {
  id: string
  type?: string
  title?: string
  uri?: string
  description?: string
  metadata?: Record<string, unknown>
}

export interface Artifact {
  id: string
  type?: string
  format?: string
  title?: string
  uri?: string
  content?: string
  description?: string
  metadata?: Record<string, unknown>
}

export interface DocumentMeta {
  id: string
  name: string
  description?: string
  version?: string
  lastReviewed?: string
}

export interface Architecture {
  document?: DocumentMeta
  containers: Record<string, Container>
  components: Record<string, Component>
  connections: Record<string, Connection>
  flows: Record<string, Flow>
  sources: Record<string, Source>
  artifacts: Record<string, Artifact>
}

export type Severity = 'error' | 'warning' | 'info'

export interface Diagnostic {
  severity: Severity
  message: string
  entityId?: string
  line?: number
  column?: number
}

export function kindOf(arch: Architecture, id: string): EntityKind | undefined {
  if (id in arch.containers) return 'container'
  if (id in arch.components) return 'component'
  if (id in arch.connections) return 'connection'
  if (id in arch.sources) return 'source'
  if (id in arch.artifacts) return 'artifact'
  return undefined
}

export function displayName(e: { id: string; name?: string; title?: string }): string {
  return e.name || e.title || e.id
}
