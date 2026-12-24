import { describe, expect, it } from 'vitest'
import {
  boxesForCollapse,
  boxesForExpand,
  boxesFromCollapseSnapshot,
  captureCollapseSnapshot,
  collapseExpandKind,
  computeSubtreeLayout,
  isCollapseSnapshotCompatible,
  newlyCollapsedIds,
  newlyExpandedIds,
  outermostExpandedIds,
  subgraphForGroup,
  type CollapseGeometryCache,
} from './collapseGeometry'
import type { Graph } from './graph'
import { COLLAPSED_SIZE } from './layout'

const prevNodes = [
  {
    id: 'outer',
    type: 'container',
    position: { x: 100, y: 50 },
    width: 400,
    height: 300,
    data: { collapsed: false },
  },
  {
    id: 'inner',
    type: 'container',
    parentId: 'outer',
    position: { x: 20, y: 45 },
    width: 250,
    height: 150,
    data: { collapsed: false },
  },
  {
    id: 'comp',
    type: 'component',
    parentId: 'inner',
    position: { x: 15, y: 45 },
    width: 196,
    height: 64,
  },
  {
    id: 'sibling',
    type: 'component',
    position: { x: 600, y: 80 },
    width: 196,
    height: 64,
  },
]

describe('collapseExpandKind', () => {
  it('classifies pure collapse, expand, mixed, and none', () => {
    expect(collapseExpandKind(new Set(), new Set(['a']))).toBe('collapse')
    expect(collapseExpandKind(new Set(['a', 'b']), new Set(['a']))).toBe('expand')
    expect(collapseExpandKind(new Set(['a']), new Set(['b']))).toBe('mixed')
    expect(collapseExpandKind(new Set(['a']), new Set(['a']))).toBe('none')
  })

  it('lists newly collapsed and expanded ids', () => {
    expect(newlyCollapsedIds(new Set(['a']), new Set(['a', 'b']))).toEqual(['b'])
    expect(newlyExpandedIds(new Set(['a', 'b']), new Set(['a']))).toEqual(['b'])
  })
})

describe('captureCollapseSnapshot', () => {
  it('stores the group size and parent-relative descendant boxes, including nested collapse flags', () => {
    const withCollapsedInner = [
      prevNodes[0],
      {
        id: 'inner',
        type: 'container',
        parentId: 'outer',
        position: { x: 20, y: 45 },
        width: 228,
        height: 72,
        data: { collapsed: true },
      },
      prevNodes[3],
    ]
    const snap = captureCollapseSnapshot('outer', withCollapsedInner)
    expect(snap).toMatchObject({ width: 400, height: 300 })
    expect([...snap!.descendants.keys()].sort()).toEqual(['inner'])
    expect(snap!.descendants.get('inner')).toEqual({
      x: 20,
      y: 45,
      width: 228,
      height: 72,
      parentId: 'outer',
    })
    expect([...snap!.collapsedDescendants]).toEqual(['inner'])
  })

  it('captures the full expanded subtree under the group', () => {
    const snap = captureCollapseSnapshot('outer', prevNodes)
    expect(snap!.descendants.get('inner')).toMatchObject({ x: 20, y: 45, width: 250, height: 150, parentId: 'outer' })
    expect(snap!.descendants.get('comp')).toMatchObject({ x: 15, y: 45, parentId: 'inner' })
    expect(snap!.descendants.has('sibling')).toBe(false)
    expect(snap!.collapsedDescendants.size).toBe(0)
  })
})

describe('isCollapseSnapshotCompatible', () => {
  const expandedGraph: Graph = {
    nodes: [
      { id: 'outer', kind: 'group', collapsed: false },
      { id: 'inner', kind: 'group', parentId: 'outer', collapsed: false },
      { id: 'comp', kind: 'component', parentId: 'inner', componentId: 'comp' },
      { id: 'sibling', kind: 'component', componentId: 'sibling' },
    ],
    edges: [],
  }

  it('accepts a matching snapshot and rejects nested collapse mismatches', () => {
    const snap = captureCollapseSnapshot('outer', prevNodes)!
    expect(isCollapseSnapshotCompatible(snap, 'outer', expandedGraph)).toBe(true)

    const withInnerCollapsed: Graph = {
      nodes: [
        { id: 'outer', kind: 'group', collapsed: false },
        { id: 'inner', kind: 'group', parentId: 'outer', collapsed: true },
        { id: 'sibling', kind: 'component', componentId: 'sibling' },
      ],
      edges: [],
    }
    expect(isCollapseSnapshotCompatible(snap, 'outer', withInnerCollapsed)).toBe(false)
  })
})

