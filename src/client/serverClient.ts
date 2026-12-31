import { clampPerspectiveForFlow, defaultPerspectiveId, type Architecture } from './model'
import type { Selection } from './context'
import type { ExtensionSnapshot } from './extensions'
import { URL_QUERY_PARAM } from './urlLoader'

export const SERVER_META_NAME = 'argus-server'
export const FILE_QUERY_PARAM = 'file'

export interface ServerCapabilities {
  version: string
  mode: 'file' | 'directory'
  target: string
  defaultFile: string | null
  capabilities: {
    liveReload: boolean
    fileList: boolean
    extensions: boolean
  }
}

export interface ServerFilePayload {
  path: string
  yaml: string
  mtimeMs: number
}

export type LiveStatus = 'off' | 'connecting' | 'live' | 'reconnecting' | 'paused'

/** Returns true when the page was served with the Argus server `<meta>` hint. */
export function hasServerHint(doc: Pick<Document, 'querySelector'> | null = typeof document !== 'undefined' ? document : null): boolean {
  if (!doc) return false
  return doc.querySelector(`meta[name="${SERVER_META_NAME}"]`) !== null
}

/** Extracts the `?file=` query parameter from a URL search string, or returns null if absent/empty. */
export function getServerFileParam(search: string): string | null {
  const raw = new URLSearchParams(search).get(FILE_QUERY_PARAM)?.trim()
  return raw ? raw : null
}

/** Updates `?file=` in a URL search string (removing `?url=` when selecting a watched server file). */
export function buildFileUrlSearch(currentSearch: string, filePath: string | null): string {
  const params = new URLSearchParams(currentSearch)
  if (filePath) {
    params.set(FILE_QUERY_PARAM, filePath)
    params.delete(URL_QUERY_PARAM)
  } else {
    params.delete(FILE_QUERY_PARAM)
  }
  const encoded = params.toString()
  return encoded ? `?${encoded}` : ''
}

export async function fetchCapabilities(
  signal?: AbortSignal,
  fetchFn: typeof fetch = fetch,
): Promise<ServerCapabilities | null> {
  const response = await fetchFn('/api/capabilities', { signal, cache: 'no-store' })
  if (!response.ok) return null
  const data = (await response.json()) as Partial<ServerCapabilities>
  if (!data || (data.mode !== 'file' && data.mode !== 'directory') || !data.capabilities) {
    return null
  }
  return data as ServerCapabilities
}

/**
 * Compares two relative POSIX diagram paths so files in a directory appear before
 * subdirectories, with both groups sorted alphabetically at every nesting level.
 */
export function compareDiagramFilePaths(a: string, b: string): number {
  const aParts = a.split('/')
  const bParts = b.split('/')
  const len = Math.min(aParts.length, bParts.length)
  for (let i = 0; i < len; i++) {
    const aIsFile = i === aParts.length - 1
    const bIsFile = i === bParts.length - 1
    if (aIsFile !== bIsFile) {
      return aIsFile ? -1 : 1
    }
    const cmp = aParts[i].localeCompare(bParts[i])
    if (cmp !== 0) return cmp
  }
  return aParts.length - bParts.length
}

/** Returns a new array of relative diagram paths sorted files-first, then folders alphabetically. */
export function sortDiagramFiles(files: readonly string[]): string[] {
  return [...files].sort(compareDiagramFilePaths)
}

export async function fetchServerFiles(
  signal?: AbortSignal,
  fetchFn: typeof fetch = fetch,
): Promise<string[]> {
  const response = await fetchFn('/api/files', { signal, cache: 'no-store' })
  if (!response.ok) {
    throw new Error(`Failed to list diagram files (${response.status}).`)
  }
  const data = (await response.json()) as { files?: unknown }
  return Array.isArray(data.files)
    ? sortDiagramFiles(data.files.filter((f): f is string => typeof f === 'string'))
    : []
}

