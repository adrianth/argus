import type { GEdge, GNode, Graph } from './graph'
import { COLLAPSED_SIZE, computeLayout, type Box, type LayoutKind } from './layout'

/** Parent-relative geometry of one node inside a collapse snapshot. */
export interface CollapseNodeBox {
  x: number
  y: number
  width: number
  height: number
  parentId?: string
}

/** Expanded size of a group plus the parent-relative geometry of its visible descendants. */
export interface CollapseSnapshot {
  width: number
  height: number
  descendants: ReadonlyMap<string, CollapseNodeBox>
  collapsedDescendants: ReadonlySet<string>
}

export type CollapseGeometryCache = Map<string, CollapseSnapshot>

export type CollapseExpandKind = 'none' | 'collapse' | 'expand' | 'mixed'

/** Classifies a collapsed-set change as pure collapse, pure expand, mixed, or none. */
export function collapseExpandKind(
  prev: ReadonlySet<string>,
  next: ReadonlySet<string>,
): CollapseExpandKind {
  let added = 0
  let removed = 0
  for (const id of next) if (!prev.has(id)) added++
  for (const id of prev) if (!next.has(id)) removed++
  if (added > 0 && removed > 0) return 'mixed'
  if (added > 0) return 'collapse'
  if (removed > 0) return 'expand'
  return 'none'
}

export function newlyCollapsedIds(prev: ReadonlySet<string>, next: ReadonlySet<string>): string[] {
  return [...next].filter((id) => !prev.has(id))
}

export function newlyExpandedIds(prev: ReadonlySet<string>, next: ReadonlySet<string>): string[] {
  return [...prev].filter((id) => !next.has(id))
}

type ParentMap = ReadonlyMap<string, string | undefined>

function parentMapFromNodes(nodes: readonly { id: string; parentId?: string }[]): ParentMap {
  return new Map(nodes.map((n) => [n.id, n.parentId]))
}

function isStrictDescendant(id: string, ancestorId: string, parents: ParentMap): boolean {
  for (let p = parents.get(id); p; p = parents.get(p)) {
    if (p === ancestorId) return true
  }
  return false
}

/** Expanding group ids that are not under another expanding group. */
export function outermostExpandedIds(
  expandedIds: readonly string[],
  nodes: readonly { id: string; parentId?: string }[],
): string[] {
  const expanding = new Set(expandedIds)
  const parents = parentMapFromNodes(nodes)
  return expandedIds.filter((id) => {
    if (!parents.has(id)) return false
    for (let p = parents.get(id); p; p = parents.get(p)) {
      if (expanding.has(p)) return false
    }
    return true
  })
}

export interface CaptureNode {
  id: string
  parentId?: string
  position: { x: number; y: number }
  width?: number
  height?: number
  measured?: { width?: number; height?: number }
  type?: string
  data?: { collapsed?: boolean } | object
}

function nodeSize(n: CaptureNode): { width: number; height: number } {
  return {
    width: n.width ?? n.measured?.width ?? 0,
    height: n.height ?? n.measured?.height ?? 0,
  }
}

function isCollapsedContainer(n: CaptureNode): boolean {
  return n.type === 'container' && !!n.data && 'collapsed' in n.data && !!n.data.collapsed
}

/** Snapshots a group's expanded size and its currently visible descendants' parent-relative boxes. */
export function captureCollapseSnapshot(groupId: string, nodes: readonly CaptureNode[]): CollapseSnapshot | null {
  const byId = new Map(nodes.map((n) => [n.id, n]))
  const group = byId.get(groupId)
  if (!group) return null
  const parents = parentMapFromNodes(nodes)
  const descendants = new Map<string, CollapseNodeBox>()
  const collapsedDescendants = new Set<string>()
  for (const n of nodes) {
    if (!isStrictDescendant(n.id, groupId, parents)) continue
    const size = nodeSize(n)
    descendants.set(n.id, {
      x: n.position.x,
      y: n.position.y,
      width: size.width,
      height: size.height,
      parentId: n.parentId,
    })
    if (isCollapsedContainer(n)) collapsedDescendants.add(n.id)
  }
  const size = nodeSize(group)
  return {
    width: size.width,
    height: size.height,
    descendants,
    collapsedDescendants,
  }
}

/** True when the snapshot's descendant set, parents, and nested collapse flags match the projected graph. */
export function isCollapseSnapshotCompatible(
  snapshot: CollapseSnapshot,
  groupId: string,
  graph: Graph,
): boolean {
  const parents = parentMapFromNodes(graph.nodes)
  const expected = graph.nodes.filter((n) => isStrictDescendant(n.id, groupId, parents))
  if (expected.length !== snapshot.descendants.size) return false
  for (const n of expected) {
    const cached = snapshot.descendants.get(n.id)
    if (!cached) return false
    if (cached.parentId !== n.parentId) return false
    if (n.kind === 'group') {
      const wasCollapsed = snapshot.collapsedDescendants.has(n.id)
      if (wasCollapsed !== !!n.collapsed) return false
    }
  }
  return true
}

