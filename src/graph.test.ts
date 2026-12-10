import { describe, expect, it } from 'vitest'
import { parseArchitecture } from './parse'
import { filterByFlow, projectGraph } from './graph'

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
})
