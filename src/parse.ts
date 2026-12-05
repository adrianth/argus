import { parseAllDocuments } from 'yaml'
import { z } from 'zod'
import type {
  Architecture,
  Artifact,
  Component,
  Confidence,
  Lifecycle,
  Connection,
  Container,
  Diagnostic,
  EntityKind,
  Flow,
  Interaction,
  Severity,
  Source,
  Style,
} from './model'
import { CONFIDENCES, INTERACTIONS, LIFECYCLES, STYLES, kindOf } from './model'

const ID_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

/** Pre-split `type` values, mapped to the equivalent interaction and style. */
const LEGACY_CONNECTION_TYPES: Record<string, { interaction: Interaction; style?: Style }> = {
  synchronous: { interaction: 'sync', style: 'request-response' },
  asynchronous: { interaction: 'async' },
  event: { interaction: 'async', style: 'event' },
  batch: { interaction: 'async', style: 'batch' },
}
const RETIRED_CONNECTION_TYPES: Record<string, { interaction: Interaction; style?: Style }> = {
  'publish-subscribe': { interaction: 'async', style: 'event' },
  'database-access': { interaction: 'sync', style: 'request-response' },
}

const describeMapping = (m: { interaction: Interaction; style?: Style }) =>
  m.style ? `interaction "${m.interaction}" and style "${m.style}"` : `interaction "${m.interaction}"`

const str = z.string().nullish()
const strArr = z.array(z.string()).nullish()
const meta = z.record(z.string(), z.unknown()).nullish()

const described = {
  id: z.string().min(1),
  name: str,
  description: str,
  sources: strArr,
  artifacts: strArr,
  metadata: meta,
}

const schemas = {
  container: z.object(described),
  component: z.object({ ...described, type: str, container: str, technology: strArr, owner: str, repoUrl: z.union([z.string(), strArr]), aliases: strArr, confidence: str, lifecycle: str }),
  connection: z.object({ ...described, from: str, to: str, interaction: str, style: str, type: str, protocol: str, confidence: str, lifecycle: str }),
  source: z.object({
    id: z.string().min(1),
    type: str,
    title: str,
    uri: str,
    description: str,
    metadata: meta,
  }),
  artifact: z.object({
    id: z.string().min(1),
    type: str,
    format: str,
    title: str,
    uri: str,
    content: str,
    description: str,
    metadata: meta,
  }),
} as const

const flowSchema = z.object({
  id: z.string().min(1),
  name: str,
  description: str,
  confidence: str,
  lifecycle: str,
  sources: strArr,
  artifacts: strArr,
  steps: z.array(z.object({ connection: z.string().min(1), name: str, description: str })).nullish(),
})

const documentSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  description: str,
  version: str,
  lastReviewed: str,
})

const SECTIONS: { key: string; kind: Exclude<EntityKind, never> }[] = [
  { key: 'containers', kind: 'container' },
  { key: 'components', kind: 'component' },
  { key: 'connections', kind: 'connection' },
  { key: 'sources', kind: 'source' },
  { key: 'artifacts', kind: 'artifact' },
]

export interface ParseResult {
  architecture: Architecture | null
  diagnostics: Diagnostic[]
}

const clean = <T extends object>(o: T): T => {
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(o)) if (v !== null && v !== undefined) out[k] = v
  return out as T
}

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

function emptyArchitecture(): Architecture {
  return {
    containers: Object.create(null),
    components: Object.create(null),
    connections: Object.create(null),
    flows: Object.create(null),
    sources: Object.create(null),
    artifacts: Object.create(null),
  }
}