export async function fetchServerFile(
  filePath: string,
  signal?: AbortSignal,
  fetchFn: typeof fetch = fetch,
): Promise<ServerFilePayload> {
  const response = await fetchFn(`/api/file?path=${encodeURIComponent(filePath)}`, { signal, cache: 'no-store' })
  if (!response.ok) {
    throw new Error(`Failed to load "${filePath}" (${response.status}).`)
  }
  return (await response.json()) as ServerFilePayload
}

export interface ServerExtensionSnapshot {
  snapshot: ExtensionSnapshot
  exportableExtensionIds: string[]
}

export async function fetchExtensionSnapshot(
  filePath: string,
  refresh = false,
  signal?: AbortSignal,
  fetchFn: typeof fetch = fetch,
): Promise<ServerExtensionSnapshot> {
  const endpoint = refresh ? '/api/extensions/refresh' : '/api/extensions/snapshot'
  const response = await fetchFn(`${endpoint}?file=${encodeURIComponent(filePath)}`, {
    method: refresh ? 'POST' : 'GET',
    signal,
    cache: 'no-store',
  })
  if (!response.ok) throw new Error(`Failed to load extension observations (${response.status}).`)
  return (await response.json()) as ServerExtensionSnapshot
}

export interface HotReloadViewState {
  perspectiveId: string | undefined
  preFlowPerspectiveId?: string | undefined
  flowId: string
  stepIndex: number
  collapsed: ReadonlySet<string>
  selection: Selection | null
  multiSelection: ReadonlySet<string>
}

function entityExists(arch: Architecture, id: string): boolean {
  return Boolean(arch.components[id] || arch.groups[id] || arch.connections[id] || arch.flows[id])
}

/**
 * Reconciles interactive view state across a hot-reload update, preserving perspective, flow,
 * collapsed groups, selection, and multi-selection whenever their IDs still exist in the updated architecture.
 */
export function reconcileHotReloadViewState(
  nextArch: Architecture,
  prev: HotReloadViewState,
): HotReloadViewState {
  let perspectiveId: string | undefined
  if (prev.perspectiveId === '') {
    perspectiveId = ''
  } else if (prev.perspectiveId && nextArch.perspectives[prev.perspectiveId]) {
    perspectiveId = prev.perspectiveId
  }

  let flowId = ''
  let stepIndex = 0
  if (prev.flowId && nextArch.flows[prev.flowId]) {
    flowId = prev.flowId
    const maxStep = Math.max(0, nextArch.flows[flowId].steps.length - 1)
    stepIndex = Math.min(Math.max(0, prev.stepIndex), maxStep)
    const candidatePerspective = perspectiveId === undefined ? defaultPerspectiveId(nextArch) : perspectiveId
    const clamped = clampPerspectiveForFlow(candidatePerspective, nextArch.flows[flowId], { allowUngrouped: true })
    if (clamped !== candidatePerspective) {
      perspectiveId = clamped
    }
  }

  let preFlowPerspectiveId: string | undefined
  if (flowId && prev.preFlowPerspectiveId !== undefined) {
    if (prev.preFlowPerspectiveId === '' || nextArch.perspectives[prev.preFlowPerspectiveId]) {
      preFlowPerspectiveId = prev.preFlowPerspectiveId
    }
  }

  const collapsed = new Set<string>()
  for (const id of prev.collapsed) {
    if (nextArch.groups[id]) collapsed.add(id)
  }

  let selection: Selection | null = null
  if (prev.selection?.type === 'entity') {
    selection = entityExists(nextArch, prev.selection.id) ? prev.selection : null
  } else if (prev.selection?.type === 'bundle') {
    const remaining = prev.selection.connectionIds.filter((id) => Boolean(nextArch.connections[id]))
    if (remaining.length === 1) {
      selection = { type: 'entity', id: remaining[0] }
    } else if (remaining.length > 1) {
      selection = { ...prev.selection, connectionIds: remaining }
    }
  }

  const multiSelection = new Set<string>()
  for (const id of prev.multiSelection) {
    if (nextArch.components[id] || nextArch.groups[id]) multiSelection.add(id)
  }

  return { perspectiveId, preFlowPerspectiveId, flowId, stepIndex, collapsed, selection, multiSelection }
}
