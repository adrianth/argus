import { describe, expect, it } from 'vitest'
import { clampPerspectiveForFlow, flowAllowedPerspectiveIds, type Flow } from './model'

const restrictedFlow: Flow = {
  id: 'f1',
  name: 'Flow 1',
  perspectives: ['logical', 'ops'],
  steps: [],
  sources: [],
  artifacts: [],
}

const emptyFlow: Flow = {
  id: 'f2',
  name: 'Flow 2',
  perspectives: [],
  steps: [],
  sources: [],
  artifacts: [],
}

const unrestrictedFlow: Flow = {
  id: 'f3',
  name: 'Flow 3',
  steps: [],
  sources: [],
  artifacts: [],
}

describe('flowAllowedPerspectiveIds', () => {
  it('returns the allowed list only when non-empty', () => {
    expect(flowAllowedPerspectiveIds(restrictedFlow)).toEqual(['logical', 'ops'])
    expect(flowAllowedPerspectiveIds(emptyFlow)).toBeUndefined()
    expect(flowAllowedPerspectiveIds(unrestrictedFlow)).toBeUndefined()
    expect(flowAllowedPerspectiveIds(undefined)).toBeUndefined()
  })
})

describe('clampPerspectiveForFlow', () => {
  it('clamps disallowed perspectives to the first allowed perspective', () => {
    expect(clampPerspectiveForFlow('deployment', restrictedFlow)).toBe('logical')
    expect(clampPerspectiveForFlow(undefined, restrictedFlow)).toBe('logical')
    expect(clampPerspectiveForFlow('', restrictedFlow)).toBe('logical')
  })

  it('keeps allowed perspectives unchanged', () => {
    expect(clampPerspectiveForFlow('ops', restrictedFlow)).toBe('ops')
    expect(clampPerspectiveForFlow('logical', restrictedFlow)).toBe('logical')
  })

  it('preserves Ungrouped only when allowUngrouped is true', () => {
    expect(clampPerspectiveForFlow('', restrictedFlow, { allowUngrouped: true })).toBe('')
    expect(clampPerspectiveForFlow('', restrictedFlow, { allowUngrouped: false })).toBe('logical')
  })

  it('does not clamp when the flow is unrestricted or empty', () => {
    expect(clampPerspectiveForFlow('deployment', emptyFlow)).toBe('deployment')
    expect(clampPerspectiveForFlow('', unrestrictedFlow)).toBe('')
    expect(clampPerspectiveForFlow('deployment', undefined)).toBe('deployment')
  })
})
