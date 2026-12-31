import { describe, expect, it } from 'vitest'
import { parseArchitecture } from './parse'
import {
  buildFileUrlSearch,
  fetchServerFiles,
  getServerFileParam,
  hasServerHint,
  reconcileHotReloadViewState,
  sortDiagramFiles,
} from './serverClient'

describe('serverClient URL helpers', () => {
  it('parses and updates ?file= while clearing ?url=', () => {
    expect(getServerFileParam('?file=sub/arch.yaml')).toBe('sub/arch.yaml')
    expect(getServerFileParam('?file=')).toBeNull()
    expect(getServerFileParam('')).toBeNull()

    expect(buildFileUrlSearch('?url=https://example.com/a.yaml&foo=1', 'nested/b.yaml')).toBe(
      '?foo=1&file=nested%2Fb.yaml',
    )
    expect(buildFileUrlSearch('?file=nested%2Fb.yaml&foo=1', null)).toBe('?foo=1')
    expect(buildFileUrlSearch('?file=a.yaml', null)).toBe('')
  })

  it('detects server meta hint safely in node and DOM-like objects', () => {
    expect(hasServerHint(null)).toBe(false)
    expect(hasServerHint({ querySelector: () => ({}) as Element })).toBe(true)
    expect(hasServerHint({ querySelector: () => null })).toBe(false)
  })
})

describe('reconcileHotReloadViewState', () => {
  const yaml = `
schemaVersion: "2.0"
document:
  name: Test
perspectives:
  - id: default
    name: Default
    default: true
    groups:
      - id: g1
        name: Group 1
        members: [c1]
components:
  - id: c1
    name: Service A
    type: service
  - id: c2
    name: Service B
    type: service
connections:
  - id: conn1
    from: c1
    to: c2
flows:
  - id: f1
    name: Main Flow
    steps:
      - connection: conn1
`

  it('preserves existing IDs and drops removed ones across hot reload', () => {
    const parsed = parseArchitecture(yaml)
    expect(parsed.architecture).not.toBeNull()
    const arch = parsed.architecture!

    const kept = reconcileHotReloadViewState(arch, {
      perspectiveId: 'default',
      flowId: 'f1',
      stepIndex: 5,
      collapsed: new Set(['g1', 'removed-group']),
      selection: { type: 'entity', id: 'c1' },
      multiSelection: new Set(['c1', 'g1', 'removed-component']),
    })

    expect(kept.perspectiveId).toBe('default')
    expect(kept.flowId).toBe('f1')
    expect(kept.stepIndex).toBe(0)
    expect([...kept.collapsed]).toEqual(['g1'])
    expect(kept.selection).toEqual({ type: 'entity', id: 'c1' })
    expect([...kept.multiSelection]).toEqual(['c1', 'g1'])

    const pruned = reconcileHotReloadViewState(arch, {
      perspectiveId: 'missing-perspective',
      flowId: 'missing-flow',
      stepIndex: 2,
      collapsed: new Set(['removed-group']),
      selection: { type: 'entity', id: 'removed-component' },
      multiSelection: new Set(['removed-component']),
    })

    expect(pruned.perspectiveId).toBeUndefined()
    expect(pruned.preFlowPerspectiveId).toBeUndefined()
    expect(pruned.flowId).toBe('')
    expect(pruned.stepIndex).toBe(0)
    expect([...pruned.collapsed]).toEqual([])
    expect(pruned.selection).toBeNull()
    expect([...pruned.multiSelection]).toEqual([])
  })

  it('clamps disallowed perspectives for restricted flows on hot reload while preserving Ungrouped', () => {
    const restrictedArch = parseArchitecture(`schemaVersion: "2.0"
document:
  id: d
  name: D
perspectives:
  - id: logical
    name: Logical
    default: true
  - id: ops
    name: Ops
components:
  - id: c1
    name: C1
  - id: c2
    name: C2
connections:
  - id: conn1
    from: c1
    to: c2
flows:
  - id: f1
    name: Main Flow
    perspectives: [logical]
    steps:
      - connection: conn1
`).architecture!

    const clamped = reconcileHotReloadViewState(restrictedArch, {
      perspectiveId: 'ops',
      preFlowPerspectiveId: 'ops',
      flowId: 'f1',
      stepIndex: 0,
      collapsed: new Set(),
      selection: null,
      multiSelection: new Set(),
    })
    expect(clamped.perspectiveId).toBe('logical')
    expect(clamped.preFlowPerspectiveId).toBe('ops')

    const ungrouped = reconcileHotReloadViewState(restrictedArch, {
      perspectiveId: '',
      preFlowPerspectiveId: 'removed-perspective',
      flowId: 'f1',
      stepIndex: 0,
      collapsed: new Set(),
      selection: null,
      multiSelection: new Set(),
    })
    expect(ungrouped.perspectiveId).toBe('')
    expect(ungrouped.preFlowPerspectiveId).toBeUndefined()
  })
})

describe('sortDiagramFiles', () => {
  it('places files in each directory before folders and sorts both alphabetically', () => {
    expect(
      sortDiagramFiles(['beta/a.yaml', 'alpha/sub/c.yaml', 'alpha/b.yaml', 'z.yaml', 'a.yaml']),
    ).toEqual(['a.yaml', 'z.yaml', 'alpha/b.yaml', 'alpha/sub/c.yaml', 'beta/a.yaml'])
  })

  it('sorts files returned by fetchServerFiles', async () => {
    const mockFetch = (async () =>
      new Response(JSON.stringify({ files: ['dir/a.yaml', 'root.yaml'] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })) as unknown as typeof fetch

    await expect(fetchServerFiles(undefined, mockFetch)).resolves.toEqual(['root.yaml', 'dir/a.yaml'])
  })
})
