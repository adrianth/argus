import { describe, expect, it, vi } from 'vitest'
import type { GEdge, GNode } from './graph'
import {
  CONTAINER_PADDING,
  DEFAULT_NODE_SPACING,
  GRID_SIZE,
  LAYOUTS,
  MAX_NODE_SPACING,
  MIN_NODE_SPACING,
  clampNodeSpacing,
  computeLayout,
  containerTopPadding,
  snapToGrid,
} from './layout'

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
        expect(Math.abs(box.x % GRID_SIZE)).toBe(0)
        expect(Math.abs(box.y % GRID_SIZE)).toBe(0)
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

  it('does not reserve badge width when measuring expanded container titles', () => {
    // At width 226 with a chevron (memberCount > 0), available title width is 226 - 3 - 24 - 32 = 167px (159px with slack).
    // A 145px title fits on one line now that expanded containers omit the member-count badge.
    expect(containerTopPadding('Online Data Services', 226, 1, () => 145)).toBe(CONTAINER_PADDING.top)
    // A title exceeding the available width minus slack still reserves two lines, snapped up to the grid.
    expect(containerTopPadding('Online Data Services Extended', 226, 1, () => 165)).toBe(75)
    // Without a chevron (memberCount = 0), available width increases by 32px to 199px (191px with slack).
    expect(containerTopPadding('Empty Container Title', 226, 0, () => 185)).toBe(CONTAINER_PADDING.top)
  })

  it('lays out cyclic and disconnected graphs in radial without falling back to layered', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const nodes: GNode[] = [
      { id: 'a', kind: 'component' },
      { id: 'b', kind: 'component' },
      { id: 'c', kind: 'component' },
      { id: 'd', kind: 'component' },
    ]
    const edges: GEdge[] = [
      { id: 'e1', source: 'a', target: 'b', connectionIds: ['c1'] },
      { id: 'e2', source: 'b', target: 'c', connectionIds: ['c2'] },
      { id: 'e3', source: 'c', target: 'a', connectionIds: ['c3'] },
    ]
    const boxes = await computeLayout(nodes, edges, 'radial')
    expect(warn).not.toHaveBeenCalled()
    expect(boxes.size).toBe(4)
    warn.mockRestore()
  })

  it('preserves 2D spread for many wide components in radial without stacking into one column', async () => {
    const nodes: GNode[] = Array.from({ length: 16 }, (_, i) => ({
      id: `n${i}`,
      kind: 'component',
    }))
    const edges: GEdge[] = Array.from({ length: 15 }, (_, i) => ({
      id: `e${i}`,
      source: 'n0',
      target: `n${i + 1}`,
      connectionIds: [`c${i}`],
    }))
    const boxes = await computeLayout(nodes, edges, 'radial')
    const xs = new Set(nodes.map((n) => boxes.get(n.id)!.x))
    expect(xs.size).toBeGreaterThan(2)
    for (let i = 0; i < nodes.length; i++) {
      for (let j = i + 1; j < nodes.length; j++) {
        const a = boxes.get(nodes[i].id)!
        const b = boxes.get(nodes[j].id)!
        const overlaps = a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y
        expect(overlaps).toBe(false)
      }
    }
  })

  it('gives small graphs generous spacing between layers and sibling nodes in layered layouts', async () => {
    const nodes: GNode[] = [
      { id: 'group', kind: 'group', label: 'Media Processing', memberCount: 4, depth: 0 },
      { id: 'api', kind: 'component', parentId: 'group' },
      { id: 'queue', kind: 'component', parentId: 'group' },
      { id: 'worker-a', kind: 'component', parentId: 'group' },
      { id: 'worker-b', kind: 'component', parentId: 'group' },
    ]
    const edges: GEdge[] = [
      { id: 'e1', source: 'api', target: 'queue', connectionIds: ['c1'] },
      { id: 'e2', source: 'queue', target: 'worker-a', connectionIds: ['c2'] },
      { id: 'e3', source: 'queue', target: 'worker-b', connectionIds: ['c3'] },
    ]

    const down = await computeLayout(nodes, edges, 'layered-down')
    const queueDown = down.get('queue')!
    const aDown = down.get('worker-a')!
    const bDown = down.get('worker-b')!
    const verticalGap = Math.min(aDown.y, bDown.y) - (queueDown.y + queueDown.height)
    const horizontalGap = Math.max(aDown.x, bDown.x) - (Math.min(aDown.x, bDown.x) + aDown.width)
    expect(verticalGap).toBeGreaterThanOrEqual(90)
    expect(horizontalGap).toBeGreaterThanOrEqual(75)

    const right = await computeLayout(nodes, edges, 'layered-right')
    const queueRight = right.get('queue')!
    const aRight = right.get('worker-a')!
    const bRight = right.get('worker-b')!
    const layerGapX = Math.min(aRight.x, bRight.x) - (queueRight.x + queueRight.width)
    const siblingGapY = Math.max(aRight.y, bRight.y) - (Math.min(aRight.y, bRight.y) + aRight.height)
    expect(layerGapX).toBeGreaterThanOrEqual(135)
    expect(siblingGapY).toBeGreaterThanOrEqual(60)
  })

  it('gives small graphs generous spacing in radial and mrtree layouts', async () => {
    const nodes: GNode[] = [
      { id: 'api', kind: 'component' },
      { id: 'queue', kind: 'component' },
      { id: 'worker-a', kind: 'component' },
      { id: 'worker-b', kind: 'component' },
    ]
    const edges: GEdge[] = [
      { id: 'e1', source: 'api', target: 'queue', connectionIds: ['c1'] },
      { id: 'e2', source: 'queue', target: 'worker-a', connectionIds: ['c2'] },
      { id: 'e3', source: 'queue', target: 'worker-b', connectionIds: ['c3'] },
    ]

    const tree = await computeLayout(nodes, edges, 'mrtree')
    const queueTree = tree.get('queue')!
    const aTree = tree.get('worker-a')!
    const bTree = tree.get('worker-b')!
    const treeGapY = Math.min(aTree.y, bTree.y) - (queueTree.y + queueTree.height)
    const treeGapX = Math.max(aTree.x, bTree.x) - (Math.min(aTree.x, bTree.x) + aTree.width)
    expect(treeGapY).toBeGreaterThanOrEqual(90)
    expect(treeGapX).toBeGreaterThanOrEqual(90)

    const rad = await computeLayout(nodes, edges, 'radial')
    const queueRad = rad.get('queue')!
    const aRad = rad.get('worker-a')!
    const dist = Math.hypot(aRad.x - queueRad.x, aRad.y - queueRad.y)
    expect(dist).toBeGreaterThanOrEqual(180)
  })

  it('clamps and rounds spacing multipliers to valid bounds', () => {
    expect(clampNodeSpacing(Number.NaN)).toBe(DEFAULT_NODE_SPACING)
    expect(clampNodeSpacing(Number.POSITIVE_INFINITY)).toBe(DEFAULT_NODE_SPACING)
    expect(clampNodeSpacing(0.1)).toBe(MIN_NODE_SPACING)
    expect(clampNodeSpacing(5)).toBe(MAX_NODE_SPACING)
    expect(clampNodeSpacing(1.26)).toBe(1.3)
  })

  it('scales distances between nodes and layers with the spacing multiplier while keeping group padding fixed', async () => {
    const nodes: GNode[] = [
      { id: 'group', kind: 'group', label: 'Services', memberCount: 3, depth: 0 },
      { id: 'api', kind: 'component', parentId: 'group' },
      { id: 'worker-a', kind: 'component', parentId: 'group' },
      { id: 'worker-b', kind: 'component', parentId: 'group' },
    ]
    const edges: GEdge[] = [
      { id: 'e1', source: 'api', target: 'worker-a', connectionIds: ['c1'] },
      { id: 'e2', source: 'api', target: 'worker-b', connectionIds: ['c2'] },
    ]

    const compact = await computeLayout(nodes, edges, 'layered-down', 0.5)
    const normal = await computeLayout(nodes, edges, 'layered-down', 1)
    const wide = await computeLayout(nodes, edges, 'layered-down', 2)

    const gapY = (boxes: Map<string, { x: number; y: number; width: number; height: number }>) => {
      const api = boxes.get('api')!
      const a = boxes.get('worker-a')!
      const b = boxes.get('worker-b')!
      return Math.min(a.y, b.y) - (api.y + api.height)
    }
    const gapX = (boxes: Map<string, { x: number; y: number; width: number; height: number }>) => {
      const a = boxes.get('worker-a')!
      const b = boxes.get('worker-b')!
      return Math.max(a.x, b.x) - (Math.min(a.x, b.x) + a.width)
    }

    expect(gapY(compact)).toBeLessThan(gapY(normal))
    expect(gapY(wide)).toBeGreaterThan(gapY(normal))
    expect(gapX(compact)).toBeLessThan(gapX(normal))
    expect(gapX(wide)).toBeGreaterThan(gapX(normal))

    // Group padding stays fixed even at 2x spacing (top padding uses containerTopPadding, which reserves wrapped height in Node).
    const normalChildren = ['api', 'worker-a', 'worker-b'].map((id) => normal.get(id)!)
    const wideGroup = wide.get('group')!
    const wideChildren = ['api', 'worker-a', 'worker-b'].map((id) => wide.get(id)!)
    expect(Math.min(...wideChildren.map((c) => c.x))).toBe(CONTAINER_PADDING.left)
    expect(Math.min(...wideChildren.map((c) => c.y))).toBe(Math.min(...normalChildren.map((c) => c.y)))
    const rightPad = wideGroup.width - Math.max(...wideChildren.map((c) => c.x + c.width))
    const bottomPad = wideGroup.height - Math.max(...wideChildren.map((c) => c.y + c.height))
    expect(rightPad).toBeGreaterThanOrEqual(CONTAINER_PADDING.right)
    expect(rightPad).toBeLessThan(CONTAINER_PADDING.right + GRID_SIZE)
    expect(bottomPad).toBeGreaterThanOrEqual(CONTAINER_PADDING.bottom)
    expect(bottomPad).toBeLessThan(CONTAINER_PADDING.bottom + GRID_SIZE)
  })
})