export function parseArchitecture(text: string): ParseResult {
  const diagnostics: Diagnostic[] = []
  const add = (severity: Severity, message: string, extra: Partial<Diagnostic> = {}) =>
    diagnostics.push({ severity, message, ...extra })

  const docs = parseAllDocuments(text)
  const doc = docs[0]
  if (!doc) {
    add('error', 'The file is empty.')
    return { architecture: null, diagnostics }
  }
  const syntaxErrors = docs.flatMap((d) => d.errors)
  if (syntaxErrors.length > 0) {
    for (const e of syntaxErrors) {
      add('error', `YAML syntax error: ${e.message.split('\n')[0]}`, {
        line: e.linePos?.[0].line,
        column: e.linePos?.[0].col,
      })
    }
    return { architecture: null, diagnostics }
  }
  if (docs.length > 1) add('error', 'The file contains more than one YAML document; only the first is used.')

  const data: unknown = doc.toJS()
  if (!isObject(data)) {
    add('error', 'The top level of the file must be a mapping.')
    return { architecture: null, diagnostics }
  }

  if (data.schemaVersion !== '1.0') {
    add(
      'error',
      data.schemaVersion === undefined
        ? 'schemaVersion is missing; expected "1.0".'
        : `Unsupported schemaVersion ${JSON.stringify(data.schemaVersion)}; expected the string "1.0".`,
    )
  }

  const arch = emptyArchitecture()
  const parsedDoc = documentSchema.safeParse(data.document)
  if (parsedDoc.success) arch.document = clean(parsedDoc.data) as Architecture['document']
  else add('error', 'document must have an id and a name.')

  for (const { key, kind } of SECTIONS) {
    const section = data[key]
    if (section === undefined || section === null) continue
    if (!Array.isArray(section)) {
      add('error', `"${key}" must be a list.`)
      continue
    }
    section.forEach((raw, index) => {
      const label = `${key}[${index}]`
      if (!isObject(raw)) {
        add('error', `${label} must be a mapping.`)
        return
      }
      const parsed = schemas[kind].safeParse(raw)
      const rawId = typeof raw.id === 'string' ? raw.id : undefined
      if (!parsed.success) {
        const issue = parsed.error.issues[0]
        add('error', `${label}${rawId ? ` (${rawId})` : ''}: ${issue.path.join('.') || 'record'} ${issue.message}`, {
          entityId: rawId,
        })
        return
      }
      const entity = clean(parsed.data) as { id: string }
      const existing = kindOf(arch, entity.id)
      if (existing === kind) {
        add('error', `Duplicate ${kind} "${entity.id}"; the first definition is used.`, { entityId: entity.id })
        return
      }
      if (existing) {
        add('error', `ID "${entity.id}" is already used by a ${existing}; this ${kind} is ignored.`, {
          entityId: entity.id,
        })
        return
      }
      if (!ID_RE.test(entity.id)) {
        add('warning', `ID "${entity.id}" does not match the recommended pattern (lowercase words joined by "-").`, {
          entityId: entity.id,
        })
      }
      store(arch, kind, entity)
    })
  }

  resolveReferences(arch, add)
  parseFlows(data.flows, arch, add)
  return { architecture: arch, diagnostics }
}

function store(arch: Architecture, kind: EntityKind, e: { id: string }) {
  const withLists = (x: Record<string, unknown>) => ({
    ...x,
    sources: (x.sources as string[] | undefined) ?? [],
    artifacts: (x.artifacts as string[] | undefined) ?? [],
  })
  switch (kind) {
    case 'container':
      arch.containers[e.id] = withLists(e) as unknown as Container
      break
    case 'component':
      arch.components[e.id] = {
        ...withLists(e),
        technology: (e as Component).technology ?? [],
        aliases: (e as Component).aliases ?? [],
        repoUrl: [(e as { repoUrl?: string | string[] | null }).repoUrl ?? []].flat(),
      } as unknown as Component
      break
    case 'connection':
      arch.connections[e.id] = withLists(e) as unknown as Connection
      break
    case 'source':
      arch.sources[e.id] = e as Source
      break
    case 'artifact':
      arch.artifacts[e.id] = e as Artifact
      break
  }
}

type Add = (severity: Severity, message: string, extra?: Partial<Diagnostic>) => void

// Flows live in their own namespace; steps that name an unknown connection are dropped with a warning.
function parseFlows(section: unknown, arch: Architecture, add: Add) {
  if (section === undefined || section === null) return
  if (!Array.isArray(section)) {
    add('error', '"flows" must be a list.')
    return
  }
  section.forEach((raw, index) => {
    const parsed = flowSchema.safeParse(raw)
    if (!parsed.success) {
      add('error', `flows[${index}]: ${parsed.error.issues[0].path.join('.') || 'record'} ${parsed.error.issues[0].message}`)
      return
    }
    const f = parsed.data
    if (f.id in arch.flows) {
      add('error', `Duplicate flow "${f.id}"; the first definition is used.`)
      return
    }
    const steps = (f.steps ?? [])
      .filter((s) => {
        if (s.connection in arch.connections) return true
        add('warning', `Flow "${f.id}": connection "${s.connection}" does not exist.`)
        return false
      })
      .map((s) => clean(s))
    const refs = (field: 'source' | 'artifact', ids: string[] | null | undefined, kind: EntityKind) =>
      (ids ?? []).filter((id) => {
        if (kindOf(arch, id) === kind) return true
        add('warning', `Flow "${f.id}": ${field} "${id}" does not exist.`)
        return false
      })
    const flow = clean({
      ...f,
      sources: refs('source', f.sources, 'source'),
      artifacts: refs('artifact', f.artifacts, 'artifact'),
      steps,
    }) as Flow
    flow.confidence = checkConfidence(flow, add)
    flow.lifecycle = checkLifecycle(flow, add)
    arch.flows[f.id] = flow
  })
}

// Drops an unknown lifecycle value with a warning, so the entity still loads.
function checkLifecycle(e: { id: string; lifecycle?: string }, add: Add): Lifecycle | undefined {
  if (e.lifecycle === undefined) return undefined
  if (LIFECYCLES.includes(e.lifecycle as Lifecycle)) return e.lifecycle as Lifecycle
  add('warning', `"${e.id}" has unknown lifecycle "${e.lifecycle}" (expected one of: ${LIFECYCLES.join(', ')}).`, {
    entityId: e.id,
  })
  return undefined
}

