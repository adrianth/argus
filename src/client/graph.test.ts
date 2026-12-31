import { describe, expect, it } from 'vitest'
import { parseArchitecture } from './parse'
import {
  collapsibleGroupIds,
  filterByFlow,
  projectGraph,
  resolveFocusNodeIds,
  resolveNavigationTarget,
} from './graph'

const arch = parseArchitecture(`schemaVersion: "1.0"
document: {id: d, name: D}
containers:
  - id: c1
  - id: c2
components:
  - {id: a, container: c1}
  - {id: b, container: c1}
  - {id: x, container: c2}
  - {id: loose}
connections:
  - {id: a-b, from: a, to: b}
  - {id: a-x, from: a, to: x, name: first}
  - {id: b-x, from: b, to: x}
  - {id: x-a, from: x, to: a}
  - {id: c1-loose, from: c1, to: loose}
  - {id: loose-a, from: loose, to: a, protocol: REST}
  - {id: self, from: a, to: a}
flows:
  - id: f
    steps:
      - {connection: a-x}
      - {connection: loose-a}
      - {connection: ghost}
`).architecture!

const edgeBetween = (g: ReturnType<typeof projectGraph>, s: string, t: string) =>
  g.edges.find((e) => e.source === s && e.target === t)

describe('collapsibleGroupIds', () => {
  it('returns groups that have members or child groups in the active perspective', () => {
    expect(collapsibleGroupIds(arch).sort()).toEqual(['c1', 'c2'])
  })
})

describe('projectGraph', () => {
  it('shows members and all connections when nothing is collapsed', () => {
    const g = projectGraph(arch, new Set())
    expect(g.nodes.map((n) => n.id).sort()).toEqual(['a', 'b', 'c1', 'c2', 'loose', 'x'])
    expect(g.nodes.find((n) => n.id === 'a')?.parentId).toBe('c1')
    expect(edgeBetween(g, 'a', 'b')).toBeDefined()
    expect(edgeBetween(g, 'c1', 'loose')).toBeDefined() // explicit container-level connection
    expect(g.edges.some((e) => e.connectionIds.includes('self'))).toBe(false)
  })

  it('hides members of a collapsed container and its internal connections', () => {
    const g = projectGraph(arch, new Set(['c1']))
    expect(g.nodes.map((n) => n.id)).not.toContain('a')
    expect(g.nodes.find((n) => n.id === 'c1')).toMatchObject({ collapsed: true, memberCount: 2 })
    expect(g.edges.some((e) => e.connectionIds.includes('a-b'))).toBe(false)
  })

  it('re-routes connections to the collapsed container and bundles parallel ones', () => {
    const g = projectGraph(arch, new Set(['c1']))
    const bundle = edgeBetween(g, 'c1', 'x')!
    expect(bundle.connectionIds.sort()).toEqual(['a-x', 'b-x'])
    expect(bundle.label).toBe('2 connections')
    expect(edgeBetween(g, 'loose', 'c1')).toMatchObject({ connectionIds: ['loose-a'], label: 'REST' })
    expect(edgeBetween(g, 'x', 'c1')?.hasReverse).toBe(true)
    expect(edgeBetween(g, 'c1', 'x')?.hasReverse).toBe(true)
  })
})

describe('filterByFlow', () => {
  it('keeps only participating components, their containers and the flow connections', () => {
    const f = filterByFlow(arch, arch.flows.f)
    expect(Object.keys(f.components).sort()).toEqual(['a', 'loose', 'x'])
    expect(Object.keys(f.groups).sort()).toEqual(['c1', 'c2'])
    expect(Object.keys(f.connections).sort()).toEqual(['a-x', 'loose-a'])
    expect(arch.flows.f.steps).toHaveLength(2)
  })
})

