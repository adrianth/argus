import { isMap, isNode, isScalar, LineCounter, parseAllDocuments } from 'yaml'
import { z } from 'zod'
import type {
  Architecture,
  Artifact,
  Component,
  Confidence,
  Connection,
  Diagnostic,
  DocumentDefaults,
  EntityKind,
  ExtensionBindings,
  Flow,
  Group,
  Interaction,
  Lifecycle,
  Perspective,
  Severity,
  Source,
  Style,
  ToolbarDefaults,
  ToolbarItemKey,
} from './model'
import {
  CONFIDENCES,
  clampPerspectiveForFlow,
  INTERACTIONS,
  LAYOUT_KINDS,
  LIFECYCLES,
  STYLES,
  TOOLBAR_ITEM_KEYS,
  kindOf,
  normalizeLayoutKind,
} from './model'

const ID_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
const ID_PREFIXES: Record<EntityKind | 'perspective' | 'flow', string> = {
  perspective: 'persp-',
  group: 'grp-',
  component: 'cmp-',
  connection: 'conn-',
  flow: 'flow-',
  source: 'src-',
  artifact: 'art-',
}
const SUPPORTED_VERSIONS = new Set(['1.0', '2.0'])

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
const bool = z.boolean().nullish()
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
  group: z.object(described),
  component: z.object({
    ...described,
    type: str,
    extensions: z.unknown().nullish(),
    container: str,
    perspectives: strArr,
    technology: strArr,
    owner: str,
    repoUrl: z.union([z.string(), strArr]),
    aliases: strArr,
    confidence: str,
    lifecycle: str,
  }),
  connection: z.object({
    ...described,
    from: str,
    to: str,
    extensions: z.unknown().nullish(),
    fromGroup: str,
    toGroup: str,
    interaction: str,
    style: str,
    type: str,
    protocol: str,
    confidence: str,
    lifecycle: str,
  }),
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

type GroupRaw = {
  id: string
  name?: string | null
  description?: string | null
  type?: string | null
  technology?: string[] | null
  owner?: string | null
  confidence?: string | null
  lifecycle?: string | null
  sources?: string[] | null
  artifacts?: string[] | null
  metadata?: Record<string, unknown> | null
  members?: string[] | null
  groups?: unknown[] | null
}

const groupSchema: z.ZodType<GroupRaw> = z.lazy(() =>
  z.object({
    ...described,
    type: str,
    technology: strArr,
    owner: str,
    confidence: str,
    lifecycle: str,
    members: strArr,
    groups: z.array(z.unknown()).nullish(),
  }),
)

const perspectiveSchema = z.object({
  ...described,
  default: bool,
  allowMultiple: bool,
  includeUngrouped: bool,
  groups: z.array(z.unknown()).nullish(),
})

