import { DEFAULT_NODE_SPACING, clampNodeSpacing, type LayoutKind } from './layout'
import { normalizeLayoutKind } from './model'

// Regular view remembers layouts per document ID (with sliding TTL); flow view and spacing remain global in standalone mode.
export const REGULAR_LAYOUT_BY_DOCUMENT_KEY = 'argus.layout.regular.byDocument'
export const FLOW_LAYOUT_KEY = 'argus.layout.flow'
export const NODE_SPACING_KEY = 'argus.nodeSpacing'

export const REGULAR_LAYOUT_TTL_MS = 30 * 24 * 60 * 60 * 1000

export const DEFAULT_REGULAR_LAYOUT: LayoutKind = 'stress+layered-down'
export const DEFAULT_FLOW_LAYOUT: LayoutKind = 'layered-down'

export interface StorageLike {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem?(key: string): void
}

export interface StoredRegularLayoutEntry {
  layout: LayoutKind
  updatedAt: number
}

export interface LayoutPreferences {
  regularLayout: LayoutKind
  flowLayout: LayoutKind
  nodeSpacing: number
}

export interface LayoutPreferenceState {
  standalone: LayoutPreferences
  embed: LayoutPreferences
}

function resolveStorage(storage?: StorageLike | null): StorageLike | null {
  if (storage !== undefined) return storage
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null
  } catch {
    return null
  }
}

export function defaultLayoutPreferences(): LayoutPreferences {
  return {
    regularLayout: DEFAULT_REGULAR_LAYOUT,
    flowLayout: DEFAULT_FLOW_LAYOUT,
    nodeSpacing: DEFAULT_NODE_SPACING,
  }
}

export function loadLayoutFromStorage(
  key: string,
  fallback: LayoutKind,
  storage?: StorageLike | null,
): LayoutKind {
  const target = resolveStorage(storage)
  if (!target) return fallback
  try {
    const stored = target.getItem(key)
    const normalized = stored ? normalizeLayoutKind(stored) : undefined
    if (normalized) return normalized
  } catch {
    // Storage may be unavailable; fall back to the default layout.
  }
  return fallback
}

export function saveLayoutToStorage(key: string, kind: LayoutKind, storage?: StorageLike | null): void {
  const target = resolveStorage(storage)
  if (!target) return
  try {
    target.setItem(key, kind)
  } catch {
    // Storage may be unavailable; the choice just won't persist.
  }
}

function isExpired(updatedAt: number, now: number): boolean {
  return now - updatedAt >= REGULAR_LAYOUT_TTL_MS
}

function readRegularLayoutMap(
  target: StorageLike,
  now: number,
): { map: Record<string, StoredRegularLayoutEntry>; hadStoredValue: boolean; changed: boolean } {
  const raw = target.getItem(REGULAR_LAYOUT_BY_DOCUMENT_KEY)
  if (raw === null) return { map: {}, hadStoredValue: false, changed: false }

  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return { map: {}, hadStoredValue: true, changed: true }
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { map: {}, hadStoredValue: true, changed: true }
  }

  const map: Record<string, StoredRegularLayoutEntry> = {}
  let changed = false

  for (const [docId, entry] of Object.entries(parsed as Record<string, unknown>)) {
    if (!docId || !entry || typeof entry !== 'object' || Array.isArray(entry)) {
      changed = true
      continue
    }
    const { layout: rawLayout, updatedAt } = entry as { layout?: unknown; updatedAt?: unknown }
    const normalized = typeof rawLayout === 'string' ? normalizeLayoutKind(rawLayout) : undefined
    if (!normalized || typeof updatedAt !== 'number' || !Number.isFinite(updatedAt) || isExpired(updatedAt, now)) {
      changed = true
      continue
    }
    if (normalized !== rawLayout) changed = true
    map[docId] = { layout: normalized, updatedAt }
  }

  return { map, hadStoredValue: true, changed }
}

function writeRegularLayoutMap(target: StorageLike, map: Record<string, StoredRegularLayoutEntry>): void {
  if (Object.keys(map).length === 0) {
    if (typeof target.removeItem === 'function') {
      target.removeItem(REGULAR_LAYOUT_BY_DOCUMENT_KEY)
    } else {
      target.setItem(REGULAR_LAYOUT_BY_DOCUMENT_KEY, '{}')
    }
    return
  }
  target.setItem(REGULAR_LAYOUT_BY_DOCUMENT_KEY, JSON.stringify(map))
}

export function loadRegularLayoutForDocument(
  documentId: string | undefined,
  storage?: StorageLike | null,
  options?: { now?: number; touch?: boolean },
): LayoutKind | undefined {
  if (!documentId) return undefined
  const target = resolveStorage(storage)
  if (!target) return undefined

  const now = options?.now ?? Date.now()
  const touch = options?.touch ?? true

  try {
    const { map, hadStoredValue, changed } = readRegularLayoutMap(target, now)
    if (!hadStoredValue) return undefined

    const hit = map[documentId]
    if (hit) {
      if (touch) {
        map[documentId] = { layout: hit.layout, updatedAt: now }
        writeRegularLayoutMap(target, map)
      }
      return hit.layout
    }

    if (changed && touch) {
      writeRegularLayoutMap(target, map)
    }
  } catch {
    // Storage may be unavailable; fall back to the default layout.
  }

  return undefined
}