describe('perspectives, nesting, and multi-instance affinity', () => {
  const v2 = parseArchitecture(`schemaVersion: "2.0"
document: {id: d, name: D}
components:
  - id: web
  - id: svc
  - id: db
  - id: nat
    perspectives: [deployment]
perspectives:
  - id: logical
    name: Logical
    default: true
    groups:
      - id: domain
        name: Domain
        members: [svc, db]
  - id: deployment
    name: Deployment
    allowMultiple: true
    groups:
      - id: gcp
        name: GCP
        groups:
          - id: us
            name: US
            members: [svc, db, nat]
          - id: eu
            name: EU
            members: [svc, db]
  - id: focused
    name: Focused
    includeUngrouped: false
    groups:
      - id: core-only
        members: [svc]
connections:
  - id: web-svc
    from: web
    to: svc
  - id: svc-db
    from: svc
    to: db
  - id: svc-nat
    from: svc
    to: nat
  - id: us-eu-dr
    from: svc
    fromGroup: us
    to: db
    toGroup: eu
`).architecture!

  it('hides deployment-scoped components and connections in logical view', () => {
    const g = projectGraph(v2, new Set(), 'logical')
    expect(g.nodes.map((n) => n.id)).not.toContain('nat')
    expect(g.edges.some((e) => e.connectionIds.includes('svc-nat'))).toBe(false)
    expect(g.edges.some((e) => e.connectionIds.includes('us-eu-dr'))).toBe(false)
  })

  it('prefers same-branch instances and honors fromGroup/toGroup overrides in deployment view', () => {
    const g = projectGraph(v2, new Set(), 'deployment')
    expect(edgeBetween(g, 'web', 'svc::us')).toBeDefined()
    expect(edgeBetween(g, 'web', 'svc::eu')).toBeDefined()
    expect(edgeBetween(g, 'svc::us', 'db::us')?.connectionIds).toEqual(['svc-db'])
    expect(edgeBetween(g, 'svc::eu', 'db::eu')?.connectionIds).toEqual(['svc-db'])
    expect(edgeBetween(g, 'svc::eu', 'db::us')).toBeUndefined()
    expect(edgeBetween(g, 'svc::us', 'db::eu')?.connectionIds).toEqual(['us-eu-dr'])
    expect(edgeBetween(g, 'svc::us', 'nat')?.connectionIds).toEqual(['svc-nat'])
    const edgeIds = g.edges.map((e) => e.id)
    expect(new Set(edgeIds).size).toBe(edgeIds.length)
  })

  it('collapses nested groups to the highest collapsed ancestor', () => {
    const g = projectGraph(v2, new Set(['gcp']), 'deployment')
    expect(g.nodes.map((n) => n.id).sort()).toEqual(['gcp', 'web'])
    expect(g.nodes.find((n) => n.id === 'gcp')).toMatchObject({ collapsed: true, memberCount: 5 })
    expect(edgeBetween(g, 'web', 'gcp')?.connectionIds).toEqual(['web-svc'])
  })

  it('orders parent groups before child groups and members in nodes', () => {
    const g = projectGraph(v2, new Set(), 'deployment')
    const indexById = new Map(g.nodes.map((n, i) => [n.id, i]))
    for (const n of g.nodes) {
      if (n.parentId) {
        expect(indexById.get(n.parentId)!).toBeLessThan(indexById.get(n.id)!)
      }
    }
  })

  it('hides ungrouped components when includeUngrouped is false', () => {
    const g = projectGraph(v2, new Set(), 'focused')
    expect(g.nodes.map((n) => n.id).sort()).toEqual(['core-only', 'svc'])
  })

  it('propagates lifecycle on single and uniformly bundled edges and omits mixed bundles', () => {
    const arch = parseArchitecture(`
components:
  - id: a
  - id: b
  - id: c
perspectives:
  - id: logical
    default: true
    groups:
      - id: g
        members: [b, c]
connections:
  - id: a-b
    from: a
    to: b
    lifecycle: deprecated
  - id: a-c
    from: a
    to: c
    lifecycle: deprecated
  - id: b-a
    from: b
    to: a
    lifecycle: proposed
  - id: c-a
    from: c
    to: a
    lifecycle: current
`).architecture!

    const expanded = projectGraph(arch, new Set())
    expect(expanded.edges.find((e) => e.id === 'a-b')?.lifecycle).toBe('deprecated')
    expect(expanded.edges.find((e) => e.id === 'b-a')?.lifecycle).toBe('proposed')
    expect(expanded.edges.find((e) => e.id === 'c-a')?.lifecycle).toBe('current')

    const collapsed = projectGraph(arch, new Set(['g']))
    expect(collapsed.edges.find((e) => e.source === 'a' && e.target === 'g')?.lifecycle).toBe('deprecated')
    expect(collapsed.edges.find((e) => e.source === 'g' && e.target === 'a')?.lifecycle).toBeUndefined()
  })

  it('propagates confidence on single and uniformly bundled edges and omits mixed bundles', () => {
    const arch = parseArchitecture(`
components:
  - id: a
  - id: b
  - id: c
perspectives:
  - id: logical
    default: true
    groups:
      - id: g
        members: [b, c]
connections:
  - id: a-b
    from: a
    to: b
    confidence: documented
  - id: a-c
    from: a
    to: c
    confidence: documented
  - id: b-a
    from: b
    to: a
    confidence: verified
  - id: c-a
    from: c
    to: a
    confidence: inferred
`).architecture!

    const expanded = projectGraph(arch, new Set())
    expect(expanded.edges.find((e) => e.id === 'a-b')?.confidence).toBe('documented')
    expect(expanded.edges.find((e) => e.id === 'b-a')?.confidence).toBe('verified')
    expect(expanded.edges.find((e) => e.id === 'c-a')?.confidence).toBe('inferred')

    const collapsed = projectGraph(arch, new Set(['g']))
    expect(collapsed.edges.find((e) => e.source === 'a' && e.target === 'g')?.confidence).toBe('documented')
    expect(collapsed.edges.find((e) => e.source === 'g' && e.target === 'a')?.confidence).toBeUndefined()
  })
})