describe('outermostExpandedIds', () => {
  it('keeps only expanding groups that are not under another expanding group', () => {
    const nodes = [
      { id: 'outer', parentId: undefined },
      { id: 'inner', parentId: 'outer' },
      { id: 'other', parentId: undefined },
    ]
    expect(outermostExpandedIds(['outer', 'inner', 'other'], nodes).sort()).toEqual(['other', 'outer'])
  })
})

describe('boxesForCollapse', () => {
  it('snaps collapsed groups to COLLAPSED_SIZE, keeps siblings, and stores a snapshot', () => {
    const cache: CollapseGeometryCache = new Map()
    const graphNodes = [
      { id: 'outer', kind: 'group' as const, collapsed: true, memberCount: 1 },
      { id: 'sibling', kind: 'component' as const, componentId: 'sibling' },
    ]
    const boxes = boxesForCollapse({
      graphNodes,
      prevNodes,
      newlyCollapsed: ['outer'],
      cache,
    })
    expect(boxes.get('outer')).toEqual({ x: 100, y: 50, ...COLLAPSED_SIZE })
    expect(boxes.get('sibling')).toEqual({ x: 600, y: 80, width: 196, height: 64 })
    expect(boxes.has('inner')).toBe(false)
    expect(cache.get('outer')?.descendants.has('comp')).toBe(true)
  })
})

describe('boxesFromCollapseSnapshot', () => {
  it('restores the group at the current top-left with cached descendant geometry', () => {
    const snap = captureCollapseSnapshot('outer', prevNodes)!
    const boxes = boxesFromCollapseSnapshot('outer', snap, { x: 180, y: 90 })
    expect(boxes.get('outer')).toEqual({ x: 180, y: 90, width: 400, height: 300 })
    expect(boxes.get('inner')).toEqual({ x: 20, y: 45, width: 250, height: 150 })
    expect(boxes.get('comp')).toEqual({ x: 15, y: 45, width: 196, height: 64 })
  })
})

describe('subgraphForGroup', () => {
  it('roots the group and keeps only edges fully inside the subtree', () => {
    const graph: Graph = {
      nodes: [
        { id: 'outer', kind: 'group', parentId: 'rootish', collapsed: false },
        { id: 'inner', kind: 'group', parentId: 'outer', collapsed: false },
        { id: 'comp', kind: 'component', parentId: 'inner', componentId: 'comp' },
        { id: 'sibling', kind: 'component', componentId: 'sibling' },
      ],
      edges: [
        { id: 'e1', source: 'comp', target: 'inner', connectionIds: ['c1'] },
        { id: 'e2', source: 'comp', target: 'sibling', connectionIds: ['c2'] },
      ],
    }
    const sub = subgraphForGroup(graph, 'outer')!
    expect(sub.nodes.map((n) => n.id).sort()).toEqual(['comp', 'inner', 'outer'])
    expect(sub.nodes.find((n) => n.id === 'outer')?.parentId).toBeUndefined()
    expect(sub.edges.map((e) => e.id)).toEqual(['e1'])
  })
})