const flowSchema = z.object({
  id: z.string().min(1),
  name: str,
  description: str,
  confidence: str,
  lifecycle: str,
  perspectives: strArr,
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

const SECTIONS: { key: string; kind: Exclude<EntityKind, 'group'> }[] = [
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
    perspectives: Object.create(null),
    groups: Object.create(null),
    components: Object.create(null),
    connections: Object.create(null),
    flows: Object.create(null),
    sources: Object.create(null),
    artifacts: Object.create(null),
  }
}

export function parseArchitecture(text: string): ParseResult {
  const diagnostics: Diagnostic[] = []
  const lineCounter = new LineCounter()
  const docs = parseAllDocuments(text, { lineCounter })
  const doc = docs[0]
  const posAt = (path: readonly (string | number)[], preferKey = false): Pick<Diagnostic, 'line' | 'column'> => {
    if (!doc) return {}
    if (preferKey && path.length > 0 && typeof path[path.length - 1] === 'string') {
      const parent = path.length === 1 ? doc.contents : doc.getIn(path.slice(0, -1), true)
      if (isMap(parent)) {
        const keyName = path[path.length - 1]
        const pair = parent.items.find((p) => isScalar(p.key) && p.key.value === keyName)
        if (isNode(pair?.key) && pair.key.range) {
          const pos = lineCounter.linePos(pair.key.range[0])
          return { line: pos.line, column: pos.col }
        }
      }
    }
    for (let i = path.length; i >= 0; i--) {
      const node = i === 0 ? doc.contents : doc.getIn(path.slice(0, i), true)
      if (isNode(node) && node.range) {
        const pos = lineCounter.linePos(node.range[0])
        return { line: pos.line, column: pos.col }
      }
    }
    return {}
  }
  const add: Add = (severity, message, extra = {}) => {
    const { path, preferKey, ...rest } = extra
    const loc = path && rest.line === undefined ? posAt(path, preferKey) : {}
    diagnostics.push({ severity, message, ...loc, ...rest })
  }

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
  if (docs.length > 1) {
    const secondNode = docs[1]?.contents
    const secondLoc =
      isNode(secondNode) && secondNode.range
        ? (() => {
            const pos = lineCounter.linePos(secondNode.range[0])
            return { line: pos.line, column: pos.col }
          })()
        : {}
    add('error', 'The file contains more than one YAML document; only the first is used.', secondLoc)
  }

  const data: unknown = doc.toJS()
  if (!isObject(data)) {
    add('error', 'The top level of the file must be a mapping.', { path: [] })
    return { architecture: null, diagnostics }
  }

  const version = typeof data.schemaVersion === 'string' ? data.schemaVersion : undefined
  if (!version || !SUPPORTED_VERSIONS.has(version)) {
    add(
      'error',
      data.schemaVersion === undefined
        ? 'schemaVersion is missing; expected "2.0" (or "1.0").'
        : `Unsupported schemaVersion ${JSON.stringify(data.schemaVersion)}; expected "2.0" or "1.0".`,
      { path: ['schemaVersion'] },
    )
  }

  const arch = emptyArchitecture()
  const entityPaths = new Map<string, YamlPath>()
  const parsedDoc = documentSchema.safeParse(data.document)
  let rawDefaults: unknown
  if (parsedDoc.success) {
    arch.document = clean(parsedDoc.data) as Architecture['document']
    rawDefaults = (data.document as Record<string, unknown>).defaults
  } else {
    const issue = parsedDoc.error.issues[0]
    add('error', 'document must have an id and a name.', {
      path: ['document', ...zodPath(issue?.path)],
    })
  }

  parsePerspectives(data.perspectives, arch, entityPaths, add)
  parseLegacyContainers(data.containers, version, arch, entityPaths, add)

  for (const { key, kind } of SECTIONS) {
    const section = data[key]
    if (section === undefined || section === null) continue
    if (!Array.isArray(section)) {
      add('error', `"${key}" must be a list.`, { path: [key] })
      continue
    }
    section.forEach((raw, index) => {
      const label = `${key}[${index}]`
      const itemPath: YamlPath = [key, index]
      if (!isObject(raw)) {
        add('error', `${label} must be a mapping.`, { path: itemPath })
        return
      }
      const parsed = schemas[kind].safeParse(raw)
      const rawId = typeof raw.id === 'string' ? raw.id : undefined
      if (!parsed.success) {
        const issue = parsed.error.issues[0]
        add('error', `${label}${rawId ? ` (${rawId})` : ''}: ${issue.path.join('.') || 'record'} ${issue.message}`, {
          entityId: rawId,
          path: [...itemPath, ...zodPath(issue.path)],
        })
        return
      }
      const entity = clean(parsed.data) as { id: string; extensions?: unknown }
      if (!registerUniqueId(arch, kind, entity.id, itemPath, add)) return
      if (kind === 'component' || kind === 'connection') {
        entity.extensions = parseExtensionBindings(entity.extensions, version, entity.id, itemPath, add)
      }
      entityPaths.set(entityKey(kind, entity.id), itemPath)
      store(arch, kind, entity)
    })
  }

  resolveReferences(arch, entityPaths, add)
  parseFlows(data.flows, arch, add)
  resolveDocumentDefaults(arch, rawDefaults, add)
  return { architecture: arch, diagnostics }
}

type YamlPath = readonly (string | number)[]
type AddExtra = Partial<Diagnostic> & { path?: YamlPath; preferKey?: boolean }
type Add = (severity: Severity, message: string, extra?: AddExtra) => void

const zodPath = (path: readonly PropertyKey[] | undefined): (string | number)[] =>
  (path ?? []).filter((p): p is string | number => typeof p === 'string' || typeof p === 'number')

const entityKey = (kind: EntityKind | 'perspective' | 'flow', id: string) => `${kind}:${id}`

function parseExtensionBindings(
  raw: unknown,
  version: string | undefined,
  entityId: string,
  itemPath: YamlPath,
  add: Add,
): ExtensionBindings | undefined {
  if (raw === undefined || raw === null) return undefined
  const path: YamlPath = [...itemPath, 'extensions']
  if (version !== '2.0') {
    add('warning', `"${entityId}": extensions require schemaVersion "2.0"; they are ignored.`, {
      entityId,
      path,
    })
    return undefined
  }
  if (!isObject(raw)) {
    add('warning', `"${entityId}": extensions must be a mapping; they are ignored.`, {
      entityId,
      path,
    })
    return undefined
  }

  const bindings: ExtensionBindings = {}
  for (const [extensionId, binding] of Object.entries(raw)) {
    if (!extensionId.trim() || !isObject(binding)) {
      add('warning', `"${entityId}": extension "${extensionId}" must be a non-empty name with a mapping value; it is ignored.`, {
        entityId,
        path: [...path, extensionId],
      })
      continue
    }
    bindings[extensionId] = binding
  }
  return Object.keys(bindings).length > 0 ? bindings : undefined
}

function checkIdFormat(
  kind: EntityKind | 'perspective' | 'flow',
  id: string,
  idPath: YamlPath,
  add: Add,
  entityId?: string,
) {
  const prefix = ID_PREFIXES[kind]
  const label = kind === 'perspective' ? 'Perspective ID' : kind === 'flow' ? 'Flow ID' : 'ID'
  if (!ID_RE.test(id)) {
    add('warning', `${label} "${id}" does not match the recommended pattern (lowercase words joined by "-").`, {
      ...(entityId ? { entityId } : {}),
      path: idPath,
    })
  } else if (!id.startsWith(prefix)) {
    add('warning', `${label} "${id}" does not use the recommended "${prefix}" prefix for ${kind}s.`, {
      ...(entityId ? { entityId } : {}),
      path: idPath,
    })
  }
}

function registerUniqueId(arch: Architecture, kind: EntityKind, id: string, itemPath: YamlPath, add: Add): boolean {
  const existing = kindOf(arch, id)
  if (existing === kind) {
    add('error', `Duplicate ${kind} "${id}"; the first definition is used.`, {
      entityId: id,
      path: [...itemPath, 'id'],
    })
    return false
  }
  if (existing) {
    add('error', `ID "${id}" is already used by a ${existing}; this ${kind} is ignored.`, {
      entityId: id,
      path: [...itemPath, 'id'],
    })
    return false
  }
  checkIdFormat(kind, id, [...itemPath, 'id'], add, id)
  return true
}

function parsePerspectives(section: unknown, arch: Architecture, entityPaths: Map<string, YamlPath>, add: Add) {
  if (section === undefined || section === null) return
  if (!Array.isArray(section)) {
    add('error', '"perspectives" must be a list.', { path: ['perspectives'] })
    return
  }
  section.forEach((raw, index) => {
    const label = `perspectives[${index}]`
    const itemPath: YamlPath = ['perspectives', index]
    if (!isObject(raw)) {
      add('error', `${label} must be a mapping.`, { path: itemPath })
      return
    }
    const parsed = perspectiveSchema.safeParse(raw)
    const rawId = typeof raw.id === 'string' ? raw.id : undefined
    if (!parsed.success) {
      const issue = parsed.error.issues[0]
      add('error', `${label}${rawId ? ` (${rawId})` : ''}: ${issue.path.join('.') || 'record'} ${issue.message}`, {
        path: [...itemPath, ...zodPath(issue.path)],
      })
      return
    }
    const p = parsed.data
    if (p.id in arch.perspectives) {
      add('error', `Duplicate perspective "${p.id}"; the first definition is used.`, { path: [...itemPath, 'id'] })
      return
    }
    checkIdFormat('perspective', p.id, [...itemPath, 'id'], add)
    entityPaths.set(entityKey('perspective', p.id), itemPath)
    const rootGroupIds = parseGroups(p.groups, p.id, undefined, `${label}.groups`, [...itemPath, 'groups'], arch, entityPaths, add)
    arch.perspectives[p.id] = clean({
      id: p.id,
      name: p.name ?? undefined,
      description: p.description ?? undefined,
      default: p.default ?? undefined,
      allowMultiple: p.allowMultiple ?? undefined,
      includeUngrouped: p.includeUngrouped ?? true,
      sources: p.sources ?? [],
      artifacts: p.artifacts ?? [],
      metadata: p.metadata ?? undefined,
      rootGroupIds,
    }) as Perspective
  })
}

function parseGroups(
  section: unknown,
  perspectiveId: string,
  parentId: string | undefined,
  pathLabel: string,
  yamlPath: YamlPath,
  arch: Architecture,
  entityPaths: Map<string, YamlPath>,
  add: Add,
): string[] {
  if (section === undefined || section === null) return []
  if (!Array.isArray(section)) {
    add('error', `"${pathLabel}" must be a list.`, { path: yamlPath })
    return []
  }
  const ids: string[] = []
  section.forEach((raw, index) => {
    const label = `${pathLabel}[${index}]`
    const itemPath: YamlPath = [...yamlPath, index]
    if (!isObject(raw)) {
      add('error', `${label} must be a mapping.`, { path: itemPath })
      return
    }
    const parsed = groupSchema.safeParse(raw)
    const rawId = typeof raw.id === 'string' ? raw.id : undefined
    if (!parsed.success) {
      const issue = parsed.error.issues[0]
      add('error', `${label}${rawId ? ` (${rawId})` : ''}: ${issue.path.join('.') || 'record'} ${issue.message}`, {
        entityId: rawId,
        path: [...itemPath, ...zodPath(issue.path)],
      })
      return
    }
    const g = parsed.data
    if (!registerUniqueId(arch, 'group', g.id, itemPath, add)) return
    entityPaths.set(entityKey('group', g.id), itemPath)
    const group = clean({
      id: g.id,
      name: g.name ?? undefined,
      description: g.description ?? undefined,
      type: g.type ?? undefined,
      technology: g.technology ?? [],
      owner: g.owner ?? undefined,
      confidence: g.confidence ?? undefined,
      lifecycle: g.lifecycle ?? undefined,
      sources: g.sources ?? [],
      artifacts: g.artifacts ?? [],
      metadata: g.metadata ?? undefined,
      perspectiveId,
      parentId,
      members: g.members ?? [],
      children: [] as string[],
    }) as Group
    arch.groups[g.id] = group
    group.children = parseGroups(g.groups, perspectiveId, g.id, `${label}.groups`, [...itemPath, 'groups'], arch, entityPaths, add)
    ids.push(g.id)
  })
  return ids
}

function parseLegacyContainers(
  section: unknown,
  version: string | undefined,
  arch: Architecture,
  entityPaths: Map<string, YamlPath>,
  add: Add,
) {
  if (section === undefined || section === null) return
  if (version === '2.0') {
    add('info', '"containers" is deprecated in schemaVersion "2.0"; use "perspectives" instead.', {
      path: ['containers'],
      preferKey: true,
    })
  }
  if (!Array.isArray(section)) {
    add('error', '"containers" must be a list.', { path: ['containers'] })
    return
  }
  const perspectiveId = 'logical'
  const existingPerspective = arch.perspectives[perspectiveId]
  const rootGroupIds: string[] = existingPerspective ? [...existingPerspective.rootGroupIds] : []

  section.forEach((raw, index) => {
    const label = `containers[${index}]`
    const itemPath: YamlPath = ['containers', index]
    if (!isObject(raw)) {
      add('error', `${label} must be a mapping.`, { path: itemPath })
      return
    }
    const parsed = schemas.group.safeParse(raw)
    const rawId = typeof raw.id === 'string' ? raw.id : undefined
    if (!parsed.success) {
      const issue = parsed.error.issues[0]
      add('error', `${label}${rawId ? ` (${rawId})` : ''}: ${issue.path.join('.') || 'record'} ${issue.message}`, {
        entityId: rawId,
        path: [...itemPath, ...zodPath(issue.path)],
      })
      return
    }
    const c = clean(parsed.data) as { id: string }
    if (!registerUniqueId(arch, 'group', c.id, itemPath, add)) return
    entityPaths.set(entityKey('group', c.id), itemPath)
    arch.groups[c.id] = {
      ...(c as unknown as Omit<Group, 'perspectiveId' | 'technology' | 'members' | 'children'>),
      sources: (c as { sources?: string[] }).sources ?? [],
      artifacts: (c as { artifacts?: string[] }).artifacts ?? [],
      technology: [],
      perspectiveId,
      members: [],
      children: [],
    }
    rootGroupIds.push(c.id)
  })

  if (!existingPerspective && rootGroupIds.length > 0) {
    arch.perspectives[perspectiveId] = {
      id: perspectiveId,
      name: 'Logical',
      default: Object.keys(arch.perspectives).length === 0,
      includeUngrouped: true,
      sources: [],
      artifacts: [],
      rootGroupIds,
    }
  } else if (existingPerspective) {
    existingPerspective.rootGroupIds = rootGroupIds
  }
}

function store(arch: Architecture, kind: Exclude<EntityKind, 'group'>, e: { id: string }) {
  const withLists = (x: Record<string, unknown>) => ({
    ...x,
    sources: (x.sources as string[] | undefined) ?? [],
    artifacts: (x.artifacts as string[] | undefined) ?? [],
  })
  switch (kind) {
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

// Flows live in their own namespace; steps that name an unknown connection are dropped with a warning.
function parseFlows(section: unknown, arch: Architecture, add: Add) {
  if (section === undefined || section === null) return
  if (!Array.isArray(section)) {
    add('error', '"flows" must be a list.', { path: ['flows'] })
    return
  }
  section.forEach((raw, index) => {
    const itemPath: YamlPath = ['flows', index]
    const parsed = flowSchema.safeParse(raw)
    if (!parsed.success) {
      const issue = parsed.error.issues[0]
      add('error', `flows[${index}]: ${issue.path.join('.') || 'record'} ${issue.message}`, {
        path: [...itemPath, ...zodPath(issue.path)],
      })
      return
    }
    const f = parsed.data
    if (f.id in arch.flows) {
      add('error', `Duplicate flow "${f.id}"; the first definition is used.`, { path: [...itemPath, 'id'] })
      return
    }
    checkIdFormat('flow', f.id, [...itemPath, 'id'], add)
    const steps = (f.steps ?? [])
      .filter((s, stepIndex) => {
        if (s.connection in arch.connections) return true
        add('warning', `Flow "${f.id}": connection "${s.connection}" does not exist.`, {
          path: [...itemPath, 'steps', stepIndex, 'connection'],
        })
        return false
      })
      .map((s) => clean(s))
    const refs = (field: 'source' | 'artifact', ids: string[] | null | undefined, kind: EntityKind) => {
      const listKey = field === 'source' ? 'sources' : 'artifacts'
      return (ids ?? []).filter((id, refIndex) => {
        if (kindOf(arch, id) === kind) return true
        add('warning', `Flow "${f.id}": ${field} "${id}" does not exist.`, {
          path: [...itemPath, listKey, refIndex],
        })
        return false
      })
    }
    const perspectives = f.perspectives
      ? f.perspectives.filter((pid, pIndex) => {
          if (pid in arch.perspectives) return true
          add('warning', `Flow "${f.id}": perspective "${pid}" does not exist.`, {
            path: [...itemPath, 'perspectives', pIndex],
          })
          return false
        })
      : undefined
    const flow = clean({
      ...f,
      perspectives,
      sources: refs('source', f.sources, 'source'),
      artifacts: refs('artifact', f.artifacts, 'artifact'),
      steps,
    }) as Flow
    flow.confidence = checkConfidence(flow, itemPath, add)
    flow.lifecycle = checkLifecycle(flow, itemPath, add)
    arch.flows[f.id] = flow
  })
}

// Drops an unknown lifecycle value with a warning, so the entity still loads.
function checkLifecycle(
  e: { id: string; lifecycle?: string },
  basePath: YamlPath | undefined,
  add: Add,
): Lifecycle | undefined {
  if (e.lifecycle === undefined) return undefined
  if (LIFECYCLES.includes(e.lifecycle as Lifecycle)) return e.lifecycle as Lifecycle
  add('warning', `"${e.id}" has unknown lifecycle "${e.lifecycle}" (expected one of: ${LIFECYCLES.join(', ')}).`, {
    entityId: e.id,
    path: basePath ? [...basePath, 'lifecycle'] : undefined,
  })
  return undefined
}

// Drops an unknown confidence value with a warning, so the entity still loads.
function checkConfidence(
  e: { id: string; confidence?: string },
  basePath: YamlPath | undefined,
  add: Add,
): Confidence | undefined {
  if (e.confidence === undefined) return undefined
  if (CONFIDENCES.includes(e.confidence as Confidence)) return e.confidence as Confidence
  add('warning', `"${e.id}" has unknown confidence "${e.confidence}" (expected one of: ${CONFIDENCES.join(', ')}).`, {
    entityId: e.id,
    path: basePath ? [...basePath, 'confidence'] : undefined,
  })
  return undefined
}

function resolveReferences(arch: Architecture, entityPaths: Map<string, YamlPath>, add: Add) {
  // Resolve a reference, dropping it (with a diagnostic) when missing or of the wrong kind.
  const resolve = (
    owner: string,
    field: string,
    target: string | undefined,
    allowed: EntityKind[],
    path?: YamlPath,
  ): string | undefined => {
    if (!target) return undefined
    const kind = kindOf(arch, target)
    if (!kind) {
      add('warning', `${owner}: ${field} "${target}" does not exist.`, { entityId: owner, path })
      return undefined
    }
    if (!allowed.includes(kind)) {
      add('error', `${owner}: ${field} "${target}" is a ${kind}, expected ${allowed.join(' or ')}.`, {
        entityId: owner,
        path,
      })
      return undefined
    }
    return target
  }
  const resolveList = (
    owner: string,
    field: string,
    ids: string[],
    kind: EntityKind,
    basePath?: YamlPath,
    listKey: string = `${field}s`,
  ) =>
    ids.filter((id, idx) => resolve(owner, field, id, [kind], basePath ? [...basePath, listKey, idx] : undefined) !== undefined)
  const resolvePerspectives = (owner: string, ids: string[] | undefined, basePath?: YamlPath) =>
    ids?.filter((pid, idx) => {
      if (pid in arch.perspectives) return true
      add('warning', `${owner}: perspective "${pid}" does not exist.`, {
        entityId: owner,
        path: basePath ? [...basePath, 'perspectives', idx] : undefined,
      })
      return false
    })

  for (const p of Object.values(arch.perspectives)) {
    const pPath = entityPaths.get(entityKey('perspective', p.id))
    p.sources = resolveList(p.id, 'source', p.sources, 'source', pPath)
    p.artifacts = resolveList(p.id, 'artifact', p.artifacts, 'artifact', pPath)
    if (!p.name) add('info', `Perspective "${p.id}" has no name.`, { path: pPath })
  }

  const seenMembersByPerspective = new Map<string, Set<string>>()
  for (const g of Object.values(arch.groups)) {
    const gPath = entityPaths.get(entityKey('group', g.id))
    g.sources = resolveList(g.id, 'source', g.sources, 'source', gPath)
    g.artifacts = resolveList(g.id, 'artifact', g.artifacts, 'artifact', gPath)
    g.confidence = checkConfidence(g, gPath, add)
    g.lifecycle = checkLifecycle(g, gPath, add)
    if (!g.name) add('info', `Group "${g.id}" has no name.`, { entityId: g.id, path: gPath })

    const p = arch.perspectives[g.perspectiveId]
    const seen = seenMembersByPerspective.get(g.perspectiveId) ?? new Set<string>()
    seenMembersByPerspective.set(g.perspectiveId, seen)
    g.members = g.members.filter((mid, idx) => {
      const mPath = gPath ? [...gPath, 'members', idx] : undefined
      if (resolve(g.id, 'member', mid, ['component'], mPath) === undefined) return false
      if (!p?.allowMultiple && seen.has(mid)) {
        add(
          'warning',
          `Group "${g.id}": component "${mid}" is already in another group of perspective "${g.perspectiveId}" (set allowMultiple: true on the perspective to allow this).`,
          { entityId: g.id, path: mPath },
        )
        return false
      }
      seen.add(mid)
      return true
    })
  }

  for (const c of Object.values(arch.components)) {
    const cPath = entityPaths.get(entityKey('component', c.id))
    c.sources = resolveList(c.id, 'source', c.sources, 'source', cPath)
    c.artifacts = resolveList(c.id, 'artifact', c.artifacts, 'artifact', cPath)
    c.perspectives = resolvePerspectives(c.id, c.perspectives, cPath)
    c.container = resolve(c.id, 'container', c.container, ['group'], cPath ? [...cPath, 'container'] : undefined)
    if (c.container) {
      const g = arch.groups[c.container]
      const p = g ? arch.perspectives[g.perspectiveId] : undefined
      const seen = g ? seenMembersByPerspective.get(g.perspectiveId) : undefined
      if (g && (!seen?.has(c.id) || p?.allowMultiple)) {
        if (!g.members.includes(c.id)) g.members.push(c.id)
        seen?.add(c.id)
      }
    }
    c.confidence = checkConfidence(c, cPath, add)
    c.lifecycle = checkLifecycle(c, cPath, add)
    if (!c.name) add('info', `Component "${c.id}" has no name.`, { entityId: c.id, path: cPath })
  }

  for (const c of Object.values(arch.connections)) {
    const cPath = entityPaths.get(entityKey('connection', c.id))
    c.sources = resolveList(c.id, 'source', c.sources, 'source', cPath)
    c.artifacts = resolveList(c.id, 'artifact', c.artifacts, 'artifact', cPath)
    c.confidence = checkConfidence(c, cPath, add)
    c.lifecycle = checkLifecycle(c, cPath, add)
    const hadFrom = c.from
    const hadTo = c.to
    c.from = resolve(c.id, 'from', c.from, ['component', 'group'], cPath ? [...cPath, 'from'] : undefined)
    c.to = resolve(c.id, 'to', c.to, ['component', 'group'], cPath ? [...cPath, 'to'] : undefined)
    c.fromGroup = resolve(c.id, 'fromGroup', c.fromGroup, ['group'], cPath ? [...cPath, 'fromGroup'] : undefined)
    c.toGroup = resolve(c.id, 'toGroup', c.toGroup, ['group'], cPath ? [...cPath, 'toGroup'] : undefined)
    if (!hadFrom) add('warning', `Connection "${c.id}" has no "from" endpoint and is not drawn.`, { entityId: c.id, path: cPath })
    if (!hadTo) add('warning', `Connection "${c.id}" has no "to" endpoint and is not drawn.`, { entityId: c.id, path: cPath })
    if (c.from && c.from === c.to && (!c.fromGroup || c.fromGroup === c.toGroup)) {
      add('warning', `Connection "${c.id}" connects "${c.from}" to itself and is not drawn.`, { entityId: c.id, path: cPath })
    }
    if (c.interaction !== undefined && !INTERACTIONS.includes(c.interaction)) {
      add('warning', `Connection "${c.id}" has unknown interaction "${c.interaction}" (expected one of: ${INTERACTIONS.join(', ')}).`, {
        entityId: c.id,
        path: cPath ? [...cPath, 'interaction'] : undefined,
      })
      c.interaction = undefined
    }
    if (c.style !== undefined && !STYLES.includes(c.style)) {
      add('warning', `Connection "${c.id}" has unknown style "${c.style}" (expected one of: ${STYLES.join(', ')}).`, {
        entityId: c.id,
        path: cPath ? [...cPath, 'style'] : undefined,
      })
      c.style = undefined
    }
    // `type` was split into interaction and style; its value fills in whichever of the two is not set.
    const legacy = (c as { type?: string }).type
    delete (c as { type?: string }).type
    if (legacy !== undefined) {
      const retired = RETIRED_CONNECTION_TYPES[legacy]
      const mapping = retired ?? LEGACY_CONNECTION_TYPES[legacy]
      const typePath = cPath ? [...cPath, 'type'] : undefined
      if (!mapping) {
        add('warning', `Connection "${c.id}" has unknown type "${legacy}" (use interaction and style instead); it is ignored.`, {
          entityId: c.id,
          path: typePath,
        })
      } else {
        add(retired ? 'warning' : 'info', `Connection "${c.id}" uses ${retired ? 'retired' : 'deprecated'} type "${legacy}"; use ${describeMapping(mapping)}.`, {
          entityId: c.id,
          path: typePath,
        })
        c.interaction = c.interaction ?? mapping.interaction
        c.style = c.style ?? mapping.style
      }
    }
  }
  for (const a of Object.values(arch.artifacts)) {
    if (a.uri === undefined && a.content === undefined) {
      add('warning', `Artifact "${a.id}" has neither a uri nor content.`, {
        entityId: a.id,
        path: entityPaths.get(entityKey('artifact', a.id)),
      })
    }
  }
}

const DOCUMENT_DEFAULTS_KEYS = new Set(['layout', 'perspective', 'flow', 'focus', 'toolbar'])
const TOOLBAR_DEFAULTS_KEYS = new Set<string>(['visible', 'autoHide', ...TOOLBAR_ITEM_KEYS])

function resolveToolbarDefaults(raw: unknown, add: Add): ToolbarDefaults | undefined {
  const basePath: YamlPath = ['document', 'defaults', 'toolbar']
  if (!isObject(raw)) {
    add('warning', 'document.defaults.toolbar must be a mapping; it is ignored.', { path: basePath })
    return undefined
  }

  for (const key of Object.keys(raw)) {
    if (!TOOLBAR_DEFAULTS_KEYS.has(key)) {
      add(
        'warning',
        `document.defaults.toolbar has unknown property "${key}" (expected one of: ${Array.from(TOOLBAR_DEFAULTS_KEYS).join(', ')}).`,
        { path: [...basePath, key], preferKey: true },
      )
    }
  }

  const toolbar: ToolbarDefaults = {}
  let hasAny = false

  if (raw.visible !== undefined && raw.visible !== null) {
    if (typeof raw.visible === 'boolean') {
      toolbar.visible = raw.visible
      hasAny = true
    } else {
      add('warning', 'document.defaults.toolbar.visible must be a boolean; it is ignored.', {
        path: [...basePath, 'visible'],
      })
    }
  }

  if (raw.autoHide !== undefined && raw.autoHide !== null) {
    if (typeof raw.autoHide === 'boolean') {
      toolbar.autoHide = raw.autoHide
      hasAny = true
    } else {
      add('warning', 'document.defaults.toolbar.autoHide must be a boolean; it is ignored.', {
        path: [...basePath, 'autoHide'],
      })
    }
  }

  const items: Partial<Record<ToolbarItemKey, boolean>> = {}
  let hasItems = false
  for (const key of TOOLBAR_ITEM_KEYS) {
    const val = raw[key]
    if (val !== undefined && val !== null) {
      if (typeof val === 'boolean') {
        items[key] = val
        hasItems = true
      } else {
        add('warning', `document.defaults.toolbar.${key} must be a boolean; it is ignored.`, {
          path: [...basePath, key],
        })
      }
    }
  }
  if (hasItems) {
    toolbar.items = items
    hasAny = true
  }

  return hasAny ? toolbar : undefined
}

function resolveDocumentDefaults(arch: Architecture, raw: unknown, add: Add) {
  if (!arch.document || raw === undefined || raw === null) return
  const basePath: YamlPath = ['document', 'defaults']
  if (!isObject(raw)) {
    add('warning', 'document.defaults must be a mapping; it is ignored.', { path: basePath })
    return
  }

  for (const key of Object.keys(raw)) {
    if (!DOCUMENT_DEFAULTS_KEYS.has(key)) {
      add(
        'warning',
        `document.defaults has unknown property "${key}" (expected one of: layout, perspective, flow, focus, toolbar).`,
        { path: [...basePath, key], preferKey: true },
      )
    }
  }

  const defaults: DocumentDefaults = {}

  if (raw.layout !== undefined && raw.layout !== null) {
    if (typeof raw.layout !== 'string') {
      add('warning', 'document.defaults.layout must be a string; it is ignored.', { path: [...basePath, 'layout'] })
    } else {
      const normalized = normalizeLayoutKind(raw.layout)
      if (normalized) {
        defaults.layout = normalized
      } else {
        add(
          'warning',
          `document.defaults has unknown layout "${raw.layout}" (expected one of: ${LAYOUT_KINDS.join(', ')}).`,
          { path: [...basePath, 'layout'] },
        )
      }
    }
  }

  if (raw.perspective !== undefined && raw.perspective !== null) {
    if (typeof raw.perspective !== 'string') {
      add('warning', 'document.defaults.perspective must be a string; it is ignored.', {
        path: [...basePath, 'perspective'],
      })
    } else if (raw.perspective in arch.perspectives) {
      defaults.perspective = raw.perspective
    } else {
      add('warning', `document.defaults: perspective "${raw.perspective}" does not exist.`, {
        path: [...basePath, 'perspective'],
      })
    }
  }

  if (raw.flow !== undefined && raw.flow !== null) {
    if (typeof raw.flow !== 'string') {
      add('warning', 'document.defaults.flow must be a string; it is ignored.', { path: [...basePath, 'flow'] })
    } else if (raw.flow in arch.flows) {
      defaults.flow = raw.flow
    } else {
      add('warning', `document.defaults: flow "${raw.flow}" does not exist.`, { path: [...basePath, 'flow'] })
    }
  }

  const defaultFlow = defaults.flow ? arch.flows[defaults.flow] : undefined
  if (
    defaults.perspective &&
    defaultFlow?.perspectives?.length &&
    !defaultFlow.perspectives.includes(defaults.perspective)
  ) {
    add(
      'warning',
      `document.defaults: flow "${defaultFlow.id}" is restricted to perspectives [${defaultFlow.perspectives.join(', ')}], which does not include default perspective "${defaults.perspective}".`,
      { path: [...basePath, 'flow'] },
    )
  }

  const basePerspectiveId =
    Object.values(arch.perspectives).find((p) => p.default)?.id ?? Object.keys(arch.perspectives)[0]
  const effectivePerspectiveId = clampPerspectiveForFlow(defaults.perspective ?? basePerspectiveId, defaultFlow)
  const effectivePerspective = effectivePerspectiveId ? arch.perspectives[effectivePerspectiveId] : undefined

  let flowEntities: Set<string> | undefined
  if (defaultFlow) {
    const used = new Set<string>()
    for (const step of defaultFlow.steps) {
      const conn = arch.connections[step.connection]
      if (!conn || !hasEndpoints(conn)) continue
      used.add(conn.from)
      used.add(conn.to)
      if (conn.fromGroup) used.add(conn.fromGroup)
      if (conn.toGroup) used.add(conn.toGroup)
    }
    flowEntities = new Set<string>()
    for (const c of Object.values(arch.components)) {
      if (used.has(c.id)) flowEntities.add(c.id)
    }
    const addAncestors = (groupId: string) => {
      for (let cur: string | undefined = groupId; cur; cur = arch.groups[cur]?.parentId) flowEntities!.add(cur)
    }
    for (const g of Object.values(arch.groups)) {
      if (used.has(g.id) || g.members.some((m) => flowEntities!.has(m))) addAncestors(g.id)
    }
  }

  const groupedInEffective = new Set<string>()
  if (effectivePerspective) {
    for (const g of Object.values(arch.groups)) {
      if (g.perspectiveId === effectivePerspective.id) {
        for (const m of g.members) groupedInEffective.add(m)
      }
    }
  }

  if (raw.focus !== undefined && raw.focus !== null) {
    if (!Array.isArray(raw.focus)) {
      add('warning', 'document.defaults.focus must be a list of component or group IDs; it is ignored.', {
        path: [...basePath, 'focus'],
      })
    } else {
      const seen = new Set<string>()
      const focus: string[] = []
      raw.focus.forEach((item, index) => {
        const itemPath: YamlPath = [...basePath, 'focus', index]
        if (typeof item !== 'string' || !item) {
          add('warning', 'document.defaults.focus entries must be non-empty strings; invalid entry ignored.', {
            path: itemPath,
          })
          return
        }
        const kind = kindOf(arch, item)
        if (!kind) {
          add('warning', `document.defaults: focus "${item}" does not exist.`, { path: itemPath })
          return
        }
        if (kind !== 'component' && kind !== 'group') {
          add('warning', `document.defaults: focus "${item}" is a ${kind}, expected component or group.`, {
            path: itemPath,
          })
          return
        }
        if (seen.has(item)) return
        seen.add(item)

        if (effectivePerspective) {
          if (kind === 'group' && arch.groups[item].perspectiveId !== effectivePerspective.id) {
            add(
              'warning',
              `document.defaults: focus group "${item}" belongs to perspective "${arch.groups[item].perspectiveId}", not the initial perspective "${effectivePerspective.id}".`,
              { path: itemPath },
            )
            return
          }
          if (kind === 'component') {
            const comp = arch.components[item]
            if (comp.perspectives && !comp.perspectives.includes(effectivePerspective.id)) {
              add(
                'warning',
                `document.defaults: focus component "${item}" is hidden in the initial perspective "${effectivePerspective.id}".`,
                { path: itemPath },
              )
              return
            }
            if (effectivePerspective.includeUngrouped === false && !groupedInEffective.has(item)) {
              add(
                'warning',
                `document.defaults: focus component "${item}" is ungrouped and hidden in the initial perspective "${effectivePerspective.id}".`,
                { path: itemPath },
              )
              return
            }
          }
        }
        if (flowEntities && !flowEntities.has(item)) {
          add('warning', `document.defaults: focus "${item}" is not part of the default flow "${defaultFlow!.id}".`, {
            path: itemPath,
          })
          return
        }
        focus.push(item)
      })
      if (focus.length > 0) defaults.focus = focus
    }
  }

  if (raw.toolbar !== undefined && raw.toolbar !== null) {
    const toolbar = resolveToolbarDefaults(raw.toolbar, add)
    if (toolbar) defaults.toolbar = toolbar
  }

  if (Object.keys(defaults).length > 0) arch.document.defaults = defaults
}

export function hasEndpoints(c: Connection): c is Connection & { from: string; to: string } {
  return Boolean(c.from && c.to)
}