describe('resolveNavigationTarget', () => {
  const navArch = parseArchitecture(`schemaVersion: "2.0"
document: {id: nav, name: Nav}
components:
  - id: svc
  - id: db
  - id: cache
  - id: other
  - id: ops-only
    perspectives: [ops]
  - id: ungrouped-comp
perspectives:
  - id: logical
    default: true
    allowMultiple: true
    includeUngrouped: false
    groups:
      - id: outer
        groups:
          - id: inner
            members: [svc]
      - id: replica
        members: [svc]
      - id: data
        members: [db, cache]
  - id: ops
    includeUngrouped: false
    groups:
      - id: prod
        members: [other, ops-only]
connections:
  - id: svc-db
    from: svc
    to: db
    fromGroup: inner
  - id: prod-conn
    from: other
    to: db
    fromGroup: prod
  - id: ops-only-conn
    from: ops-only
    to: other
  - id: group-endpoint-conn
    from: prod
    to: other
flows:
  - id: main-flow
    steps:
      - connection: svc-db
`).architecture!

  it('zooms to the first occurrence of a multi-group component from search, while non-search frames all', () => {
    const searchPlan = resolveNavigationTarget(navArch, 'svc', {
      perspectiveId: 'logical',
      collapsed: new Set(['outer', 'inner', 'replica']),
      zoomToReadable: true,
    })
    expect(searchPlan.ids).toEqual(['svc::inner'])
    expect(searchPlan.expandGroups.sort()).toEqual(['inner', 'outer'])

    const panelPlan = resolveNavigationTarget(navArch, 'svc', {
      perspectiveId: 'logical',
      collapsed: new Set(['outer', 'inner', 'replica']),
      zoomToReadable: false,
    })
    expect(panelPlan.ids).toEqual(['svc::inner', 'svc::replica'])
    expect(panelPlan.expandGroups.sort()).toEqual(['inner', 'outer', 'replica'])
  })

  it('keeps a searched collapsed group collapsed while expanding its collapsed ancestors', () => {
    const plan = resolveNavigationTarget(navArch, 'inner', {
      perspectiveId: 'logical',
      collapsed: new Set(['outer', 'inner']),
      zoomToReadable: true,
    })
    expect(plan.ids).toEqual(['inner'])
    expect(plan.expandGroups).toEqual(['outer'])
  })

  it('expands collapsed ancestors of connection endpoints when searching for a connection', () => {
    const searchPlan = resolveNavigationTarget(navArch, 'svc-db', {
      perspectiveId: 'logical',
      collapsed: new Set(['outer', 'data']),
      zoomToReadable: true,
    })
    expect(searchPlan.ids).toEqual(['svc::inner', 'db'])
    expect(searchPlan.expandGroups.sort()).toEqual(['data', 'outer'])

    const panelPlan = resolveNavigationTarget(navArch, 'svc-db', {
      perspectiveId: 'logical',
      collapsed: new Set(['outer', 'data']),
      zoomToReadable: false,
    })
    expect(panelPlan.ids).toEqual(['outer', 'data'])
    expect(panelPlan.expandGroups).toEqual([])
  })

  it('switches perspective for groups and scoped connections in another perspective', () => {
    const groupPlan = resolveNavigationTarget(navArch, 'prod', {
      perspectiveId: 'logical',
      collapsed: new Set(),
      zoomToReadable: true,
    })
    expect(groupPlan.perspectiveId).toBe('ops')
    expect(groupPlan.ids).toEqual(['prod'])

    const connPlan = resolveNavigationTarget(navArch, 'prod-conn', {
      perspectiveId: 'logical',
      collapsed: new Set(['prod']),
      zoomToReadable: true,
    })
    expect(connPlan.perspectiveId).toBe('ops')
    expect(connPlan.expandGroups).toEqual(['prod'])
    expect(connPlan.ids).toEqual(['other', 'db'])
  })

  it('exits an active flow when searching for an entity outside the flow, and stays when inside', () => {
    const flowArch = filterByFlow(navArch, navArch.flows['main-flow'])

    const outsidePlan = resolveNavigationTarget(navArch, 'cache', {
      perspectiveId: 'logical',
      collapsed: new Set(),
      viewArch: flowArch,
      hasActiveFlow: true,
      zoomToReadable: true,
    })
    expect(outsidePlan.exitFlow).toBe(true)
    expect(outsidePlan.ids).toEqual(['cache'])

    const insidePlan = resolveNavigationTarget(navArch, 'db', {
      perspectiveId: 'logical',
      collapsed: new Set(),
      viewArch: flowArch,
      hasActiveFlow: true,
      zoomToReadable: true,
    })
    expect(insidePlan.exitFlow).toBe(false)
    expect(insidePlan.ids).toEqual(['db'])
  })

  it('switches perspective for components hidden by component.perspectives or includeUngrouped: false', () => {
    const opsOnlyPlan = resolveNavigationTarget(navArch, 'ops-only', {
      perspectiveId: 'logical',
      collapsed: new Set(['prod']),
      zoomToReadable: true,
    })
    expect(opsOnlyPlan.perspectiveId).toBe('ops')
    expect(opsOnlyPlan.expandGroups).toEqual(['prod'])
    expect(opsOnlyPlan.ids).toEqual(['ops-only'])

    const otherPlan = resolveNavigationTarget(navArch, 'other', {
      perspectiveId: 'logical',
      collapsed: new Set(),
      zoomToReadable: true,
    })
    expect(otherPlan.perspectiveId).toBe('ops')
    expect(otherPlan.ids).toEqual(['other'])

    const ungroupedPlan = resolveNavigationTarget(navArch, 'ungrouped-comp', {
      perspectiveId: 'logical',
      collapsed: new Set(),
      zoomToReadable: true,
    })
    expect(ungroupedPlan.perspectiveId).toBe('')
    expect(ungroupedPlan.ids).toEqual(['ungrouped-comp'])
  })

  it('switches perspective for connections whose endpoints are hidden or groups in another perspective', () => {
    const hiddenCompConn = resolveNavigationTarget(navArch, 'ops-only-conn', {
      perspectiveId: 'logical',
      collapsed: new Set(['prod']),
      zoomToReadable: true,
    })
    expect(hiddenCompConn.perspectiveId).toBe('ops')
    expect(hiddenCompConn.expandGroups).toEqual(['prod'])
    expect(hiddenCompConn.ids).toEqual(['ops-only', 'other'])

    const groupEndpointConn = resolveNavigationTarget(navArch, 'group-endpoint-conn', {
      perspectiveId: 'logical',
      collapsed: new Set(),
      zoomToReadable: true,
    })
    expect(groupEndpointConn.perspectiveId).toBe('ops')
    expect(groupEndpointConn.ids).toEqual(['prod', 'other'])
  })

  it('restricts auto-switching to allowedPerspectives (or Ungrouped) while staying in flow view', () => {
    const viewArch = parseArchitecture(`schemaVersion: "2.0"
document: { id: d, name: D }
components:
  - { id: ops-only, name: Ops Only, perspectives: [ops] }
  - { id: other, name: Other }
perspectives:
  - id: logical
    name: Logical
    default: true
    groups:
      - { id: core, name: Core, members: [other] }
  - id: ops
    name: Ops
    groups:
      - { id: prod, name: Prod, members: [ops-only, other] }
connections:
  - { id: group-endpoint-conn, from: prod, to: other }
  - { id: ops-only-conn, from: ops-only, to: other }
`).architecture!

    // Group endpoint in disallowed perspective cannot switch to ops or Ungrouped; stays on logical.
    const blockedGroupConn = resolveNavigationTarget(navArch, 'group-endpoint-conn', {
      perspectiveId: 'logical',
      collapsed: new Set(),
      viewArch,
      hasActiveFlow: true,
      allowedPerspectives: ['logical'],
    })
    expect(blockedGroupConn.exitFlow).toBe(false)
    expect(blockedGroupConn.perspectiveId).toBeUndefined()

    // Connection between components hidden in logical falls back to Ungrouped (allowed inside flow view).
    const ungroupedConn = resolveNavigationTarget(navArch, 'ops-only-conn', {
      perspectiveId: 'logical',
      collapsed: new Set(),
      viewArch,
      hasActiveFlow: true,
      allowedPerspectives: ['logical'],
    })
    expect(ungroupedConn.exitFlow).toBe(false)
    expect(ungroupedConn.perspectiveId).toBe('')

    // Clicking a disallowed group directly stays on logical and does not queue its ancestors.
    const blockedGroup = resolveNavigationTarget(navArch, 'prod', {
      perspectiveId: 'logical',
      collapsed: new Set(['prod']),
      viewArch,
      hasActiveFlow: true,
      allowedPerspectives: ['logical'],
    })
    expect(blockedGroup.perspectiveId).toBeUndefined()
    expect(blockedGroup.expandGroups).toEqual([])
  })

  it('restores restorePerspectiveId on search exit unless the searched target needs another perspective', () => {
    const viewArch = parseArchitecture(`schemaVersion: "2.0"
document: { id: d, name: D }
components:
  - { id: a, name: A }
perspectives:
  - id: logical
    name: Logical
    default: true
    groups:
      - { id: core, name: Core, members: [a] }
  - id: ops
    name: Ops
    groups:
      - { id: prod, name: Prod, members: [a] }
connections: []
`).architecture!

    // Target ('db') is visible in restorePerspectiveId ('logical'), so it restores 'logical'.
    const restored = resolveNavigationTarget(navArch, 'db', {
      perspectiveId: 'ops',
      collapsed: new Set(),
      viewArch,
      hasActiveFlow: true,
      allowedPerspectives: ['ops'],
      restorePerspectiveId: 'logical',
      zoomToReadable: true,
    })
    expect(restored.exitFlow).toBe(true)
    expect(restored.perspectiveId).toBe('logical')

    // Target ('ops-only') is hidden in restorePerspectiveId ('logical'), so the target's perspective ('ops') wins.
    const overridden = resolveNavigationTarget(navArch, 'ops-only', {
      perspectiveId: 'ops',
      collapsed: new Set(),
      viewArch,
      hasActiveFlow: true,
      allowedPerspectives: ['ops'],
      restorePerspectiveId: 'logical',
      zoomToReadable: true,
    })
    expect(overridden.exitFlow).toBe(true)
    expect(overridden.perspectiveId).toBe('ops')

    // Starting on 'logical' and restoring 'deployment'-style perspective not showing 'ops-only' switches to 'ops'.
    const targetWins = resolveNavigationTarget(navArch, 'ops-only', {
      perspectiveId: 'logical',
      collapsed: new Set(),
      viewArch,
      hasActiveFlow: true,
      allowedPerspectives: ['logical'],
      restorePerspectiveId: 'logical',
      zoomToReadable: true,
    })
    expect(targetWins.exitFlow).toBe(true)
    expect(targetWins.perspectiveId).toBe('ops')
  })
})