// Drops an unknown confidence value with a warning, so the entity still loads.
function checkConfidence(e: { id: string; confidence?: string }, add: Add): Confidence | undefined {
  if (e.confidence === undefined) return undefined
  if (CONFIDENCES.includes(e.confidence as Confidence)) return e.confidence as Confidence
  add('warning', `"${e.id}" has unknown confidence "${e.confidence}" (expected one of: ${CONFIDENCES.join(', ')}).`, {
    entityId: e.id,
  })
  return undefined
}

function resolveReferences(arch: Architecture, add: Add) {
  // Resolve a reference, dropping it (with a diagnostic) when missing or of the wrong kind.
  const resolve = (
    owner: string,
    field: string,
    target: string | undefined,
    allowed: EntityKind[],
  ): string | undefined => {
    if (!target) return undefined
    const kind = kindOf(arch, target)
    if (!kind) {
      add('warning', `${owner}: ${field} "${target}" does not exist.`, { entityId: owner })
      return undefined
    }
    if (!allowed.includes(kind)) {
      add('error', `${owner}: ${field} "${target}" is a ${kind}, expected ${allowed.join(' or ')}.`, {
        entityId: owner,
      })
      return undefined
    }
    return target
  }
  const resolveList = (owner: string, field: string, ids: string[], kind: EntityKind) =>
    ids.filter((id) => resolve(owner, field, id, [kind]) !== undefined)

  for (const c of Object.values(arch.containers)) {
    c.sources = resolveList(c.id, 'source', c.sources, 'source')
    c.artifacts = resolveList(c.id, 'artifact', c.artifacts, 'artifact')
    if (!c.name) add('info', `Container "${c.id}" has no name.`, { entityId: c.id })
  }
  for (const c of Object.values(arch.components)) {
    c.sources = resolveList(c.id, 'source', c.sources, 'source')
    c.artifacts = resolveList(c.id, 'artifact', c.artifacts, 'artifact')
    c.container = resolve(c.id, 'container', c.container, ['container'])
    c.confidence = checkConfidence(c, add)
    c.lifecycle = checkLifecycle(c, add)
    if (!c.name) add('info', `Component "${c.id}" has no name.`, { entityId: c.id })
  }
  for (const c of Object.values(arch.connections)) {
    c.sources = resolveList(c.id, 'source', c.sources, 'source')
    c.artifacts = resolveList(c.id, 'artifact', c.artifacts, 'artifact')
    c.confidence = checkConfidence(c, add)
    c.lifecycle = checkLifecycle(c, add)
    const hadFrom = c.from
    const hadTo = c.to
    c.from = resolve(c.id, 'from', c.from, ['component', 'container'])
    c.to = resolve(c.id, 'to', c.to, ['component', 'container'])
    if (!hadFrom) add('warning', `Connection "${c.id}" has no "from" endpoint and is not drawn.`, { entityId: c.id })
    if (!hadTo) add('warning', `Connection "${c.id}" has no "to" endpoint and is not drawn.`, { entityId: c.id })
    if (c.from && c.from === c.to) {
      add('warning', `Connection "${c.id}" connects "${c.from}" to itself and is not drawn.`, { entityId: c.id })
    }
    if (c.interaction !== undefined && !INTERACTIONS.includes(c.interaction)) {
      add('warning', `Connection "${c.id}" has unknown interaction "${c.interaction}" (expected one of: ${INTERACTIONS.join(', ')}).`, { entityId: c.id })
      c.interaction = undefined
    }
    if (c.style !== undefined && !STYLES.includes(c.style)) {
      add('warning', `Connection "${c.id}" has unknown style "${c.style}" (expected one of: ${STYLES.join(', ')}).`, { entityId: c.id })
      c.style = undefined
    }
    // `type` was split into interaction and style; its value fills in whichever of the two is not set.
    const legacy = (c as { type?: string }).type
    delete (c as { type?: string }).type
    if (legacy !== undefined) {
      const retired = RETIRED_CONNECTION_TYPES[legacy]
      const mapping = retired ?? LEGACY_CONNECTION_TYPES[legacy]
      if (!mapping) {
        add('warning', `Connection "${c.id}" has unknown type "${legacy}" (use interaction and style instead); it is ignored.`, {
          entityId: c.id,
        })
      } else {
        add(retired ? 'warning' : 'info', `Connection "${c.id}" uses ${retired ? 'retired' : 'deprecated'} type "${legacy}"; use ${describeMapping(mapping)}.`, {
          entityId: c.id,
        })
        c.interaction = c.interaction ?? mapping.interaction
        c.style = c.style ?? mapping.style
      }
    }
  }
  for (const a of Object.values(arch.artifacts)) {
    if (a.uri === undefined && a.content === undefined) {
      add('warning', `Artifact "${a.id}" has neither a uri nor content.`, { entityId: a.id })
    }
  }
}

export function hasEndpoints(c: Connection): c is Connection & { from: string; to: string } {
  return Boolean(c.from && c.to)
}