describe('boxesForExpand', () => {
  it('restores a compatible cache and leaves siblings unmoved', async () => {
    const cache: CollapseGeometryCache = new Map()
    boxesForCollapse({
      graphNodes: [
        { id: 'outer', kind: 'group', collapsed: true },
        { id: 'sibling', kind: 'component', componentId: 'sibling' },
      ],
      prevNodes,
      newlyCollapsed: ['outer'],
      cache,
    })
    const collapsedPrev = [
      {
        id: 'outer',
        type: 'container',
        position: { x: 100, y: 50 },
        width: COLLAPSED_SIZE.width,
        height: COLLAPSED_SIZE.height,
        data: { collapsed: true },
      },
      prevNodes[3],
    ]
    const graph: Graph = {
      nodes: [
        { id: 'outer', kind: 'group', collapsed: false },
        { id: 'inner', kind: 'group', parentId: 'outer', collapsed: false },
        { id: 'comp', kind: 'component', parentId: 'inner', componentId: 'comp' },
        { id: 'sibling', kind: 'component', componentId: 'sibling' },
      ],
      edges: [],
    }
    const boxes = await boxesForExpand({
      graph,
      prevNodes: collapsedPrev,
      newlyExpanded: ['outer'],
      cache,
      layout: 'layered-right',
      spacing: 1,
    })
    expect(boxes.get('outer')).toEqual({ x: 100, y: 50, width: 400, height: 300 })
    expect(boxes.get('inner')).toEqual({ x: 20, y: 45, width: 250, height: 150 })
    expect(boxes.get('comp')).toEqual({ x: 15, y: 45, width: 196, height: 64 })
    expect(boxes.get('sibling')).toEqual({ x: 600, y: 80, width: 196, height: 64 })
  })

  it('cold-starts with a scoped layout when the cache mismatches nested collapse state', async () => {
    const cache: CollapseGeometryCache = new Map()
    // Snapshot while inner is expanded.
    boxesForCollapse({
      graphNodes: [
        { id: 'outer', kind: 'group', collapsed: true },
        { id: 'sibling', kind: 'component', componentId: 'sibling' },
      ],
      prevNodes,
      newlyCollapsed: ['outer'],
      cache,
    })
    // Expand outer+inner together: cache expected inner expanded with children, but wait —
    // actually cache has inner expanded. Make graph want inner collapsed to force mismatch.
    const collapsedPrev = [
      {
        id: 'outer',
        type: 'container',
        position: { x: 100, y: 50 },
        ...COLLAPSED_SIZE,
        data: { collapsed: true },
      },
      prevNodes[3],
    ]
    const graph: Graph = {
      nodes: [
        { id: 'outer', kind: 'group', collapsed: false },
        { id: 'inner', kind: 'group', parentId: 'outer', collapsed: true },
        { id: 'sibling', kind: 'component', componentId: 'sibling' },
      ],
      edges: [],
    }
    expect(isCollapseSnapshotCompatible(cache.get('outer')!, 'outer', graph)).toBe(false)
    const boxes = await boxesForExpand({
      graph,
      prevNodes: collapsedPrev,
      newlyExpanded: ['outer'],
      cache,
      layout: 'layered-right',
      spacing: 1,
    })
    expect(cache.has('outer')).toBe(false)
    expect(boxes.get('outer')?.x).toBe(100)
    expect(boxes.get('outer')?.y).toBe(50)
    expect(boxes.get('outer')!.width).toBeGreaterThan(COLLAPSED_SIZE.width)
    expect(boxes.get('inner')).toMatchObject({ ...COLLAPSED_SIZE })
    expect(boxes.get('sibling')).toEqual({ x: 600, y: 80, width: 196, height: 64 })
  })
})

describe('computeSubtreeLayout', () => {
  it('anchors the group top-left and sizes the interior without moving the origin', async () => {
    const graph: Graph = {
      nodes: [
        { id: 'g', kind: 'group', collapsed: false, label: 'G' },
        { id: 'a', kind: 'component', parentId: 'g', componentId: 'a' },
        { id: 'b', kind: 'component', parentId: 'g', componentId: 'b' },
      ],
      edges: [{ id: 'e', source: 'a', target: 'b', connectionIds: ['c'] }],
    }
    const boxes = await computeSubtreeLayout(graph, 'g', 'layered-right', 1, { x: 40, y: 60 })
    expect(boxes!.get('g')).toMatchObject({ x: 40, y: 60 })
    expect(boxes!.get('a')).toBeTruthy()
    expect(boxes!.get('b')).toBeTruthy()
  })
})
