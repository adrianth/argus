import ELK from 'elkjs/lib/elk.bundled.js'
import type { ElkExtendedEdge, ElkNode } from 'elkjs/lib/elk-api'
import type { GEdge, GNode } from './graph'
import type { LayoutKind } from './model'

export type { LayoutKind }

export const LAYOUTS: { id: LayoutKind; label: string }[] = [
  { id: 'stress', label: 'Stress' },
  { id: 'mrtree', label: 'Mr. Tree' },
  { id: 'layered-down', label: 'Layered ↓' },
  { id: 'layered-right', label: 'Layered →' },
  { id: 'force', label: 'Force' },
  { id: 'radial', label: 'Radial' },
]

export interface Box {
  x: number
  y: number
  width: number
  height: number
}

export const GRID_SIZE = 15

export const DEFAULT_NODE_SPACING = 1
export const MIN_NODE_SPACING = 0.5
export const MAX_NODE_SPACING = 2.5
export const NODE_SPACING_STEP = 0.1

export function clampNodeSpacing(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_NODE_SPACING
  const clamped = Math.min(MAX_NODE_SPACING, Math.max(MIN_NODE_SPACING, value))
  return Math.round(clamped * 10) / 10
}

export const COMPONENT_SIZE = { width: 196, height: 64 }
export const COLLAPSED_SIZE = { width: 228, height: 72 }
export const EMPTY_CONTAINER_SIZE = { width: 220, height: 96 }
export const CONTAINER_PADDING = { top: 45, left: 15, bottom: 15, right: 15 }

/** Rounds a coordinate to the nearest grid mark (avoiding -0). */
export function snapToGrid(value: number, grid = GRID_SIZE): number {
  return Math.round(value / grid) * grid || 0
}

function snapUpToGrid(value: number, grid = GRID_SIZE): number {
  return Math.ceil(value / grid) * grid || 0
}

const TITLE_LINE_HEIGHT = 24
const TITLE_FONT = '600 14px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif'
// Keeps a title that barely fits on one line from wrapping because of font rounding.
const TITLE_FIT_SLACK = 8

let measureCtx: CanvasRenderingContext2D | null | undefined

/** Width of `text` in `font`. Without a canvas this is Infinity, so headers reserve room for a wrapped title. */
function textWidth(text: string, font: string): number {
  if (measureCtx === undefined) {
    measureCtx = typeof document === 'undefined' ? null : document.createElement('canvas').getContext('2d')
  }
  if (!measureCtx) return Infinity
  measureCtx.font = font
  return measureCtx.measureText(text).width
}

/** Top padding that clears an expanded container header: one title line, or two when the title wraps at this width. */
export function containerTopPadding(
  label: string,
  width: number,
  memberCount: number,
  measure: (text: string, font: string) => number = textWidth,
): number {
  const chevron = memberCount > 0 ? 32 : 0 // 24px button and 8px gap
  // Header is a flex row of [chevron] title (expanded containers omit the member-count badge):
  // subtract horizontal borders (3px) and header padding (24px).
  const available = width - 3 - 24 - chevron
  const oneLine = measure(label, TITLE_FONT) <= available - TITLE_FIT_SLACK
  return snapUpToGrid(CONTAINER_PADDING.top + (oneLine ? 0 : TITLE_LINE_HEIGHT))
}

const elk = new ELK()

interface LayeredSpacing {
  nodeNode: number
  nodeNodeBetweenLayers: number
  edgeNode: number
  edgeNodeBetweenLayers: number
  componentComponent: number
}

function layeredOptions(direction: 'DOWN' | 'RIGHT', s: LayeredSpacing): Record<string, string> {
  return {
    'elk.algorithm': 'layered',
    'elk.direction': direction,
    'elk.spacing.nodeNode': String(s.nodeNode),
    'elk.spacing.edgeNode': String(s.edgeNode),
    'elk.spacing.edgeEdge': '0',
    'elk.layered.spacing.nodeNodeBetweenLayers': String(s.nodeNodeBetweenLayers),
    'elk.layered.spacing.edgeNodeBetweenLayers': String(s.edgeNodeBetweenLayers),
    'elk.layered.spacing.edgeEdgeBetweenLayers': '0',
    'elk.spacing.componentComponent': String(s.componentComponent),
    'elk.layered.nodePlacement.strategy': 'NETWORK_SIMPLEX',
  }
}

function lerpInt(a: number, b: number, t: number): number {
  return Math.round(a + (b - a) * t)
}

