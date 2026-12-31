import { describe, expect, it } from 'vitest'
import fixture from './test-fixtures/connection-routing.yaml?raw'
import { projectGraph, type GNode } from './graph'
import { computeLayout, LAYOUTS } from './layout'
import { parseArchitecture } from './parse'
import {
  ROUTE_CLEARANCE,
  SOURCE_ATTACHMENT_MAX_DRIFT,
  nearestRoutePoint,
  pickNearestRoute,
  routeConnections,
  routeLength,
  routePath,
  routePoint,
  type RoutePoint,
  type RouteRect,
} from './connectionRouting'

const rect = (cx: number, cy: number, hw = 10, hh = 10): RouteRect => ({ cx, cy, hw, hh })
const isOnBorder = (r: RouteRect, p: RoutePoint, tol = 1e-4): boolean => {
  const left = r.cx - r.hw
  const right = r.cx + r.hw
  const top = r.cy - r.hh
  const bottom = r.cy + r.hh
  const onHorizontal = (Math.abs(p.y - top) <= tol || Math.abs(p.y - bottom) <= tol) && p.x >= left - tol && p.x <= right + tol
  const onVertical = (Math.abs(p.x - left) <= tol || Math.abs(p.x - right) <= tol) && p.y >= top - tol && p.y <= bottom + tol
  return onHorizontal || onVertical
}
const properlyIntersects = (
  [a, b]: readonly [RoutePoint, RoutePoint],
  [c, d]: readonly [RoutePoint, RoutePoint],
): boolean => {
  const orientation = (p: RoutePoint, q: RoutePoint, r: RoutePoint) =>
    (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x)
  return orientation(a, b, c) * orientation(a, b, d) < 0 &&
    orientation(c, d, a) * orientation(c, d, b) < 0
}

