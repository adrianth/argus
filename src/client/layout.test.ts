import { describe, expect, it, vi } from 'vitest'
import { estimateEdgeLabelSize } from './components/FloatingEdge'
import type { GEdge, GNode } from './graph'
import {
  BIDIRECTIONAL_END_CLEARANCE,
  CONTAINER_PADDING,
  DEFAULT_NODE_SPACING,
  GRID_SIZE,
  LAYOUTS,
  LINKED_CARD_GAP,
  MAX_NODE_SPACING,
  MIN_NODE_SPACING,
  OUTER_LAYOUTS,
  clampNodeSpacing,
  computeLayout,
  containerTopPadding,
  formatLayoutLabel,
  layoutForOuterInner,
  nodeNameRect,
  packRectangles,
  snapToGrid,
  splitLayoutKind,
  type Box,
} from './layout'
import { OUTER_LAYOUT_IDS } from './model'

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

      // Expanded groups hug their lowest child exactly, matching double-click "fit to contents".
      for (const n of nodes) {
        const kids = nodes.filter((k) => k.parentId === n.id).map((k) => boxes.get(k.id)!)
        if (!kids.length) continue
        const maxBottom = Math.max(...kids.map((k) => k.y + k.height))
        expect(boxes.get(n.id)!.height - maxBottom).toBe(CONTAINER_PADDING.bottom)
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

  describe('nodeNameRect', () => {
    const card = { kind: 'component' as const, label: 'API', x: 0, y: 0, width: 195, height: 60 }

    it('places a one-line component title right of the icon, above the subtitle', () => {
      // Available text width is 195 - 64.5 = 130.5; title + subtitle (16.8 + 17.4) are centred in 60px.
      const rect = nodeNameRect(card, () => 40)!
      expect(rect.cx).toBe(69)
      expect(rect.cy).toBeCloseTo(12.9 + 8.4)
      expect(rect.hw).toBe(20)
      expect(rect.hh).toBeCloseTo(8.4)
    })

    it('clamps a wrapping component title to two full-width lines', () => {
      const rect = nodeNameRect(card, () => 300)!
      expect(rect.hw * 2).toBeCloseTo(130.5)
      expect(rect.hh * 2).toBeCloseTo(33.6)
      expect(rect.cx - rect.hw).toBe(49)
    })

    it('assumes a wrapped full-width title when no canvas can measure text', () => {
      const rect = nodeNameRect(card, () => Infinity)!
      expect(rect.hw * 2).toBeCloseTo(130.5)
      expect(rect.hh * 2).toBeCloseTo(33.6)
    })

    it('places a group title after the chevron and leaves room for the collapsed member badge', () => {
      const group = { kind: 'container' as const, label: 'Payments', x: 100, y: 50, width: 225, height: 75, memberCount: 3 }
      // Expanded: 225 - 3 - 24 - 32 = 166px available, so a 150px title fits on one line (with 8px slack).
      expect(nodeNameRect(group, () => 150)).toEqual({ cx: 100 + 45.5 + 75, cy: 61.5 + 12, hw: 75, hh: 12 })
      // Collapsed: the badge (8px gap + 14px padding + 7px digit) leaves 137px, so the same title wraps.
      const collapsed = nodeNameRect({ ...group, collapsed: true }, () => 150)!
      expect(collapsed.hw * 2).toBe(137)
      expect(collapsed.hh * 2).toBe(48)
    })

    it('returns null for an empty title or a card too narrow for text', () => {
      expect(nodeNameRect({ ...card, label: '' }, () => 40)).toBeNull()
      expect(nodeNameRect({ ...card, width: 60 }, () => 40)).toBeNull()
    })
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
    const boxes = await computeLayout(nodes, edges, 'radial+grid')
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
    const boxes = await computeLayout(nodes, edges, 'radial+grid')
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

    const tree = await computeLayout(nodes, edges, 'mrtree+grid')
    const queueTree = tree.get('queue')!
    const aTree = tree.get('worker-a')!
    const bTree = tree.get('worker-b')!
    const treeGapY = Math.min(aTree.y, bTree.y) - (queueTree.y + queueTree.height)
    const treeGapX = Math.max(aTree.x, bTree.x) - (Math.min(aTree.x, bTree.x) + aTree.width)
    expect(treeGapY).toBeGreaterThanOrEqual(90)
    expect(treeGapX).toBeGreaterThanOrEqual(90)

    const rad = await computeLayout(nodes, edges, 'radial+grid')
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

  it('scales distances between leaf nodes with the spacing multiplier while keeping group padding fixed', async () => {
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
    expect(bottomPad).toBe(CONTAINER_PADDING.bottom)
  })

  it('keeps group↔group distance fixed while scaling leaf gaps inside groups', async () => {
    const nodes: GNode[] = [
      { id: 'g1', kind: 'group', label: 'Frontend', memberCount: 2, depth: 0 },
      { id: 'g2', kind: 'group', label: 'Backend', memberCount: 2, depth: 0 },
      { id: 'web', kind: 'component', parentId: 'g1' },
      { id: 'app', kind: 'component', parentId: 'g1' },
      { id: 'api', kind: 'component', parentId: 'g2' },
      { id: 'db', kind: 'component', parentId: 'g2' },
    ]
    const edges: GEdge[] = [
      { id: 'e1', source: 'web', target: 'app', connectionIds: ['c1'] },
      { id: 'e2', source: 'api', target: 'db', connectionIds: ['c2'] },
      { id: 'e3', source: 'app', target: 'api', connectionIds: ['c3'] },
    ]

    const compact = await computeLayout(nodes, edges, 'layered-down+grid', 0.5)
    const normal = await computeLayout(nodes, edges, 'layered-down+grid', 1)
    const wide = await computeLayout(nodes, edges, 'layered-down+grid', 2)

    const groupGapY = (boxes: Map<string, { x: number; y: number; width: number; height: number }>) => {
      const a = boxes.get('g1')!
      const b = boxes.get('g2')!
      const top = a.y <= b.y ? a : b
      const bottom = a.y <= b.y ? b : a
      return bottom.y - (top.y + top.height)
    }
    const leafGapY = (
      boxes: Map<string, { x: number; y: number; width: number; height: number }>,
      upper: string,
      lower: string,
    ) => {
      const a = boxes.get(upper)!
      const b = boxes.get(lower)!
      return b.y - (a.y + a.height)
    }

    // Snap-to-grid can shift the gap by a mark when group sizes change; it must not track the multiplier.
    expect(Math.abs(groupGapY(compact) - groupGapY(normal))).toBeLessThan(GRID_SIZE)
    expect(Math.abs(groupGapY(wide) - groupGapY(normal))).toBeLessThan(GRID_SIZE)
    expect(groupGapY(wide) / groupGapY(normal)).toBeLessThan(1.2)
    expect(groupGapY(compact) / groupGapY(normal)).toBeGreaterThan(0.8)

    expect(leafGapY(compact, 'web', 'app')).toBeLessThan(leafGapY(normal, 'web', 'app'))
    expect(leafGapY(wide, 'web', 'app')).toBeGreaterThan(leafGapY(normal, 'web', 'app'))
    expect(leafGapY(wide, 'web', 'app') / leafGapY(normal, 'web', 'app')).toBeGreaterThan(1.5)
    expect(leafGapY(compact, 'api', 'db')).toBeLessThan(leafGapY(normal, 'api', 'db'))
    expect(leafGapY(wide, 'api', 'db')).toBeGreaterThan(leafGapY(normal, 'api', 'db'))
  })

  it('keeps nested group↔group packing fixed while scaling leaf gaps in leaf groups', async () => {
    const nodes: GNode[] = [
      { id: 'outer', kind: 'group', label: 'Platform', memberCount: 4, depth: 0 },
      { id: 'g1', kind: 'group', label: 'Zone A', parentId: 'outer', memberCount: 2, depth: 1 },
      { id: 'g2', kind: 'group', label: 'Zone B', parentId: 'outer', memberCount: 2, depth: 1 },
      { id: 'a1', kind: 'component', parentId: 'g1' },
      { id: 'a2', kind: 'component', parentId: 'g1' },
      { id: 'b1', kind: 'component', parentId: 'g2' },
      { id: 'b2', kind: 'component', parentId: 'g2' },
    ]
    const edges: GEdge[] = [
      { id: 'e1', source: 'a1', target: 'a2', connectionIds: ['c1'] },
      { id: 'e2', source: 'b1', target: 'b2', connectionIds: ['c2'] },
    ]

    const compact = await computeLayout(nodes, edges, 'grid+layered-down', 0.5)
    const normal = await computeLayout(nodes, edges, 'grid+layered-down', 1)
    const wide = await computeLayout(nodes, edges, 'grid+layered-down', 2)

    const nestedGroupGap = (boxes: Map<string, { x: number; y: number; width: number; height: number }>) => {
      const a = boxes.get('g1')!
      const b = boxes.get('g2')!
      const overlapY = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y)
      if (overlapY > 0) {
        return Math.max(a.x, b.x) - (Math.min(a.x, b.x) + Math.min(a.width, b.width))
      }
      return Math.max(a.y, b.y) - (Math.min(a.y, b.y) + Math.min(a.height, b.height))
    }

    expect(Math.abs(nestedGroupGap(compact) - nestedGroupGap(normal))).toBeLessThan(GRID_SIZE)
    expect(Math.abs(nestedGroupGap(wide) - nestedGroupGap(normal))).toBeLessThan(GRID_SIZE)
    expect(nestedGroupGap(wide) / nestedGroupGap(normal)).toBeLessThan(1.2)

    const leafGap = (boxes: Map<string, { x: number; y: number; width: number; height: number }>) => {
      const a = boxes.get('a1')!
      const b = boxes.get('a2')!
      return b.y - (a.y + a.height)
    }
    expect(leafGap(compact)).toBeLessThan(leafGap(normal))
    expect(leafGap(wide)).toBeGreaterThan(leafGap(normal))
    expect(leafGap(wide) / leafGap(normal)).toBeGreaterThan(1.5)
  })

  it('spaces grid-packed groups of different sizes by the same whole number of grid marks', async () => {
    const sizes = [1, 2, 3, 4, 5, 7]
    const nodes: GNode[] = sizes.flatMap((n, g) => [
      { id: `g${g}`, kind: 'group' as const, label: `Group ${g}`, memberCount: n, depth: 0 },
      ...Array.from({ length: n }, (_, i) => ({ id: `g${g}c${i}`, kind: 'component' as const, parentId: `g${g}` })),
    ])
    const edges: GEdge[] = sizes.flatMap((n, g) =>
      Array.from({ length: n - 1 }, (_, i) => ({
        id: `e${g}-${i}`,
        source: `g${g}c${i}`,
        target: `g${g}c${i + 1}`,
        connectionIds: [`c${g}-${i}`],
      })),
    )
    for (const kind of ['grid+layered-down', 'grid+layered-right', 'grid+grid', 'grid+stress'] as const) {
      const boxes = await computeLayout(nodes, edges, kind)
      const groups = sizes.map((_, g) => boxes.get(`g${g}`)!)
      const gaps = new Set<number>()
      for (const a of groups) {
        expect(a.width % GRID_SIZE, kind).toBe(0)
        expect(a.height % GRID_SIZE, kind).toBe(0)
        for (const b of groups) {
          const overlapX = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)
          const overlapY = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y)
          const gapX = b.x - (a.x + a.width)
          const gapY = b.y - (a.y + a.height)
          if (overlapY > 0 && gapX > 0 && gapX < 100) gaps.add(gapX)
          if (overlapX > 0 && gapY > 0 && gapY < 100) gaps.add(gapY)
        }
      }
      expect([...gaps], kind).toEqual([45])
    }
  })

  it('packs disconnected components in a 2D grid inside groups for stress+grid and layered-down+grid', async () => {
    const nodes: GNode[] = [
      { id: 'grp', kind: 'group', label: 'Services', memberCount: 6, depth: 0 },
      ...Array.from({ length: 6 }, (_, i) => ({ id: `c${i}`, kind: 'component' as const, parentId: 'grp' })),
    ]
    for (const kind of ['stress+grid', 'layered-down+grid', 'grid+grid'] as const) {
      const boxes = await computeLayout(nodes, [], kind)
      const xs = new Set(Array.from({ length: 6 }, (_, i) => boxes.get(`c${i}`)!.x))
      const ys = new Set(Array.from({ length: 6 }, (_, i) => boxes.get(`c${i}`)!.y))
      expect(xs.size).toBeGreaterThan(1)
      expect(ys.size).toBeGreaterThan(1)
    }
  })

  it('splits, combines, and formats outer+inner layout kinds accurately', () => {
    expect(splitLayoutKind('stress+grid')).toEqual({ outer: 'stress', inner: 'grid' })
    expect(splitLayoutKind('layered-down')).toEqual({ outer: 'layered-down', inner: 'unified' })
    expect(splitLayoutKind('layered-down+grid')).toEqual({ outer: 'layered-down', inner: 'grid' })
    expect(splitLayoutKind('radial+stress')).toEqual({ outer: 'radial', inner: 'stress' })

    expect(layoutForOuterInner('stress', 'layered-right')).toBe('stress+layered-right')
    expect(layoutForOuterInner('grid', 'radial')).toBe('grid+radial')
    expect(layoutForOuterInner('layered-down', 'layered-right')).toBe('layered-down+layered-right')
    expect(layoutForOuterInner('layered-right', 'unified')).toBe('layered-right')
    expect(layoutForOuterInner('radial', 'unified')).toBe('radial+grid')

    expect(formatLayoutLabel('stress+grid')).toBe('Stress · Grid')
    expect(formatLayoutLabel('layered-down')).toBe('Layered ↓')
    expect(formatLayoutLabel('layered-down+grid')).toBe('Layered ↓ · Grid')
    expect(formatLayoutLabel('grid+grid')).toBe('Grid · Grid')
    expect(formatLayoutLabel('radial+mrtree')).toBe('Radial · Mr. Tree')
  })

  it('offers every inner layout for every outer, plus unified for layered outers only', () => {
    expect(OUTER_LAYOUTS.map((o) => o.id)).toEqual(OUTER_LAYOUT_IDS)
    for (const outer of OUTER_LAYOUTS) {
      const unified = outer.id === 'layered-down' || outer.id === 'layered-right'
      expect(outer.inners.map((i) => i.id)).toEqual([...(unified ? ['unified'] : []), ...OUTER_LAYOUT_IDS])
      expect(outer.description).not.toBe('')
      for (const inner of outer.inners) expect(inner.description).not.toBe('')
    }
    expect(LAYOUTS).toHaveLength(38)
  })

  it('keeps members of stress, radial, and mrtree inner groups from overlapping', async () => {
    const nodes: GNode[] = [
      { id: 'grp', kind: 'group', label: 'Services', memberCount: 6, depth: 0 },
      ...Array.from({ length: 6 }, (_, i) => ({ id: `c${i}`, kind: 'component' as const, parentId: 'grp' })),
      { id: 'other', kind: 'group', label: 'Other', memberCount: 2, depth: 0 },
      { id: 'd0', kind: 'component', parentId: 'other' },
      { id: 'd1', kind: 'component', parentId: 'other' },
    ]
    const edges: GEdge[] = [
      ...Array.from({ length: 5 }, (_, i) => ({ id: `e${i}`, source: 'c0', target: `c${i + 1}`, connectionIds: [`x${i}`] })),
      { id: 'cycle', source: 'c5', target: 'c1', connectionIds: ['y'] },
      { id: 'cross', source: 'c3', target: 'd0', connectionIds: ['z'] },
    ]
    for (const kind of ['grid+stress', 'layered-down+radial', 'stress+mrtree', 'radial+radial'] as const) {
      const boxes = await computeLayout(nodes, edges, kind)
      for (const ids of [nodes.filter((n) => n.parentId === 'grp'), nodes.filter((n) => !n.parentId)]) {
        for (let i = 0; i < ids.length; i++) {
          for (let j = i + 1; j < ids.length; j++) {
            const a = boxes.get(ids[i].id)!
            const b = boxes.get(ids[j].id)!
            const overlaps = a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y
            expect(overlaps, `${kind}: ${ids[i].id} overlaps ${ids[j].id}`).toBe(false)
          }
        }
      }
    }
  })

  describe('bidirectional pairs', () => {
    const label = 'Enqueue media function invocation'
    const stackedNeed = 2 * estimateEdgeLabelSize({ label }).height + 2 * BIDIRECTIONAL_END_CLEARANCE
    const gapBetween = (a: Box, b: Box) =>
      Math.max(b.x - (a.x + a.width), a.x - (b.x + b.width), b.y - (a.y + a.height), a.y - (b.y + b.height))
    // Large diagrams get the tightest inner spacing, which is where pairs end up cramped.
    const filler: GNode[] = [
      { id: 'filler', kind: 'group', label: 'Filler', memberCount: 20, depth: 0 },
      ...Array.from({ length: 20 }, (_, i) => ({ id: `f${i}`, kind: 'component' as const, parentId: 'filler' })),
    ]
    const pair = (s: string, t: string): GEdge[] => [
      { id: `${s}>${t}`, source: s, target: t, connectionIds: ['x'], label, hasReverse: true },
      { id: `${t}>${s}`, source: t, target: s, connectionIds: ['y'], label: 'Deliver request to workflow layer', hasReverse: true },
    ]

    it('opens room for both labels and arrowheads between a bidirectional pair in a layered group', async () => {
      const nodes: GNode[] = [
        { id: 'media', kind: 'group', label: 'Media', memberCount: 3, depth: 0 },
        { id: 'plato', kind: 'component', parentId: 'media' },
        { id: 'timestone', kind: 'component', parentId: 'media' },
        { id: 'stratum', kind: 'component', parentId: 'media' },
        { id: 'other', kind: 'group', label: 'Other', memberCount: 2, depth: 0 },
        { id: 'o1', kind: 'component', parentId: 'other' },
        { id: 'o2', kind: 'component', parentId: 'other' },
        ...filler,
      ]
      const edges: GEdge[] = [
        ...pair('plato', 'timestone'),
        { id: 'ts', source: 'timestone', target: 'stratum', connectionIds: ['z'], label: 'Execute' },
        { id: 'oo', source: 'o1', target: 'o2', connectionIds: ['w'], label: 'One way' },
      ]
      const boxes = await computeLayout(nodes, edges, 'grid+layered-down')
      expect(gapBetween(boxes.get('plato')!, boxes.get('timestone')!)).toBeGreaterThanOrEqual(stackedNeed)
      const withoutPair = await computeLayout(nodes, edges.filter((e) => !e.hasReverse), 'grid+layered-down')
      expect(boxes.get('o2')!.y - boxes.get('o1')!.y).toBe(withoutPair.get('o2')!.y - withoutPair.get('o1')!.y)
    })

    it('opens room between a bidirectional pair at the top level', async () => {
      const nodes: GNode[] = [
        { id: 'a', kind: 'component' },
        { id: 'b', kind: 'component' },
        ...Array.from({ length: 20 }, (_, i) => ({ id: `f${i}`, kind: 'component' as const })),
      ]
      const boxes = await computeLayout(nodes, pair('a', 'b'), 'grid+grid')
      expect(gapBetween(boxes.get('a')!, boxes.get('b')!)).toBeGreaterThanOrEqual(stackedNeed)
    })

    it('fits the wider label plus arrowheads between a side-by-side bidirectional pair', async () => {
      const nodes: GNode[] = [
        { id: 'g', kind: 'group', label: 'G', memberCount: 2, depth: 0 },
        { id: 'a', kind: 'component', parentId: 'g' },
        { id: 'b', kind: 'component', parentId: 'g' },
      ]
      const boxes = await computeLayout(nodes, pair('a', 'b'), 'grid+layered-right')
      const a = boxes.get('a')!
      const b = boxes.get('b')!
      expect(a.y).toBe(b.y)
      expect(gapBetween(a, b)).toBeGreaterThanOrEqual(estimateEdgeLabelSize({ label }).width + 2 * BIDIRECTIONAL_END_CLEARANCE)
    })
  })

  it('leaves room for the arrow and label between connected members of size-blind inner groups', async () => {
    const nodes: GNode[] = [
      { id: 'grp', kind: 'group', label: 'Bridge', memberCount: 7, depth: 0 },
      ...Array.from({ length: 7 }, (_, i) => ({ id: `c${i}`, kind: 'component' as const, parentId: 'grp' })),
    ]
    const pairs = [['c0', 'c1'], ['c1', 'c2'], ['c2', 'c3'], ['c3', 'c4'], ['c0', 'c3'], ['c5', 'c2'], ['c6', 'c1']]
    const edges: GEdge[] = pairs.map(([source, target], i) => ({ id: `e${i}`, source, target, connectionIds: [`x${i}`] }))
    const gapBetween = (a: Box, b: Box) =>
      Math.max(b.x - (a.x + a.width), a.x - (b.x + b.width), b.y - (a.y + a.height), a.y - (b.y + b.height))
    for (const kind of ['grid+stress', 'grid+radial', 'grid+mrtree'] as const) {
      const boxes = await computeLayout(nodes, edges, kind)
      for (const [s, t] of pairs) {
        expect(gapBetween(boxes.get(s)!, boxes.get(t)!), `${kind}: ${s}→${t}`).toBeGreaterThanOrEqual(LINKED_CARD_GAP - GRID_SIZE)
      }
    }
  })

  describe('packRectangles', () => {
    it('handles empty and single-item inputs', () => {
      expect(packRectangles([], 45)).toEqual({ placed: [], width: 0, height: 0 })
      expect(packRectangles([{ id: 'only', width: 225, height: 90 }], 45)).toEqual({
        placed: [{ id: 'only', x: 0, y: 0, width: 225, height: 90 }],
        width: 225,
        height: 90,
      })
    })

    it('packs uniform rectangles in original order with exact gaps', () => {
      const items = Array.from({ length: 6 }, (_, i) => ({ id: `c${i}`, width: 195, height: 60 }))
      const res = packRectangles(items, 45)
      expect(res.placed.map((p) => p.id)).toEqual(items.map((i) => i.id))
      for (let i = 0; i < res.placed.length; i++) {
        for (let j = i + 1; j < res.placed.length; j++) {
          const a = res.placed[i]
          const b = res.placed[j]
          const sep = Math.max(b.x - (a.x + a.width), a.x - (b.x + b.width), b.y - (a.y + a.height), a.y - (b.y + b.height))
          expect(sep).toBeGreaterThanOrEqual(45)
        }
      }
    })

    it('tucks smaller groups into open vertical pockets rather than leaving shelf-row dead space', () => {
      const groups = [
        { id: 'channels', width: 420, height: 330 },
        { id: 'orch', width: 840, height: 615 },
        { id: 'sesame', width: 630, height: 480 },
        { id: 'ocs', width: 1050, height: 360 },
        { id: 'delivery', width: 225, height: 315 },
        { id: 'drivethru', width: 225, height: 315 },
        { id: 'datastores', width: 630, height: 615 },
        { id: 'adjacent', width: 420, height: 240 },
      ]
      const res = packRectangles(groups, 45)
      expect(res.placed).toHaveLength(groups.length)

      // No overlaps and at least 45px clearance between every pair, all grid-aligned.
      for (let i = 0; i < res.placed.length; i++) {
        const a = res.placed[i]
        expect(a.x % GRID_SIZE).toBe(0)
        expect(a.y % GRID_SIZE).toBe(0)
        for (let j = i + 1; j < res.placed.length; j++) {
          const b = res.placed[j]
          const sep = Math.max(b.x - (a.x + a.width), a.x - (b.x + b.width), b.y - (a.y + a.height), a.y - (b.y + b.height))
          expect(sep).toBeGreaterThanOrEqual(45)
        }
      }

      // Shelf-based packing puts these 8 groups into 2280×1575 (~54.7% fill); 2D MaxRects packs >70% fill.
      const sumArea = groups.reduce((s, g) => s + g.width * g.height, 0)
      expect(sumArea / (res.width * res.height)).toBeGreaterThan(0.7)
      expect(Math.max(res.width / 1.5, res.height)).toBeLessThan(1400)
    })
  })
})