function scaleSpacing(px: number, spacing: number): number {
  return Math.max(1, Math.round(px * spacing))
}

function innerLayeredOptions(direction: 'DOWN' | 'RIGHT', t: number, spacing: number): Record<string, string> {
  // Leaf containers in large non-layered diagrams stay compact so outer stress/force/tree layouts don't bloat;
  // small graphs / focused flows get extra breathing room so edge & step labels don't collide.
  return layeredOptions(direction, {
    nodeNode: scaleSpacing(lerpInt(25, direction === 'DOWN' ? 90 : 75, t), spacing),
    nodeNodeBetweenLayers: scaleSpacing(lerpInt(50, direction === 'DOWN' ? 105 : 150, t), spacing),
    edgeNode: scaleSpacing(lerpInt(10, 25, t), spacing),
    edgeNodeBetweenLayers: scaleSpacing(lerpInt(10, 25, t), spacing),
    componentComponent: scaleSpacing(lerpInt(30, 75, t), spacing),
  })
}

function smallGraphFactor(leafCount: number): number {
  return Math.max(0, Math.min(1, (18 - leafCount) / 12))
}

function optionsFor(kind: LayoutKind, leafCount = 18, spacing = DEFAULT_NODE_SPACING): Record<string, string> {
  const t = smallGraphFactor(leafCount)
  switch (kind) {
    case 'layered-down':
    case 'layered-right': {
      const down = kind === 'layered-down'
      return layeredOptions(down ? 'DOWN' : 'RIGHT', {
        nodeNode: scaleSpacing(lerpInt(45, down ? 90 : 75, t), spacing),
        nodeNodeBetweenLayers: scaleSpacing(lerpInt(down ? 75 : 105, down ? 105 : 150, t), spacing),
        edgeNode: scaleSpacing(lerpInt(15, 25, t), spacing),
        edgeNodeBetweenLayers: scaleSpacing(lerpInt(15, 25, t), spacing),
        componentComponent: scaleSpacing(lerpInt(45, 75, t), spacing),
      })
    }
    case 'force':
      return {
        'elk.algorithm': 'force',
        'elk.spacing.nodeNode': String(scaleSpacing(40, spacing)),
        'elk.force.iterations': '600',
        'elk.force.repulsion': String(Number((7 * spacing).toFixed(2))),
      }
    case 'stress':
      return {
        'elk.algorithm': 'stress',
        'elk.stress.desiredEdgeLength': String(scaleSpacing(300, spacing)),
        'elk.spacing.nodeNode': String(scaleSpacing(80, spacing)),
      }
    case 'radial':
      return {
        'elk.algorithm': 'radial',
        'elk.spacing.nodeNode': String(scaleSpacing(lerpInt(35, 75, t), spacing)),
        'elk.radial.radius': String(scaleSpacing(lerpInt(100, 200, t), spacing)),
      }
    case 'mrtree':
      return {
        'elk.algorithm': 'mrtree',
        'elk.spacing.nodeNode': String(scaleSpacing(lerpInt(60, 105, t), spacing)),
      }
  }
}