/** Boxes for the group (at its current top-left) and cached descendants. */
export function boxesFromCollapseSnapshot(
  groupId: string,
  snapshot: CollapseSnapshot,
  groupPosition: { x: number; y: number },
): Map<string, Box> {
  const boxes = new Map<string, Box>()
  boxes.set(groupId, {
    x: groupPosition.x,
    y: groupPosition.y,
    width: snapshot.width,
    height: snapshot.height,
  })
  for (const [id, b] of snapshot.descendants) {
    boxes.set(id, { x: b.x, y: b.y, width: b.width, height: b.height })
  }
  return boxes
}

/** Nodes and internal-only edges for a group subtree, with the group as a layout root. */
export function subgraphForGroup(graph: Graph, groupId: string): { nodes: GNode[]; edges: GEdge[] } | null {
  const group = graph.nodes.find((n) => n.id === groupId)
  if (!group) return null
  const parents = parentMapFromNodes(graph.nodes)
  const nodes: GNode[] = [
    { ...group, parentId: undefined, collapsed: false },
    ...graph.nodes.filter((n) => isStrictDescendant(n.id, groupId, parents)),
  ]
  const ids = new Set(nodes.map((n) => n.id))
  const edges = graph.edges.filter((e) => ids.has(e.source) && ids.has(e.target))
  return { nodes, edges }
}

/**
 * Lays out only `groupId`'s subtree and anchors the group at `groupPosition` (top-left fixed).
 * Crossing edges are omitted so they cannot pull exterior nodes.
 */
export async function computeSubtreeLayout(
  graph: Graph,
  groupId: string,
  layout: LayoutKind,
  spacing: number,
  groupPosition: { x: number; y: number },
): Promise<Map<string, Box> | null> {
  const sub = subgraphForGroup(graph, groupId)
  if (!sub) return null
  const laid = await computeLayout(sub.nodes, sub.edges, layout, spacing)
  const gLaid = laid.get(groupId)
  if (!gLaid) return null
  const boxes = new Map<string, Box>()
  boxes.set(groupId, {
    x: groupPosition.x,
    y: groupPosition.y,
    width: gLaid.width,
    height: gLaid.height,
  })
  for (const [id, box] of laid) {
    if (id === groupId) continue
    boxes.set(id, box)
  }
  return boxes
}

/**
 * Builds the full node box map for a pure collapse: keep survivor positions, snap newly
 * collapsed groups to {@link COLLAPSED_SIZE}, and record snapshots into `cache`.
 */
export function boxesForCollapse({
  graphNodes,
  prevNodes,
  newlyCollapsed,
  cache,
}: {
  graphNodes: readonly GNode[]
  prevNodes: readonly CaptureNode[]
  newlyCollapsed: readonly string[]
  cache: CollapseGeometryCache
}): Map<string, Box> {
  const prevById = new Map(prevNodes.map((n) => [n.id, n]))
  for (const id of newlyCollapsed) {
    const snap = captureCollapseSnapshot(id, prevNodes)
    if (snap) cache.set(id, snap)
  }
  return new Map(
    graphNodes.flatMap((n) => {
      const p = prevById.get(n.id)
      if (!p) return []
      const size =
        n.kind === 'group' && n.collapsed
          ? COLLAPSED_SIZE
          : nodeSize(p)
      return [[n.id, { x: p.position.x, y: p.position.y, ...size }] as const]
    }),
  )
}

/**
 * Builds boxes for a pure expand without a full-graph layout: restore compatible snapshots,
 * cold-start outermost incompatible groups with a scoped subtree layout, and keep all other
 * survivors where they are.
 */
export async function boxesForExpand({
  graph,
  prevNodes,
  newlyExpanded,
  cache,
  layout,
  spacing,
}: {
  graph: Graph
  prevNodes: readonly CaptureNode[]
  newlyExpanded: readonly string[]
  cache: CollapseGeometryCache
  layout: LayoutKind
  spacing: number
}): Promise<Map<string, Box>> {
  const prevById = new Map(prevNodes.map((n) => [n.id, n]))
  const boxes = new Map<string, Box>()
  for (const n of graph.nodes) {
    const p = prevById.get(n.id)
    if (!p) continue
    const size =
      n.kind === 'group' && n.collapsed
        ? COLLAPSED_SIZE
        : nodeSize(p)
    boxes.set(n.id, { x: p.position.x, y: p.position.y, ...size })
  }

  const outermost = outermostExpandedIds(newlyExpanded, graph.nodes)
  for (const groupId of outermost) {
    const prev = prevById.get(groupId)
    const existing = boxes.get(groupId)
    if (!prev && !existing) continue
    const pos = prev?.position ?? { x: existing!.x, y: existing!.y }

    const snap = cache.get(groupId)
    let subtree: Map<string, Box> | null = null
    if (snap && isCollapseSnapshotCompatible(snap, groupId, graph)) {
      subtree = boxesFromCollapseSnapshot(groupId, snap, pos)
    } else {
      cache.delete(groupId)
      subtree = await computeSubtreeLayout(graph, groupId, layout, spacing, pos)
    }
    if (!subtree) continue
    for (const [id, box] of subtree) boxes.set(id, box)
  }

  return boxes
}
