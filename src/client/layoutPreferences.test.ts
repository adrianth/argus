import { describe, expect, it, vi } from 'vitest'
import { DEFAULT_NODE_SPACING } from './layout'
import {
  DEFAULT_FLOW_LAYOUT,
  DEFAULT_REGULAR_LAYOUT,
  FLOW_LAYOUT_KEY,
  NODE_SPACING_KEY,
  REGULAR_LAYOUT_KEY,
  activeLayoutPreferences,
  applyLoadedLayoutPreferences,
  createInitialLayoutPreferenceState,
  updateLayoutPreference,
  updateNodeSpacingPreference,
  type StorageLike,
} from './layoutPreferences'

function createMemoryStorage(initial: Record<string, string> = {}) {
  const data = new Map<string, string>(Object.entries(initial))
  const getItem = vi.fn((key: string) => data.get(key) ?? null)
  const setItem = vi.fn((key: string, value: string) => {
    data.set(key, value)
  })
  const storage: StorageLike = { getItem, setItem }
  return { storage, data, getItem, setItem }
}

describe('layoutPreferences', () => {
  it('isolates embedded mode from pre-populated localStorage values read on startup', () => {
    const { storage, setItem } = createMemoryStorage({
      [REGULAR_LAYOUT_KEY]: 'layered-right',
      [FLOW_LAYOUT_KEY]: 'force',
      [NODE_SPACING_KEY]: '1.8',
    })

    const state = createInitialLayoutPreferenceState(null, storage)

    // Standalone still receives the stored values.
    expect(activeLayoutPreferences(state, false)).toEqual({
      regularLayout: 'layered-right',
      flowLayout: 'force',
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
    const { storage, data, setItem } = createMemoryStorage({
      [REGULAR_LAYOUT_KEY]: 'force',
      [FLOW_LAYOUT_KEY]: 'radial',
      [NODE_SPACING_KEY]: '1.5',
    })

    let state = createInitialLayoutPreferenceState(null, storage)

    // Apply defaults.layout from argus:load-yaml while embedded.
    state = applyLoadedLayoutPreferences(state, { embed: true, isFlow: false, layout: 'layered-down' }, storage)
    expect(activeLayoutPreferences(state, true)).toEqual({
      regularLayout: 'layered-down',
      flowLayout: DEFAULT_FLOW_LAYOUT,
      nodeSpacing: DEFAULT_NODE_SPACING,
    })

    // Manual layout and nodeSpacing edits stay in memory only.
    state = updateLayoutPreference(state, { embed: true, isFlow: false, layout: 'layered-right' }, storage)
    state = updateLayoutPreference(state, { embed: true, isFlow: true, layout: 'force' }, storage)
    state = updateNodeSpacingPreference(state, { embed: true, value: 1.6 }, storage)

    expect(activeLayoutPreferences(state, true)).toEqual({
      regularLayout: 'layered-right',
      flowLayout: 'force',
      nodeSpacing: 1.6,
    })

    // Nothing was written to localStorage and standalone state remains untouched.
    expect(setItem).not.toHaveBeenCalled()
    expect(data.get(REGULAR_LAYOUT_KEY)).toBe('force')
    expect(data.get(FLOW_LAYOUT_KEY)).toBe('radial')
    expect(data.get(NODE_SPACING_KEY)).toBe('1.5')
  })

  it('resets regularLayout, flowLayout, and nodeSpacing on every argus:load-yaml in embedded mode', () => {
    const { storage, setItem } = createMemoryStorage({
      [REGULAR_LAYOUT_KEY]: 'force',
      [FLOW_LAYOUT_KEY]: 'radial',
      [NODE_SPACING_KEY]: '2',
    })

    let state = createInitialLayoutPreferenceState(null, storage)

    // First load with defaults.layout + user adjustments.
    state = applyLoadedLayoutPreferences(state, { embed: true, isFlow: false, layout: 'layered-right' }, storage)
    state = updateNodeSpacingPreference(state, { embed: true, value: 1.75 }, storage)
    state = updateLayoutPreference(state, { embed: true, isFlow: true, layout: 'radial' }, storage)

    // Second load with defaults.layout omitted reverts all slots to standard defaults.
    state = applyLoadedLayoutPreferences(state, { embed: true, isFlow: false, layout: undefined }, storage)
    expect(activeLayoutPreferences(state, true)).toEqual({
      regularLayout: DEFAULT_REGULAR_LAYOUT,
      flowLayout: DEFAULT_FLOW_LAYOUT,
      nodeSpacing: DEFAULT_NODE_SPACING,
    })

    // Third load with flow + defaults.layout sets only flowLayout and keeps regularLayout at default.
    state = applyLoadedLayoutPreferences(state, { embed: true, isFlow: true, layout: 'layered-right' }, storage)
    expect(activeLayoutPreferences(state, true)).toEqual({
      regularLayout: DEFAULT_REGULAR_LAYOUT,
      flowLayout: 'layered-right',
      nodeSpacing: DEFAULT_NODE_SPACING,
    })

    expect(setItem).not.toHaveBeenCalled()
  })

  it('preserves localStorage read and write behavior in standalone mode', () => {
    const { storage, data, setItem } = createMemoryStorage({
      [REGULAR_LAYOUT_KEY]: 'layered-down',
    })

    let state = createInitialLayoutPreferenceState(null, storage)
    expect(activeLayoutPreferences(state, false)).toEqual({
      regularLayout: 'layered-down',
      flowLayout: DEFAULT_FLOW_LAYOUT,
      nodeSpacing: DEFAULT_NODE_SPACING,
    })

    state = updateLayoutPreference(state, { embed: false, isFlow: false, layout: 'force' }, storage)
    expect(data.get(REGULAR_LAYOUT_KEY)).toBe('force')

    state = updateNodeSpacingPreference(state, { embed: false, value: 1.4 }, storage)
    expect(data.get(NODE_SPACING_KEY)).toBe('1.4')

    // Loading a diagram with defaults.layout writes to localStorage in standalone mode.
    state = applyLoadedLayoutPreferences(state, { embed: false, isFlow: true, layout: 'layered-right' }, storage)
    expect(data.get(FLOW_LAYOUT_KEY)).toBe('layered-right')
    expect(activeLayoutPreferences(state, false)).toEqual({
      regularLayout: 'force',
      flowLayout: 'layered-right',
      nodeSpacing: 1.4,
    })

    // Loading a diagram without defaults.layout preserves standalone preferences.
    state = applyLoadedLayoutPreferences(state, { embed: false, isFlow: false, layout: undefined }, storage)
    expect(activeLayoutPreferences(state, false)).toEqual({
      regularLayout: 'force',
      flowLayout: 'layered-right',
      nodeSpacing: 1.4,
    })
    expect(setItem).toHaveBeenCalledTimes(3)
  })

  it('respects exported HTML view layout on startup without writing to localStorage', () => {
    const { storage, setItem } = createMemoryStorage({
      [REGULAR_LAYOUT_KEY]: 'force',
      [FLOW_LAYOUT_KEY]: 'radial',
    })

    const regularExport = createInitialLayoutPreferenceState({ layout: 'layered-down', isFlow: false }, storage)
    expect(activeLayoutPreferences(regularExport, false).regularLayout).toBe('layered-down')
    expect(activeLayoutPreferences(regularExport, false).flowLayout).toBe('radial')

    const flowExport = createInitialLayoutPreferenceState({ layout: 'layered-right', isFlow: true }, storage)
    expect(activeLayoutPreferences(flowExport, false).regularLayout).toBe('force')
    expect(activeLayoutPreferences(flowExport, false).flowLayout).toBe('layered-right')
    expect(setItem).not.toHaveBeenCalled()
  })
})
