import { describe, expect, it, vi } from 'vitest'
import { DEFAULT_NODE_SPACING } from './layout'
import {
  DEFAULT_FLOW_LAYOUT,
  DEFAULT_REGULAR_LAYOUT,
  FLOW_LAYOUT_KEY,
  NODE_SPACING_KEY,
  REGULAR_LAYOUT_BY_DOCUMENT_KEY,
  REGULAR_LAYOUT_TTL_MS,
  activeLayoutPreferences,
  applyLoadedLayoutPreferences,
  createInitialLayoutPreferenceState,
  loadRegularLayoutForDocument,
  saveRegularLayoutForDocument,
  updateLayoutPreference,
  updateNodeSpacingPreference,
  type StorageLike,
} from './layoutPreferences'

const BASE_NOW = 1_700_000_000_000

function createMemoryStorage(initial: Record<string, string> = {}) {
  const data = new Map<string, string>(Object.entries(initial))
  const getItem = vi.fn((key: string) => data.get(key) ?? null)
  const setItem = vi.fn((key: string, value: string) => {
    data.set(key, value)
  })
  const removeItem = vi.fn((key: string) => {
    data.delete(key)
  })
  const storage: StorageLike = { getItem, setItem, removeItem }
  return { storage, data, getItem, setItem, removeItem }
}

function readStoredRegularMap(data: Map<string, string>): Record<string, { layout: string; updatedAt: number }> {
  const raw = data.get(REGULAR_LAYOUT_BY_DOCUMENT_KEY)
  return raw ? (JSON.parse(raw) as Record<string, { layout: string; updatedAt: number }>) : {}
}

