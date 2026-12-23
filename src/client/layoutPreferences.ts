import { DEFAULT_NODE_SPACING, LAYOUTS, clampNodeSpacing, type LayoutKind } from './layout'

// Flow view and regular view remember their layouts separately in standalone mode.
export const REGULAR_LAYOUT_KEY = 'argus.layout.regular'
export const FLOW_LAYOUT_KEY = 'argus.layout.flow'
export const NODE_SPACING_KEY = 'argus.nodeSpacing'

export const DEFAULT_REGULAR_LAYOUT: LayoutKind = 'stress'
export const DEFAULT_FLOW_LAYOUT: LayoutKind = 'layered-down'

export interface StorageLike {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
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
    if (LAYOUTS.some((l) => l.id === stored)) return stored as LayoutKind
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
  exportedView?: { layout: LayoutKind; isFlow: boolean } | null,
  storage?: StorageLike | null,
): LayoutPreferenceState {
  const standalone: LayoutPreferences = {
    regularLayout:
      exportedView && !exportedView.isFlow
        ? exportedView.layout
        : loadLayoutFromStorage(REGULAR_LAYOUT_KEY, DEFAULT_REGULAR_LAYOUT, storage),
    flowLayout:
      exportedView && exportedView.isFlow
        ? exportedView.layout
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
  params: { embed: boolean; isFlow: boolean; layout: LayoutKind },
  storage?: StorageLike | null,
): LayoutPreferenceState {
  if (params.embed) {
    return {
      ...state,
      embed: params.isFlow
        ? { ...state.embed, flowLayout: params.layout }
        : { ...state.embed, regularLayout: params.layout },
    }
  }
  saveLayoutToStorage(params.isFlow ? FLOW_LAYOUT_KEY : REGULAR_LAYOUT_KEY, params.layout, storage)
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
 * In standalone mode, preserves existing `localStorage` persistence behavior.
 */
export function applyLoadedLayoutPreferences(
  state: LayoutPreferenceState,
  params: { embed: boolean; isFlow: boolean; layout?: LayoutKind },
  storage?: StorageLike | null,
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

  if (!params.layout) return state

  saveLayoutToStorage(params.isFlow ? FLOW_LAYOUT_KEY : REGULAR_LAYOUT_KEY, params.layout, storage)
  return {
    ...state,
    standalone: params.isFlow
      ? { ...state.standalone, flowLayout: params.layout }
      : { ...state.standalone, regularLayout: params.layout },
  }
}