describe('connection attachment routing', () => {
  it('always returns exactly two attachment points', () => {
    const routes = routeConnections(
      [
        { id: 'a', source: 'source', target: 'a-target' },
        { id: 'b', source: 'source', target: 'b-target' },
      ],
      new Map([
        ['source', rect(0, 0, 20, 30)],
        ['a-target', rect(300, 0)],
        ['b-target', rect(300, 5)],
      ]),
    )
    for (const route of routes.values()) expect(route.points).toHaveLength(2)
  })

  it('fans crowded shared endpoint attachments along the same face', () => {
    const edges = [
      { id: 'top', source: 'source', target: 'top-target' },
      { id: 'middle', source: 'source', target: 'middle-target' },
      { id: 'bottom', source: 'source', target: 'bottom-target' },
    ]
    const rects = new Map([
      ['source', rect(0, 0, 20, 30)],
      ['top-target', rect(300, -30, 10, 30)],
      ['middle-target', rect(300, 0, 10, 30)],
      ['bottom-target', rect(300, 30, 10, 30)],
    ])
    const routes = routeConnections(edges, rects)
    const starts = [...routes.values()].map((route) => route.points[0].y).sort((a, b) => a - b)
    expect(starts[1] - starts[0]).toBeGreaterThanOrEqual(ROUTE_CLEARANCE)
    expect(starts[2] - starts[1]).toBeGreaterThanOrEqual(ROUTE_CLEARANCE)
    for (const edge of edges) {
      const route = routes.get(edge.id)!
      const natural = routeConnections([edge], rects).get(edge.id)!
      expect(route.sourceFace).toBe('right')
      expect(route.points[0].x).toBe(20)
      expect(route.points[1].x - route.points[0].x).toBeCloseTo(natural.points[1].x - natural.points[0].x)
      expect(route.points[1].y - route.points[0].y).toBeCloseTo(natural.points[1].y - natural.points[0].y)
    }
  })

  it('leaves isolated attachments at their natural center-directed positions', () => {
    const rects = new Map<string, RouteRect>([
      ['source', rect(0, 0, 20, 40)],
      ['top-target', rect(300, -100)],
      ['bottom-target', rect(300, 100)],
    ])
    const alone = routeConnections([{ id: 'top', source: 'source', target: 'top-target' }], rects)
    const together = routeConnections(
      [
        { id: 'top', source: 'source', target: 'top-target' },
        { id: 'bottom', source: 'source', target: 'bottom-target' },
      ],
      rects,
    )
    expect(together.get('top')!.points[0]).toEqual(alone.get('top')!.points[0])
  })

  it('combines incoming and outgoing connections in one attachment cluster', () => {
    const routes = routeConnections(
      [
        { id: 'outgoing', source: 'left', target: 'right', hasReverse: true },
        { id: 'incoming', source: 'right', target: 'left', hasReverse: true },
      ],
      new Map([
        ['left', rect(0, 0, 20, 30)],
        ['right', rect(300, 0, 20, 30)],
      ]),
    )
    const leftAttachments = [routes.get('outgoing')!.points[0], routes.get('incoming')!.points[1]]
    expect(Math.abs(leftAttachments[0].y - leftAttachments[1].y)).toBe(28)
  })

  it('keeps crowded bidirectional attachments strictly on component borders even near corners', () => {
    // Wide component where the center-to-center line exits on the right face near the bottom-right corner,
    // while the 14px bidirectional offset shifts one direction onto the bottom face.
    const rects = new Map<string, RouteRect>([
      ['odms', rect(0, 0, 97.5, 30)],
      ['vwms', rect(400, 115, 97.5, 30)],
      ['peer-a', rect(400, 95, 97.5, 30)],
      ['peer-b', rect(400, 105, 97.5, 30)],
      ['peer-c', rect(400, 120, 97.5, 30)],
      ['peer-d', rect(350, 140, 97.5, 30)],
      ['peer-e', rect(400, 0, 97.5, 30)],
      ['peer-f', rect(400, -100, 97.5, 30)],
    ])
    const edges = [
      { id: 'odms-to-vwms', source: 'odms', target: 'vwms', hasReverse: true },
      { id: 'vwms-to-odms', source: 'vwms', target: 'odms', hasReverse: true },
      { id: 'odms-to-a', source: 'odms', target: 'peer-a' },
      { id: 'odms-to-b', source: 'odms', target: 'peer-b' },
      { id: 'odms-to-c', source: 'odms', target: 'peer-c' },
      { id: 'odms-to-d', source: 'odms', target: 'peer-d' },
      { id: 'odms-to-e', source: 'odms', target: 'peer-e' },
      { id: 'odms-to-f', source: 'odms', target: 'peer-f' },
    ]
    const routes = routeConnections(edges, rects, { separateCrowdedConnections: true })
    for (const edge of edges) {
      const route = routes.get(edge.id)!
      const sr = rects.get(edge.source)!
      const tr = rects.get(edge.target)!
      expect(isOnBorder(sr, route.points[0])).toBe(true)
      expect(isOnBorder(tr, route.points[1])).toBe(true)
    }
    const forward = routes.get('odms-to-vwms')!
    expect(forward.sourceFace).toBe('bottom')
    expect(forward.points[0].y).toBeCloseTo(30, 6)
  })

  it('clamps crowded same-face bidirectional attachments within the face border', () => {
    const rects = new Map<string, RouteRect>([
      ['a', rect(0, 0, 97.5, 30)],
      ['b', rect(400, -100, 97.5, 30)],
      ['c1', rect(400, -90, 97.5, 30)],
      ['c2', rect(400, -95, 97.5, 30)],
      ['c3', rect(400, -105, 97.5, 30)],
      ['c4', rect(400, -110, 97.5, 30)],
    ])
    const edges = [
      { id: 'a-to-b', source: 'a', target: 'b', hasReverse: true },
      { id: 'b-to-a', source: 'b', target: 'a', hasReverse: true },
      { id: 'a-to-c1', source: 'a', target: 'c1' },
      { id: 'a-to-c2', source: 'a', target: 'c2' },
      { id: 'a-to-c3', source: 'a', target: 'c3' },
      { id: 'a-to-c4', source: 'a', target: 'c4' },
    ]
    const routes = routeConnections(edges, rects, { separateCrowdedConnections: true })
    for (const edge of edges) {
      const route = routes.get(edge.id)!
      expect(isOnBorder(rects.get(edge.source)!, route.points[0])).toBe(true)
      expect(isOnBorder(rects.get(edge.target)!, route.points[1])).toBe(true)
    }
  })

  it('distributes an overfull cluster across the usable face without adding points', () => {
    const edges = Array.from({ length: 20 }, (_, i) => ({ id: `e${i}`, source: 'source', target: `t${i}` }))
    const rects = new Map<string, RouteRect>([['source', rect(0, 0, 20, 30)]])
    for (let i = 0; i < edges.length; i++) {
      rects.set(`t${i}`, rect(400, i * 0.1))
    }
    const routes = routeConnections(edges, rects)
    const ys = [...routes.values()].map((route) => route.points[0].y)
    expect(Math.min(...ys)).toBe(-20)
    expect(Math.max(...ys)).toBe(20)
    for (const route of routes.values()) expect(route.points).toHaveLength(2)
  })

  it('keeps natural attachment points when crowded-connection separation is disabled', () => {
    const edges = [
      { id: 'upper', source: 'source', target: 'upper-target' },
      { id: 'lower', source: 'source', target: 'lower-target' },
    ]
    const rects = new Map([
      ['source', rect(0, 0, 20, 30)],
      ['upper-target', rect(300, -2, 10, 30)],
      ['lower-target', rect(300, 2, 10, 30)],
    ])
    const separated = routeConnections(edges, rects)
    const natural = routeConnections(edges, rects, { separateCrowdedConnections: false })

    for (const edge of edges) {
      expect(natural.get(edge.id)).toEqual(routeConnections([edge], rects).get(edge.id))
    }
    expect(separated).not.toEqual(natural)
  })

  it('keeps outgoing attachments near the center of the source face', () => {
    const edges = Array.from({ length: 20 }, (_, i) => ({ id: `e${i}`, source: 'source', target: `t${i}` }))
    const rects = new Map<string, RouteRect>([['source', rect(0, 0, 100, 30)]])
    for (let i = 0; i < edges.length; i++) rects.set(`t${i}`, rect(i * 0.2, 400, 20, 30))
    const routes = routeConnections(edges, rects)
    for (const edge of edges) {
      const source = routes.get(edge.id)!.points[0]
      expect(Math.abs(source.x)).toBeLessThanOrEqual(SOURCE_ATTACHMENT_MAX_DRIFT + 1e-6)
    }
  })

  it('matches the target offset to the final crowded source offset when clearance permits', () => {
    const targets = [
      { id: 'far-left', x: -250, y: 200 },
      { id: 'left', x: -150, y: 200 },
      { id: 'payment', x: 15, y: 105 },
      { id: 'right', x: 100, y: 200 },
      { id: 'far-right', x: 200, y: 200 },
    ]
    const edges = targets.map((target) => ({ id: `to-${target.id}`, source: 'billing', target: target.id }))
    const rects = new Map<string, RouteRect>([['billing', rect(0, 0, 100, 30)]])
    for (const target of targets) rects.set(target.id, rect(target.x, target.y, 100, 30))
    const route = routeConnections(edges, rects).get('to-payment')!
    const naturalSourceX = (15 * 30) / 105
    const naturalTargetX = 15 - naturalSourceX

    expect(route.sourceFace).toBe('bottom')
    expect(route.targetFace).toBe('top')
    expect(route.points[0].x - naturalSourceX).toBeCloseTo(route.points[1].x - naturalTargetX, 6)
  })

  it('orders outgoing attachments by target position so lines from one source cannot cross', () => {
    const outgoing = Array.from({ length: 7 }, (_, i) => ({
      id: `out-${i}`,
      source: 'source',
      target: `target-${i}`,
    }))
    const incoming = Array.from({ length: 3 }, (_, i) => ({
      id: `in-${i}`,
      source: `incoming-${i}`,
      target: 'source',
    }))
    const rects = new Map<string, RouteRect>([['source', rect(0, 0, 100, 30)]])
    for (let i = 0; i < outgoing.length; i++) rects.set(`target-${i}`, rect(400, -30 + i * 10, 20, 30))
    for (let i = 0; i < incoming.length; i++) rects.set(`incoming-${i}`, rect(300, -5 + i * 5, 20, 30))
    const routes = routeConnections([...outgoing, ...incoming], rects)
    const starts = outgoing.map((edge) => routes.get(edge.id)!.points[0].y)
    for (let i = 1; i < starts.length; i++) expect(starts[i]).toBeGreaterThan(starts[i - 1])
  })

  it('prevents outgoing intersections when targets are at different distances', () => {
    const targets = [
      { x: -200, y: -400 },
      { x: -100, y: -200 },
      { x: 50, y: -500 },
      { x: 150, y: -250 },
      { x: 250, y: -600 },
    ]
    const edges = targets.map((_, i) => ({ id: `edge-${i}`, source: 'source', target: `target-${i}` }))
    const rects = new Map<string, RouteRect>([['source', rect(0, 0, 100, 30)]])
    targets.forEach((target, i) => rects.set(`target-${i}`, rect(target.x, target.y, 20, 30)))
    const routes = routeConnections(edges, rects)
    const segments = edges.map((edge) => routes.get(edge.id)!.points)
    for (let i = 0; i < segments.length; i++) {
      for (let j = i + 1; j < segments.length; j++) {
        expect(properlyIntersects(segments[i], segments[j])).toBe(false)
      }
    }
  })

  it('repositions an incoming attachment when that removes a crossing', () => {
    const edges = [
      { id: 'near', source: 'near-source', target: 'target' },
      { id: 'far', source: 'far-source', target: 'target' },
    ]
    const routes = routeConnections(
      edges,
      new Map([
        ['near-source', rect(-163, -447, 20, 20)],
        ['far-source', rect(-259, -519, 20, 20)],
        ['target', rect(0, 0, 100, 30)],
      ]),
    )
    const near = routes.get('near')!
    const far = routes.get('far')!
    expect(properlyIntersects(near.points, far.points)).toBe(false)
  })

  it('separates incoming lines that nearly intersect just before their shared target', () => {
    const routes = routeConnections(
      [
        { id: 'app', source: 'app', target: 'auth' },
        { id: 'gateway', source: 'gateway', target: 'auth' },
      ],
      new Map([
        ['app', rect(352, 1650, 0, 0)],
        ['gateway', rect(583.5, 900, 0, 0)],
        ['auth', rect(328.5, 1725, 100, 30)],
      ]),
    )
    const app = routes.get('app')!
    const gateway = routes.get('gateway')!
    const endpointDistances = [
      nearestRoutePoint(gateway, 'straight', app.points[0]).distance,
      nearestRoutePoint(gateway, 'straight', app.points[1]).distance,
      nearestRoutePoint(app, 'straight', gateway.points[0]).distance,
      nearestRoutePoint(app, 'straight', gateway.points[1]).distance,
    ]

    expect(app.targetFace).toBe('top')
    expect(gateway.targetFace).toBe('top')
    expect(Math.min(...endpointDistances)).toBeGreaterThanOrEqual(ROUTE_CLEARANCE - 1e-6)
  })

  it('ignores unrelated component and group rectangles', () => {
    const edges = [{ id: 'connection', source: 'source', target: 'target' }]
    const base = new Map<string, RouteRect>([
      ['source', rect(0, 0)],
      ['target', rect(300, 0)],
    ])
    const withObstacle = new Map(base)
    withObstacle.set('unrelated', rect(150, 0, 80, 80))
    expect(routeConnections(edges, withObstacle)).toEqual(routeConnections(edges, base))
  })

  it('uses the original single-segment and single-curve shapes with consistent geometry operations', () => {
    const routes = routeConnections(
      [
        { id: 'a', source: 'as', target: 'at' },
        { id: 'b', source: 'bs', target: 'bt' },
      ],
      new Map([
        ['as', rect(0, 0)],
        ['at', rect(400, 0)],
        ['bs', rect(0, 5)],
        ['bt', rect(400, 5)],
      ]),
    )
    const route = routes.get('a')!
    expect(routePath(route, 'straight')).toMatch(/^M[^C]+ L/)
    expect(routePath(route, 'sinusoid').match(/C/g)).toHaveLength(1)
    for (const style of ['straight', 'sinusoid'] as const) {
      const midpoint = routePoint(route, style, 0.5)
      const nearest = nearestRoutePoint(route, style, midpoint)
      expect(nearest.distance).toBeLessThan(0.001)
      expect(nearest.t).toBeCloseTo(0.5, 1)
      expect(routeLength(route, style)).toBeGreaterThan(375)
      expect(routePath(route, style)).not.toMatch(/NaN|Infinity/)
    }
  })

  it('picks the nearest route statelessly and falls back to the targeted top path on an exact tie', () => {
    const routes = routeConnections(
      [
        { id: 'upper', source: 'us', target: 'ut' },
        { id: 'lower', source: 'ls', target: 'lt' },
      ],
      new Map([
        ['us', rect(0, 0)],
        ['ut', rect(300, 0)],
        ['ls', rect(0, 6)],
        ['lt', rect(300, 6)],
      ]),
    )
    const candidates = [...routes].map(([id, route]) => ({ id, route, style: 'straight' as const }))
    expect(pickNearestRoute(candidates, { x: 150, y: 1 }, 'lower')).toBe('upper')
    expect(pickNearestRoute(candidates, { x: 150, y: 3 }, 'lower')).toBe('lower')
    expect(pickNearestRoute(candidates, { x: 150, y: 3 }, 'upper')).toBe('upper')
    expect(pickNearestRoute(candidates, { x: 150, y: 0 }, 'upper', ROUTE_CLEARANCE, 'lower')).toBe('lower')
  })
})