describe('layoutPreferences', () => {
  it('isolates embedded mode from pre-populated localStorage values read on startup', () => {
    const { storage, setItem } = createMemoryStorage({
      [REGULAR_LAYOUT_BY_DOCUMENT_KEY]: JSON.stringify({
        'doc-a': { layout: 'layered-right', updatedAt: BASE_NOW },
      }),
      [FLOW_LAYOUT_KEY]: 'force',
      [NODE_SPACING_KEY]: '1.8',
    })

    const state = createInitialLayoutPreferenceState(null, storage, BASE_NOW)

    // Standalone starts at DEFAULT_REGULAR_LAYOUT before any document is loaded,
    // while keeping global flowLayout (normalizing legacy 'force' to 'stress+layered-down') and nodeSpacing.
    expect(activeLayoutPreferences(state, false)).toEqual({
      regularLayout: DEFAULT_REGULAR_LAYOUT,
      flowLayout: 'stress+layered-down',
      nodeSpacing: 1.8,
    })

    // Switching to embedded mode ignores localStorage completely.
    expect(activeLayoutPreferences(state, true)).toEqual({
      regularLayout: DEFAULT_REGULAR_LAYOUT,
      flowLayout: DEFAULT_FLOW_LAYOUT,
      nodeSpacing: DEFAULT_NODE_SPACING,
    })
    expect(setItem).not.toHaveBeenCalled()
  })

  it('does not write to localStorage in embedded mode for defaults.layout, manual layout changes, or nodeSpacing changes', () => {
    const initialByDoc = JSON.stringify({
      'doc-a': { layout: 'force', updatedAt: BASE_NOW },
    })
    const { storage, data, setItem } = createMemoryStorage({
      [REGULAR_LAYOUT_BY_DOCUMENT_KEY]: initialByDoc,
      [FLOW_LAYOUT_KEY]: 'radial',
      [NODE_SPACING_KEY]: '1.5',
    })

    let state = createInitialLayoutPreferenceState(null, storage, BASE_NOW)

    // Apply defaults.layout from argus:load-yaml while embedded.
    state = applyLoadedLayoutPreferences(
      state,
      { embed: true, isFlow: false, layout: 'layered-down', documentId: 'doc-a' },
      storage,
      BASE_NOW,
    )
    expect(activeLayoutPreferences(state, true)).toEqual({
      regularLayout: 'layered-down',
      flowLayout: DEFAULT_FLOW_LAYOUT,
      nodeSpacing: DEFAULT_NODE_SPACING,
    })

    // Manual layout and nodeSpacing edits stay in memory only.
    state = updateLayoutPreference(
      state,
      { embed: true, isFlow: false, layout: 'layered-right', documentId: 'doc-a' },
      storage,
      BASE_NOW,
    )
    state = updateLayoutPreference(
      state,
      { embed: true, isFlow: true, layout: 'grid+grid', documentId: 'doc-a' },
      storage,
      BASE_NOW,
    )
    state = updateNodeSpacingPreference(state, { embed: true, value: 1.6 }, storage)

    expect(activeLayoutPreferences(state, true)).toEqual({
      regularLayout: 'layered-right',
      flowLayout: 'grid+grid',
      nodeSpacing: 1.6,
    })

    // Nothing was written to localStorage and standalone state remains untouched.
    expect(setItem).not.toHaveBeenCalled()
    expect(data.get(REGULAR_LAYOUT_BY_DOCUMENT_KEY)).toBe(initialByDoc)
    expect(data.get(FLOW_LAYOUT_KEY)).toBe('radial')
    expect(data.get(NODE_SPACING_KEY)).toBe('1.5')
  })

  it('resets regularLayout, flowLayout, and nodeSpacing on every argus:load-yaml in embedded mode', () => {
    const { storage, setItem } = createMemoryStorage({
      [REGULAR_LAYOUT_BY_DOCUMENT_KEY]: JSON.stringify({
        'doc-a': { layout: 'force', updatedAt: BASE_NOW },
      }),
      [FLOW_LAYOUT_KEY]: 'radial',
      [NODE_SPACING_KEY]: '2',
    })

    let state = createInitialLayoutPreferenceState(null, storage, BASE_NOW)

    // First load with defaults.layout + user adjustments.
    state = applyLoadedLayoutPreferences(
      state,
      { embed: true, isFlow: false, layout: 'layered-right', documentId: 'doc-a' },
      storage,
      BASE_NOW,
    )
    state = updateNodeSpacingPreference(state, { embed: true, value: 1.75 }, storage)
    state = updateLayoutPreference(
      state,
      { embed: true, isFlow: true, layout: 'radial+grid', documentId: 'doc-a' },
      storage,
      BASE_NOW,
    )

    // Second load with defaults.layout omitted reverts all slots to standard defaults.
    state = applyLoadedLayoutPreferences(
      state,
      { embed: true, isFlow: false, layout: undefined, documentId: 'doc-a' },
      storage,
      BASE_NOW,
    )
    expect(activeLayoutPreferences(state, true)).toEqual({
      regularLayout: DEFAULT_REGULAR_LAYOUT,
      flowLayout: DEFAULT_FLOW_LAYOUT,
      nodeSpacing: DEFAULT_NODE_SPACING,
    })

    // Third load with flow + defaults.layout sets only flowLayout and keeps regularLayout at default.
    state = applyLoadedLayoutPreferences(
      state,
      { embed: true, isFlow: true, layout: 'layered-right', documentId: 'doc-a' },
      storage,
      BASE_NOW,
    )
    expect(activeLayoutPreferences(state, true)).toEqual({
      regularLayout: DEFAULT_REGULAR_LAYOUT,
      flowLayout: 'layered-right',
      nodeSpacing: DEFAULT_NODE_SPACING,
    })

    expect(setItem).not.toHaveBeenCalled()
  })

  it('persists regular layout per document ID and resolves saved > defaults.layout > app default', () => {
    const { storage, data, setItem } = createMemoryStorage({
      // Legacy global key must be ignored.
      'argus.layout.regular': 'layered-right',
    })

    let state = createInitialLayoutPreferenceState(null, storage, BASE_NOW)

    // Loading doc-a with YAML defaults.layout uses it without writing to localStorage.
    state = applyLoadedLayoutPreferences(
      state,
      { embed: false, isFlow: false, layout: 'layered-down', documentId: 'doc-a' },
      storage,
      BASE_NOW,
    )
    expect(activeLayoutPreferences(state, false).regularLayout).toBe('layered-down')
    expect(setItem).not.toHaveBeenCalled()

    // User explicitly changes doc-a layout -> persisted under doc-a.
    state = updateLayoutPreference(
      state,
      { embed: false, isFlow: false, layout: 'grid+grid', documentId: 'doc-a' },
      storage,
      BASE_NOW + 1000,
    )
    expect(readStoredRegularMap(data)).toEqual({
      'doc-a': { layout: 'grid+grid', updatedAt: BASE_NOW + 1000 },
    })

    // Loading doc-b (unvisited, no defaults.layout) falls back to DEFAULT_REGULAR_LAYOUT, not doc-a's layout.
    state = applyLoadedLayoutPreferences(
      state,
      { embed: false, isFlow: false, layout: undefined, documentId: 'doc-b' },
      storage,
      BASE_NOW + 2000,
    )
    expect(activeLayoutPreferences(state, false).regularLayout).toBe(DEFAULT_REGULAR_LAYOUT)

    // Re-opening doc-a with a YAML defaults.layout prefers the user's saved layout over defaults.layout.
    state = applyLoadedLayoutPreferences(
      state,
      { embed: false, isFlow: false, layout: 'layered-down', documentId: 'doc-a' },
      storage,
      BASE_NOW + 3000,
    )
    expect(activeLayoutPreferences(state, false).regularLayout).toBe('grid+grid')

    // Flow layout and nodeSpacing remain global.
    state = updateNodeSpacingPreference(state, { embed: false, value: 1.4 }, storage)
    expect(data.get(NODE_SPACING_KEY)).toBe('1.4')

    state = applyLoadedLayoutPreferences(
      state,
      { embed: false, isFlow: true, layout: 'layered-right', documentId: 'doc-b' },
      storage,
      BASE_NOW + 4000,
    )
    expect(data.get(FLOW_LAYOUT_KEY)).toBe('layered-right')
    expect(activeLayoutPreferences(state, false)).toEqual({
      regularLayout: DEFAULT_REGULAR_LAYOUT,
      flowLayout: 'layered-right',
      nodeSpacing: 1.4,
    })
  })

  it('skips localStorage persistence when documentId is missing', () => {
    const { storage, data, setItem } = createMemoryStorage()
    let state = createInitialLayoutPreferenceState(null, storage, BASE_NOW)

    state = applyLoadedLayoutPreferences(
      state,
      { embed: false, isFlow: false, layout: 'layered-down', documentId: undefined },
      storage,
      BASE_NOW,
    )
    expect(activeLayoutPreferences(state, false).regularLayout).toBe('layered-down')

    state = updateLayoutPreference(
      state,
      { embed: false, isFlow: false, layout: 'radial+grid', documentId: undefined },
      storage,
      BASE_NOW,
    )
    expect(activeLayoutPreferences(state, false).regularLayout).toBe('radial+grid')
    expect(setItem).not.toHaveBeenCalled()
    expect(data.has(REGULAR_LAYOUT_BY_DOCUMENT_KEY)).toBe(false)
  })

  it('applies a 30-day sliding TTL and prunes expired entries on read and write', () => {
    const { storage, data, removeItem } = createMemoryStorage()

    saveRegularLayoutForDocument('doc-active', 'grid+grid', storage, BASE_NOW)
    saveRegularLayoutForDocument('doc-stale', 'layered-right', storage, BASE_NOW)

    // 20 days later, open doc-active -> hits and refreshes its timestamp (sliding TTL).
    const day20 = BASE_NOW + 20 * 24 * 60 * 60 * 1000
    expect(loadRegularLayoutForDocument('doc-active', storage, { now: day20 })).toBe('grid+grid')
    expect(readStoredRegularMap(data)['doc-active'].updatedAt).toBe(day20)

    // 30 days after BASE_NOW (10 days after day20): doc-stale expires and is pruned, doc-active survives.
    const day30 = BASE_NOW + REGULAR_LAYOUT_TTL_MS
    expect(loadRegularLayoutForDocument('doc-stale', storage, { now: day30 })).toBeUndefined()
    expect(readStoredRegularMap(data)).toEqual({
      'doc-active': { layout: 'grid+grid', updatedAt: day20 },
    })

    // 30 days - 1ms after day20: doc-active is still valid.
    const justBeforeExpiry = day20 + REGULAR_LAYOUT_TTL_MS - 1
    expect(loadRegularLayoutForDocument('doc-active', storage, { now: justBeforeExpiry, touch: false })).toBe(
      'grid+grid',
    )

    // 30 days after day20: doc-active expires and empty storage key is removed.
    const day50 = day20 + REGULAR_LAYOUT_TTL_MS
    expect(loadRegularLayoutForDocument('doc-active', storage, { now: day50 })).toBeUndefined()
    expect(removeItem).toHaveBeenCalledWith(REGULAR_LAYOUT_BY_DOCUMENT_KEY)
    expect(data.has(REGULAR_LAYOUT_BY_DOCUMENT_KEY)).toBe(false)
  })

  it('prunes expired and malformed entries on write and normalizes legacy layout aliases', () => {
    const { storage, data } = createMemoryStorage({
      [REGULAR_LAYOUT_BY_DOCUMENT_KEY]: JSON.stringify({
        'doc-legacy': { layout: 'force', updatedAt: BASE_NOW },
        'doc-expired': { layout: 'grid+grid', updatedAt: BASE_NOW - REGULAR_LAYOUT_TTL_MS },
        'doc-bad-layout': { layout: 'not-a-layout', updatedAt: BASE_NOW },
        'doc-bad-ts': { layout: 'layered-down', updatedAt: 'nope' },
      }),
    })

    saveRegularLayoutForDocument('doc-new', 'mrtree+grid', storage, BASE_NOW)

    expect(readStoredRegularMap(data)).toEqual({
      'doc-legacy': { layout: 'stress+layered-down', updatedAt: BASE_NOW },
      'doc-new': { layout: 'mrtree+grid', updatedAt: BASE_NOW },
    })
  })

  it('handles corrupted JSON in localStorage gracefully', () => {
    const { storage, data } = createMemoryStorage({
      [REGULAR_LAYOUT_BY_DOCUMENT_KEY]: '{not valid json',
    })

    expect(loadRegularLayoutForDocument('doc-a', storage, { now: BASE_NOW })).toBeUndefined()
    expect(data.has(REGULAR_LAYOUT_BY_DOCUMENT_KEY)).toBe(false)
  })

  it('respects exported HTML view layout on startup without writing to localStorage', () => {
    const { storage, setItem } = createMemoryStorage({
      [REGULAR_LAYOUT_BY_DOCUMENT_KEY]: JSON.stringify({
        'doc-export': { layout: 'force', updatedAt: BASE_NOW },
      }),
      [FLOW_LAYOUT_KEY]: 'radial',
    })

    const regularExport = createInitialLayoutPreferenceState(
      { layout: 'layered-down', isFlow: false, documentId: 'doc-export' },
      storage,
      BASE_NOW,
    )
    expect(activeLayoutPreferences(regularExport, false).regularLayout).toBe('layered-down')
    expect(activeLayoutPreferences(regularExport, false).flowLayout).toBe('radial+layered-down')

    const flowExport = createInitialLayoutPreferenceState(
      { layout: 'layered-right', isFlow: true, documentId: 'doc-export' },
      storage,
      BASE_NOW,
    )
    expect(activeLayoutPreferences(flowExport, false).regularLayout).toBe('stress+layered-down')
    expect(activeLayoutPreferences(flowExport, false).flowLayout).toBe('layered-right')
    expect(setItem).not.toHaveBeenCalled()
  })
})
