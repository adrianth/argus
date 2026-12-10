import { defaultPerspectiveId, displayName, type Architecture, type Flow, type Interaction, type Lifecycle, type Style } from './model'
import { hasEndpoints } from './parse'

export interface GNode {
  id: string
  componentId?: string
  kind: 'component' | 'group'
  parentId?: string
  depth?: number
  collapsed?: boolean
  memberCount?: number
  label?: string
}

export interface GEdge {
  id: string
  source: string
  target: string
  connectionIds: string[]
  label?: string
  interaction?: Interaction
  style?: Style
  lifecycle?: Lifecycle
  hasReverse?: boolean
}

export interface Graph {
  nodes: GNode[]
  edges: GEdge[]
}

export const bundleId = (source: string, target: string) => `bundle:${source}>${target}`

/** Projects the architecture onto what is visible given the active perspective and collapsed groups. */
export function projectGraph(
  arch: Architecture,
  collapsed: ReadonlySet<string>,
  perspectiveId?: string,
): Graph {
  const activeId = perspectiveId === undefined ? defaultPerspectiveId(arch) : perspectiveId
  const perspective = activeId ? arch.perspectives[activeId] : undefined

  const visibleComponents = new Set<string>()
  for (const c of Object.values(arch.components)) {
    if (c.perspectives && perspective && !c.perspectives.includes(perspective.id)) continue
    visibleComponents.add(c.id)
  }

  const perspectiveGroups: Architecture['groups'][string][] = []
  const groupDepth = new Map<string, number>()
  if (perspective) {
    const visitGroup = (groupId: string, depth: number) => {
      const g = arch.groups[groupId]
      if (!g) return
      perspectiveGroups.push(g)
      groupDepth.set(groupId, depth)
      for (const childId of g.children) visitGroup(childId, depth + 1)
    }
    for (const rootId of perspective.rootGroupIds) visitGroup(rootId, 0)
  }

  // Compute total visible component placements inside each group's subtree.
  const subtreeCounts = new Map<string, number>()
  const countSubtree = (groupId: string): number => {
    const cached = subtreeCounts.get(groupId)
    if (cached !== undefined) return cached
    const g = arch.groups[groupId]
    if (!g) return 0
    let total = g.members.filter((m) => visibleComponents.has(m)).length
    for (const childId of g.children) total += countSubtree(childId)
    subtreeCounts.set(groupId, total)
    return total
  }
  for (const g of perspectiveGroups) countSubtree(g.id)

  const hasContents = (groupId: string) =>
    (subtreeCounts.get(groupId) ?? 0) > 0 || (arch.groups[groupId]?.children.length ?? 0) > 0
  const isCollapsed = (groupId: string) => collapsed.has(groupId) && hasContents(groupId)

  const highestCollapsedAncestor = (groupId: string): string | undefined => {
    let highest: string | undefined
    for (let cur: string | undefined = groupId; cur; cur = arch.groups[cur]?.parentId) {
      if (isCollapsed(cur)) highest = cur
    }
    return highest
  }

  const hasCollapsedStrictAncestor = (groupId: string): boolean => {
    for (let cur = arch.groups[groupId]?.parentId; cur; cur = arch.groups[cur]?.parentId) {
      if (isCollapsed(cur)) return true
    }
    return false
  }

  const nodes: GNode[] = []
  for (const g of perspectiveGroups) {
    if (hasCollapsedStrictAncestor(g.id)) continue
    nodes.push({
      id: g.id,
      kind: 'group',
      parentId: g.parentId,
      depth: groupDepth.get(g.id) ?? 0,
      label: displayName(g),
      collapsed: isCollapsed(g.id),
      memberCount: subtreeCounts.get(g.id) ?? 0,
    })
  }

  // Map each visible component to its placement group IDs in the active perspective.
  const memberGroups = new Map<string, string[]>()
  for (const g of perspectiveGroups) {
    for (const m of g.members) {
      if (!visibleComponents.has(m)) continue
      const list = memberGroups.get(m) ?? []
      list.push(g.id)
      memberGroups.set(m, list)
    }
  }

  const placements = new Map<string, string[]>()
  const placementParent = new Map<string, string>()

  for (const cid of visibleComponents) {
    const groupIds = memberGroups.get(cid) ?? []
    if (groupIds.length === 0) {
      if (perspective && perspective.includeUngrouped === false) continue
      placements.set(cid, [cid])
      nodes.push({ id: cid, kind: 'component' })
      continue
    }
    const multi = groupIds.length > 1
    const pIds: string[] = []
    for (const gid of groupIds) {
      const nodeId = multi ? `${cid}::${gid}` : cid
      pIds.push(nodeId)
      placementParent.set(nodeId, gid)
      if (!highestCollapsedAncestor(gid)) {
        nodes.push({
          id: nodeId,
          componentId: multi ? cid : undefined,
          kind: 'component',
          parentId: gid,
        })
      }
    }
    placements.set(cid, pIds)
  }

  const visibleOf = (nodeId: string): string => {
    if (nodeId in arch.groups) return highestCollapsedAncestor(nodeId) ?? nodeId
    const parent = placementParent.get(nodeId)
    return parent ? (highestCollapsedAncestor(parent) ?? nodeId) : nodeId
  }

  const isDescendantOrSelf = (groupId: string, ancestorId: string): boolean => {
    for (let cur: string | undefined = groupId; cur; cur = arch.groups[cur]?.parentId) {
      if (cur === ancestorId) return true
    }
    return false
  }

  const groupChain = (nodeId: string): string[] => {
    const start = nodeId in arch.groups ? nodeId : placementParent.get(nodeId)
    const chain: string[] = []
    for (let cur = start; cur; cur = arch.groups[cur]?.parentId) chain.push(cur)
    return chain.reverse()
  }

  const lcaDepth = (a: string, b: string): number => {
    const ca = groupChain(a)
    const cb = groupChain(b)
    let depth = 0
    while (depth < ca.length && depth < cb.length && ca[depth] === cb[depth]) depth++
    return depth
  }

  const resolveEndpoints = (entityId: string, scopeGroup?: string): string[] => {
    if (entityId in arch.groups) {
      return arch.groups[entityId].perspectiveId === perspective?.id ? [entityId] : []
    }
    const list = placements.get(entityId) ?? []
    if (!scopeGroup) return list
    return list.filter((pid) => {
      const g = placementParent.get(pid)
      return g ? isDescendantOrSelf(g, scopeGroup) : false
    })
  }

  const groups = new Map<string, { source: string; target: string; ids: string[] }>()
  for (const conn of Object.values(arch.connections)) {
    if (!hasEndpoints(conn)) continue
    if (conn.from === conn.to && (!conn.fromGroup || conn.fromGroup === conn.toGroup)) continue
    if (conn.fromGroup && arch.groups[conn.fromGroup]?.perspectiveId !== perspective?.id) continue
    if (conn.toGroup && arch.groups[conn.toGroup]?.perspectiveId !== perspective?.id) continue

    const sources = resolveEndpoints(conn.from, conn.fromGroup)
    const targets = resolveEndpoints(conn.to, conn.toGroup)
    if (sources.length === 0 || targets.length === 0) continue

    const useAffinity = !conn.fromGroup && !conn.toGroup && (sources.length > 1 || targets.length > 1)
    for (const s of sources) {
      let chosenTargets = targets
      if (useAffinity && targets.length > 1) {
        const depths = targets.map((t) => lcaDepth(s, t))
        const maxD = Math.max(...depths)
        chosenTargets = targets.filter((_, i) => depths[i] === maxD)
      }
      for (const t of chosenTargets) {
        const vs = visibleOf(s)
        const vt = visibleOf(t)
        if (vs === vt) continue
        const key = `${vs}\u0000${vt}`
        const group = groups.get(key) ?? { source: vs, target: vt, ids: [] }
        if (!group.ids.includes(conn.id)) group.ids.push(conn.id)
        groups.set(key, group)
      }
    }
  }

  const singleConnCounts = new Map<string, number>()
  for (const g of groups.values()) {
    if (g.ids.length === 1) singleConnCounts.set(g.ids[0], (singleConnCounts.get(g.ids[0]) ?? 0) + 1)
  }

  const edges: GEdge[] = []
  for (const g of groups.values()) {
    const conns = g.ids.map((id) => arch.connections[id])
    const single = conns.length === 1
    const edgeId = single
      ? (singleConnCounts.get(conns[0].id) ?? 0) > 1
        ? `${conns[0].id}::${g.source}>${g.target}`
        : conns[0].id
      : bundleId(g.source, g.target)
    edges.push({
      id: edgeId,
      source: g.source,
      target: g.target,
      connectionIds: g.ids,
      label: single ? conns[0].name || conns[0].protocol : `${conns.length} connections`,
      interaction: sharedValue(conns.map((c) => c.interaction)),
      style: sharedValue(conns.map((c) => c.style)),
      lifecycle: sharedValue(conns.map((c) => c.lifecycle)),
      hasReverse: groups.has(`${g.target}\u0000${g.source}`),
    })
  }
  return { nodes, edges }
}