function buildElkGraph(
  nodes: GNode[],
  edges: GEdge[],
  kind: LayoutKind,
  tops: Map<string, number>,
  spacing: number,
): ElkNode {
  const byId = new Map(nodes.map((n) => [n.id, n]))
  const childrenOf = new Map<string | undefined, GNode[]>()
  for (const n of nodes) {
    const list = childrenOf.get(n.parentId) ?? []
    list.push(n)
    childrenOf.set(n.parentId, list)
  }
  const leafCount = nodes.filter((n) => n.kind === 'component' || n.collapsed).length
  const t = smallGraphFactor(leafCount)
  const opts = optionsFor(kind, leafCount, spacing)
  const innerDown = innerLayeredOptions('DOWN', t, spacing)
  const innerRight = innerLayeredOptions('RIGHT', t, spacing)
  const layered = kind === 'layered-down' || kind === 'layered-right'

  const build = (n: GNode): ElkNode => {
    const kids = childrenOf.get(n.id)
    if (n.kind === 'group' && !n.collapsed) {
      const hasChildGroups = kids?.some((k) => k.kind === 'group') ?? false
      // Parent containers alternate direction by depth (RIGHT at even depths, DOWN at odd) to avoid 1-column towers.
      const innerOpts = hasChildGroups && (n.depth ?? 0) % 2 === 0 ? innerRight : innerDown
      return {
        id: n.id,
        layoutOptions: {
          ...(layered ? opts : innerOpts),
          'elk.padding': `[top=${tops.get(n.id) ?? CONTAINER_PADDING.top},left=${CONTAINER_PADDING.left},bottom=${CONTAINER_PADDING.bottom},right=${CONTAINER_PADDING.right}]`,
        },
        children: kids?.map(build) ?? [],
        edges: [],
        ...(kids?.length ? {} : EMPTY_CONTAINER_SIZE),
      }
    }
    return { id: n.id, ...(n.kind === 'group' ? COLLAPSED_SIZE : COMPONENT_SIZE) }
  }

  const root: ElkNode = {
    id: '__root__',
    layoutOptions: layered ? { ...opts, 'elk.hierarchyHandling': 'INCLUDE_CHILDREN' } : opts,
    children: (childrenOf.get(undefined) ?? []).map(build),
    edges: [],
  }
  const index = new Map<string, ElkNode>([[root.id, root]])
  const register = (n: ElkNode) => {
    index.set(n.id, n)
    n.children?.forEach(register)
  }
  root.children!.forEach(register)

  const chain = (id: string): string[] => {
    const out = [id]
    for (let p = byId.get(id)?.parentId; p; p = byId.get(p)?.parentId) out.push(p)
    out.push(root.id)
    return out
  }

  // Layered layout handles edges across the hierarchy natively. For the other algorithms each
  // edge goes in the lowest common ancestor, attached to the sibling subtrees holding its endpoints.
  const seen = new Set<string>()
  edges.forEach((e, i) => {
    const sc = chain(e.source)
    const tc = chain(e.target)
    if (sc.includes(e.target) || tc.includes(e.source)) return
    const lca = layered ? root.id : sc.find((id) => tc.includes(id))!
    const s = layered ? e.source : sc[sc.indexOf(lca) - 1]
    const t = layered ? e.target : tc[tc.indexOf(lca) - 1]
    const key = `${lca}|${s}|${t}`
    if (seen.has(key)) return
    seen.add(key)
    const edge: ElkExtendedEdge = { id: `e:${i}`, sources: [s], targets: [t] }
    index.get(lca)!.edges!.push(edge)
  })
  if (kind === 'radial') {
    root.edges = spanningTreeEdges(root.children ?? [], root.edges ?? [])
  }
  return root
}

/** Extracts an outward-directed spanning forest from the highest-degree hubs; ELK's radial requires trees. */
function spanningTreeEdges(nodes: ElkNode[], edges: ElkExtendedEdge[]): ElkExtendedEdge[] {
  const adj = new Map<string, string[]>()
  for (const n of nodes) adj.set(n.id, [])
  for (const e of edges) {
    const s = e.sources[0]
    const t = e.targets[0]
    if (!s || !t || s === t) continue
    adj.get(s)?.push(t)
    adj.get(t)?.push(s)
  }
  const byDegree = [...nodes].sort((a, b) => (adj.get(b.id)?.length ?? 0) - (adj.get(a.id)?.length ?? 0))
  const visited = new Set<string>()
  const tree: ElkExtendedEdge[] = []
  for (const start of byDegree) {
    if (visited.has(start.id)) continue
    visited.add(start.id)
    const queue = [start.id]
    for (let qi = 0; qi < queue.length; qi++) {
      const u = queue[qi]
      for (const v of adj.get(u) ?? []) {
        if (visited.has(v)) continue
        visited.add(v)
        queue.push(v)
        tree.push({ id: `rt:${tree.length}`, sources: [u], targets: [v] })
      }
    }
  }
  return tree
}

/** Containers whose title wraps at their laid-out width, mapped to the taller top padding their header needs. */
function wrappedHeaderTops(nodes: GNode[], root: ElkNode): Map<string, number> {
  const byId = new Map(nodes.map((n) => [n.id, n]))
  const tops = new Map<string, number>()
  const walk = (n: ElkNode) => {
    for (const c of n.children ?? []) {
      const g = byId.get(c.id)
      if (g?.kind === 'group' && !g.collapsed && c.children?.length) {
        const top = containerTopPadding(g.label ?? '', c.width ?? 0, g.memberCount ?? 0)
        if (top !== CONTAINER_PADDING.top) tops.set(c.id, top)
      }
      walk(c)
    }
  }
  walk(root)
  return tops
}

