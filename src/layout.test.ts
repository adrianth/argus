import { describe, expect, it } from 'vitest'
import type { GEdge, GNode } from './graph'
import { CONTAINER_PADDING, GRID_SIZE, LAYOUTS, computeLayout, containerTopPadding, snapToGrid } from './layout'

function sampleGraph(): { nodes: GNode[]; edges: GEdge[] } {
  const nodes: GNode[] = [
    { id: 'outer', kind: 'group', label: 'Outer Group', memberCount: 3, depth: 0 },
    { id: 'inner', kind: 'group', label: 'Inner Group', parentId: 'outer', memberCount: 2, depth: 1 },
    { id: 'comp-a', kind: 'component', parentId: 'inner' },
    { id: 'comp-b', kind: 'component', parentId: 'inner' },
    { id: 'comp-c', kind: 'component', parentId: 'outer' },
    { id: 'standalone', kind: 'component' },
    { id: 'collapsed-group', kind: 'group', label: 'Collapsed', collapsed: true, memberCount: 2, depth: 0 },
  ]
  const edges: GEdge[] = [
    { id: 'e1', source: 'standalone', target: 'comp-a', connectionIds: ['c1'] },
    { id: 'e2', source: 'comp-a', target: 'comp-b', connectionIds: ['c2'] },
    { id: 'e3', source: 'comp-b', target: 'comp-c', connectionIds: ['c3'] },
    { id: 'e4', source: 'comp-c', target: 'collapsed-group', connectionIds: ['c4'] },
  ]
  return { nodes, edges }
}

describe('snapToGrid', () => {
  it('rounds positive, negative, and near-zero values to grid marks without -0', () => {
    expect(snapToGrid(0)).toBe(0)
    expect(Object.is(snapToGrid(-0.1), 0)).toBe(true)
    expect(snapToGrid(7)).toBe(0)
    expect(snapToGrid(8)).toBe(15)
    expect(snapToGrid(50)).toBe(45)
    expect(snapToGrid(-23)).toBe(-30)
  })
})

describe('computeLayout grid alignment', () => {
  for (const { id: layoutKind } of LAYOUTS) {
    it(`places all nodes and nested groups on ${GRID_SIZE}px grid marks for "${layoutKind}"`, async () => {
      const { nodes, edges } = sampleGraph()
      const boxes = await computeLayout(nodes, edges, layoutKind)

      expect(boxes.size).toBe(nodes.length)
      for (const n of nodes) {
        const box = boxes.get(n.id)!
        expect(box.x % GRID_SIZE).toBe(0)
        expect(box.y % GRID_SIZE).toBe(0)
      }

      // Every child must stay within its parent container's bounds and clear its padding.
      for (const n of nodes) {
        if (!n.parentId) continue
        const child = boxes.get(n.id)!
        const parent = boxes.get(n.parentId)!
        expect(child.x).toBeGreaterThanOrEqual(CONTAINER_PADDING.left)
        expect(child.y).toBeGreaterThanOrEqual(CONTAINER_PADDING.top)
        expect(child.x + child.width).toBeLessThanOrEqual(parent.width - CONTAINER_PADDING.right)
        expect(child.y + child.height).toBeLessThanOrEqual(parent.height - CONTAINER_PADDING.bottom)
      }
    })
  }

  it('keeps containerTopPadding aligned to the grid', () => {
    expect(containerTopPadding('Short', 300, 2) % GRID_SIZE).toBe(0)
    expect(containerTopPadding('Very Long Container Title That Wraps', 100, 10) % GRID_SIZE).toBe(0)
  })
})