export function saveRegularLayoutForDocument(
  documentId: string | undefined,
  kind: LayoutKind,
  storage?: StorageLike | null,
  now: number = Date.now(),
): void {
  if (!documentId) return
  const target = resolveStorage(storage)
  if (!target) return

  try {
    const { map } = readRegularLayoutMap(target, now)
    map[documentId] = { layout: kind, updatedAt: now }
    writeRegularLayoutMap(target, map)
  } catch {
    // Storage may be unavailable; the choice just won't persist.
  }
}

export function loadNodeSpacingFromStorage(storage?: StorageLike | null): number {
  const target = resolveStorage(storage)
  if (!target) return DEFAULT_NODE_SPACING
  try {
    const stored = target.getItem(NODE_SPACING_KEY)
    if (stored !== null) return clampNodeSpacing(Number(stored))
  } catch {
    // Storage may be unavailable; fall back to the default spacing.
  }
  return DEFAULT_NODE_SPACING
}

export function saveNodeSpacingToStorage(value: number, storage?: StorageLike | null): void {
  const target = resolveStorage(storage)
  if (!target) return
  try {
    target.setItem(NODE_SPACING_KEY, String(clampNodeSpacing(value)))
  } catch {
    // Storage may be unavailable; the choice just won't persist.
  }
}

/**
 * Initializes standalone preferences from `localStorage` (or an exported HTML view snapshot)
 * while keeping embedded-mode preferences isolated at the app defaults.
 */
export function createInitialLayoutPreferenceState(
  exportedView?: { layout: LayoutKind | string; isFlow: boolean; documentId?: string } | null,
  storage?: StorageLike | null,
  now: number = Date.now(),
): LayoutPreferenceState {
  const exportedLayout = exportedView ? normalizeLayoutKind(exportedView.layout) : undefined
  const standalone: LayoutPreferences = {
    regularLayout:
      exportedView && !exportedView.isFlow && exportedLayout
        ? exportedLayout
        : (exportedView
            ? loadRegularLayoutForDocument(exportedView.documentId, storage, { now, touch: false })
            : undefined) ?? DEFAULT_REGULAR_LAYOUT,
    flowLayout:
      exportedView && exportedView.isFlow && exportedLayout
        ? exportedLayout
        : loadLayoutFromStorage(FLOW_LAYOUT_KEY, DEFAULT_FLOW_LAYOUT, storage),
    nodeSpacing: loadNodeSpacingFromStorage(storage),
  }
  return {
    standalone,
    embed: defaultLayoutPreferences(),
  }
}

export function activeLayoutPreferences(state: LayoutPreferenceState, embed: boolean): LayoutPreferences {
  return embed ? state.embed : state.standalone
}

export function updateLayoutPreference(
  state: LayoutPreferenceState,
  params: { embed: boolean; isFlow: boolean; layout: LayoutKind; documentId?: string },
  storage?: StorageLike | null,
  now: number = Date.now(),
): LayoutPreferenceState {
  if (params.embed) {
    return {
      ...state,
      embed: params.isFlow
        ? { ...state.embed, flowLayout: params.layout }
        : { ...state.embed, regularLayout: params.layout },
    }
  }
  if (params.isFlow) {
    saveLayoutToStorage(FLOW_LAYOUT_KEY, params.layout, storage)
  } else {
    saveRegularLayoutForDocument(params.documentId, params.layout, storage, now)
  }
  return {
    ...state,
    standalone: params.isFlow
      ? { ...state.standalone, flowLayout: params.layout }
      : { ...state.standalone, regularLayout: params.layout },
  }
}

export function updateNodeSpacingPreference(
  state: LayoutPreferenceState,
  params: { embed: boolean; value: number },
  storage?: StorageLike | null,
): LayoutPreferenceState {
  const next = clampNodeSpacing(params.value)
  if (params.embed) {
    return {
      ...state,
      embed: { ...state.embed, nodeSpacing: next },
    }
  }
  saveNodeSpacingToStorage(next, storage)
  return {
    ...state,
    standalone: { ...state.standalone, nodeSpacing: next },
  }
}

/**
 * Applies layout defaults when loading a diagram.
 * In embedded mode, resets both layout slots and `nodeSpacing` to app defaults first,
 * then applies `layout` (if provided) without writing to `localStorage`.
 * In standalone mode, resolves regular layout from per-document `localStorage` (refreshing
 * its sliding TTL on hit), falling back to `params.layout` (when not in flow view) and then
 * `DEFAULT_REGULAR_LAYOUT`, without writing YAML defaults to `localStorage`.
 */
export function applyLoadedLayoutPreferences(
  state: LayoutPreferenceState,
  params: { embed: boolean; isFlow: boolean; layout?: LayoutKind; documentId?: string },
  storage?: StorageLike | null,
  now: number = Date.now(),
): LayoutPreferenceState {
  if (params.embed) {
    const nextEmbed = defaultLayoutPreferences()
    if (params.layout) {
      if (params.isFlow) {
        nextEmbed.flowLayout = params.layout
      } else {
        nextEmbed.regularLayout = params.layout
      }
    }
    return {
      ...state,
      embed: nextEmbed,
    }
  }

  const storedRegular = loadRegularLayoutForDocument(params.documentId, storage, { now })
  const nextRegularLayout =
    storedRegular ?? (!params.isFlow && params.layout ? params.layout : DEFAULT_REGULAR_LAYOUT)

  let nextFlowLayout = state.standalone.flowLayout
  if (params.isFlow && params.layout) {
    saveLayoutToStorage(FLOW_LAYOUT_KEY, params.layout, storage)
    nextFlowLayout = params.layout
  }

  return {
    ...state,
    standalone: {
      ...state.standalone,
      regularLayout: nextRegularLayout,
      flowLayout: nextFlowLayout,
    },
  }
}