describe('resolveFocusNodeIds', () => {
  const focusArch = parseArchitecture(`schemaVersion: "2.0"
document: { id: d, name: D }
components:
  - { id: api, name: API }
  - { id: db, name: DB }
  - { id: hidden, name: Hidden, perspectives: [ops] }
perspectives:
  - id: logical
    name: Logical
    default: true
    groups:
      - { id: core, name: Core, members: [api, db] }
  - id: ops
    name: Ops
    allowMultiple: true
    includeUngrouped: false
    groups:
      - { id: us, name: US, members: [api, hidden] }
      - { id: eu, name: EU, members: [api] }
connections:
  - { id: api-db, from: api, to: db }
flows:
  - id: f1
    name: F1
    steps:
      - { connection: api-db }
`).architecture!

  it('resolves components and groups in the active perspective and skips hidden IDs', () => {
    expect(resolveFocusNodeIds(focusArch, ['api', 'core', 'hidden', 'us'], { perspectiveId: 'logical' })).toEqual([
      'core',
      'api',
    ])
  })

  it('expands multi-instance components to all visible placements', () => {
    expect(resolveFocusNodeIds(focusArch, ['api', 'db'], { perspectiveId: 'ops' })).toEqual(['api::us', 'api::eu'])
  })

  it('filters focus IDs by active flow and returns empty when none are visible', () => {
    const flow = focusArch.flows.f1
    expect(resolveFocusNodeIds(focusArch, ['api', 'hidden'], { perspectiveId: 'logical', flow })).toEqual(['api'])
    expect(resolveFocusNodeIds(focusArch, ['hidden'], { perspectiveId: 'logical', flow })).toEqual([])
  })
})