/** The value all items share, or undefined when they differ. */
const sharedValue = <T>(values: (T | undefined)[]): T | undefined => {
  const distinct = new Set(values)
  return distinct.size === 1 ? values[0] : undefined
}

/** Ids of groups in the active perspective that have at least one member or child group. */
export function collapsibleGroups(arch: Architecture, perspectiveId?: string): string[] {
  const activeId = perspectiveId === undefined ? defaultPerspectiveId(arch) : perspectiveId
  if (!activeId) return []
  const ids: string[] = []
  for (const g of Object.values(arch.groups)) {
    if (g.perspectiveId === activeId && (g.members.length > 0 || g.children.length > 0)) ids.push(g.id)
  }
  return ids
}

/** Keeps only the connections of the flow, the components or groups they touch, and ancestor groups holding them. */
export function filterByFlow(arch: Architecture, flow: Flow): Architecture {
  const connections: Architecture['connections'] = Object.create(null)
  const used = new Set<string>()
  for (const step of flow.steps) {
    const conn = arch.connections[step.connection]
    if (!conn || !hasEndpoints(conn)) continue
    connections[conn.id] = conn
    used.add(conn.from)
    used.add(conn.to)
    if (conn.fromGroup) used.add(conn.fromGroup)
    if (conn.toGroup) used.add(conn.toGroup)
  }
  const components: Architecture['components'] = Object.create(null)
  for (const c of Object.values(arch.components)) {
    if (used.has(c.id)) components[c.id] = c
  }
  const keptGroups = new Set<string>()
  const addAncestors = (groupId: string) => {
    for (let cur: string | undefined = groupId; cur; cur = arch.groups[cur]?.parentId) keptGroups.add(cur)
  }
  for (const g of Object.values(arch.groups)) {
    if (used.has(g.id) || g.members.some((m) => m in components)) addAncestors(g.id)
  }
  const groups: Architecture['groups'] = Object.create(null)
  for (const id of keptGroups) {
    const g = arch.groups[id]
    if (g) {
      groups[id] = {
        ...g,
        members: g.members.filter((m) => m in components),
        children: g.children.filter((cid) => keptGroups.has(cid)),
      }
    }
  }
  return { ...arch, connections, components, groups }
}