function absoluteRects(nodes: GNode[], boxes: Awaited<ReturnType<typeof computeLayout>>): Map<string, RouteRect> {
  const byId = new Map(nodes.map((node) => [node.id, node]))
  const origins = new Map<string, { x: number; y: number }>()
  const origin = (id: string): { x: number; y: number } => {
    const cached = origins.get(id)
    if (cached) return cached
    const node = byId.get(id)!
    const box = boxes.get(id)!
    const parent = node.parentId ? origin(node.parentId) : { x: 0, y: 0 }
    const value = { x: parent.x + box.x, y: parent.y + box.y }
    origins.set(id, value)
    return value
  }
  return new Map(
    nodes.map((node) => {
      const box = boxes.get(node.id)!
      const pos = origin(node.id)
      return [node.id, { cx: pos.x + box.width / 2, cy: pos.y + box.height / 2, hw: box.width / 2, hh: box.height / 2 }]
    }),
  )
}

describe('routing fixture layout matrix', () => {
  it('produces finite, self-consistent routes for all 38 layouts and both connector styles', async () => {
    const parsed = parseArchitecture(fixture)
    expect(parsed.diagnostics.filter((d) => d.severity === 'error')).toEqual([])
    const graph = projectGraph(parsed.architecture!, new Set(), 'logical')
    let checked = 0
    for (const { id: layout } of LAYOUTS) {
      const boxes = await computeLayout(graph.nodes, graph.edges, layout)
      const rects = absoluteRects(graph.nodes, boxes)
      const routes = routeConnections(graph.edges, rects)
      expect(routes.size).toBe(graph.edges.length)
      for (const edge of graph.edges) {
        const route = routes.get(edge.id)!
        expect(isOnBorder(rects.get(edge.source)!, route.points[0])).toBe(true)
        expect(isOnBorder(rects.get(edge.target)!, route.points[1])).toBe(true)
      }
      for (const style of ['straight', 'sinusoid'] as const) {
        for (const route of routes.values()) {
          const path = routePath(route, style)
          const midpoint = routePoint(route, style, 0.5)
          expect(path).toMatch(/^M/)
          expect(path).not.toMatch(/NaN|Infinity/)
          expect(nearestRoutePoint(route, style, midpoint).distance).toBeLessThan(0.001)
          expect(route.points).toHaveLength(2)
          expect(style === 'straight' ? path.match(/L/g)?.length : path.match(/C/g)?.length).toBe(1)
        }
        checked++
      }
    }
    expect(checked).toBe(76)
  }, 30_000)

  it('routes the fixture with its nested corridor group collapsed', async () => {
    const { architecture } = parseArchitecture(fixture)
    const graph = projectGraph(architecture!, new Set(['corridor-group']), 'logical')
    const boxes = await computeLayout(graph.nodes, graph.edges, 'stress+layered-down')
    const routes = routeConnections(graph.edges, absoluteRects(graph.nodes, boxes))
    expect(routes.size).toBe(graph.edges.length)
  })
})