export async function computeLayout(
  nodes: GNode[],
  edges: GEdge[],
  kind: LayoutKind,
  spacing = DEFAULT_NODE_SPACING,
): Promise<Map<string, Box>> {
  const factor = clampNodeSpacing(spacing)
  let used = kind
  let result: ElkNode
  try {
    result = await elk.layout(buildElkGraph(nodes, edges, kind, new Map(), factor))
  } catch (err) {
    if (kind === 'layered-down') throw err
    console.warn(`Layout "${kind}" failed, falling back to layered.`, err)
    used = 'layered-down'
    result = await elk.layout(buildElkGraph(nodes, edges, used, new Map(), factor))
  }
  // Header height depends on the container widths chosen above, so only wrapped titles need another pass.
  const tops = wrappedHeaderTops(nodes, result)
  if (tops.size) result = await elk.layout(buildElkGraph(nodes, edges, used, tops, factor))
  snapContainerChildren(result, tops)
  if (used !== 'layered-down' && used !== 'layered-right') separateOverlaps(result.children ?? [], scaleSpacing(40, factor))
  for (const child of result.children ?? []) {
    child.x = snapToGrid(child.x ?? 0)
    child.y = snapToGrid(child.y ?? 0)
  }
  const boxes = new Map<string, Box>()
  const walk = (n: ElkNode) => {
    for (const c of n.children ?? []) {
      boxes.set(c.id, { x: c.x ?? 0, y: c.y ?? 0, width: c.width ?? 0, height: c.height ?? 0 })
      walk(c)
    }
  }
  walk(result)
  return boxes
}

/**
 * Snaps every descendant node's relative (x, y) to the grid bottom-up, shifting children if needed
 * to preserve container padding and expanding container bounds to enclose the snapped children.
 */
function snapContainerChildren(node: ElkNode, tops: Map<string, number>) {
  for (const child of node.children ?? []) {
    if (child.children?.length) snapContainerChildren(child, tops)
  }
  if (!node.children?.length || node.id === '__root__') return

  const topPad = tops.get(node.id) ?? CONTAINER_PADDING.top
  for (const child of node.children) {
    child.x = snapToGrid(child.x ?? 0)
    child.y = snapToGrid(child.y ?? 0)
  }

  const minX = Math.min(...node.children.map((c) => c.x ?? 0))
  const minY = Math.min(...node.children.map((c) => c.y ?? 0))
  const shiftX = Math.max(0, CONTAINER_PADDING.left - minX)
  const shiftY = Math.max(0, topPad - minY)
  if (shiftX || shiftY) {
    for (const child of node.children) {
      child.x = (child.x ?? 0) + shiftX
      child.y = (child.y ?? 0) + shiftY
    }
  }

  const maxRight = Math.max(...node.children.map((c) => (c.x ?? 0) + (c.width ?? 0)))
  const maxBottom = Math.max(...node.children.map((c) => (c.y ?? 0) + (c.height ?? 0)))
  node.width = Math.max(node.width ?? 0, maxRight + CONTAINER_PADDING.right)
  node.height = Math.max(node.height ?? 0, maxBottom + CONTAINER_PADDING.bottom)
}

/** Pushes overlapping top-level nodes apart; ELK's force, stress and radial ignore node sizes. */
function separateOverlaps(nodes: ElkNode[], gap = 40) {
  for (let pass = 0; pass < 300; pass++) {
    let moved = false
    for (let i = 0; i < nodes.length; i++) {
      for (let j = i + 1; j < nodes.length; j++) {
        const a = nodes[i]
        const b = nodes[j]
        const ax = a.x ?? 0
        const ay = a.y ?? 0
        const bx = b.x ?? 0
        const by = b.y ?? 0
        const aw = a.width ?? 0
        const ah = a.height ?? 0
        const bw = b.width ?? 0
        const bh = b.height ?? 0
        const overlapX = Math.min(ax + aw, bx + bw) - Math.max(ax, bx) + gap
        const overlapY = Math.min(ay + ah, by + bh) - Math.max(ay, by) + gap
        if (overlapX <= 0 || overlapY <= 0) continue
        moved = true
        // Normalize overlap by combined size+gap so wide cards aren't biased to stack vertically.
        const normX = overlapX / ((aw + bw) / 2 + gap || 1)
        const normY = overlapY / ((ah + bh) / 2 + gap || 1)
        if (normX < normY) {
          const dir = ax + aw / 2 <= bx + bw / 2 ? 1 : -1
          a.x = ax - (dir * overlapX) / 2
          b.x = bx + (dir * overlapX) / 2
        } else {
          const dir = ay + ah / 2 <= by + bh / 2 ? 1 : -1
          a.y = ay - (dir * overlapY) / 2
          b.y = by + (dir * overlapY) / 2
        }
      }
    }
    if (!moved) return
  }
}
