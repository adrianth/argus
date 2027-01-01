import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { Position } from '@xyflow/react'
import { describe, expect, it } from 'vitest'
import {
  CONNECTOR_STYLES,
  EdgeBadges,
  computeEdgeLabelOffsets,
  edgeEndpoints,
  edgeLabelPlacements,
  edgeLabelPosition,
  edgeMotionTiming,
  edgePath,
  edgePathPoint,
  endpointSummary,
  estimateEdgeLabelSize,
  fitTextBatch,
  getSinusoidPath,
  hasVisibleEdgeLabel,
  isEdgeLabelInView,
  isEdgeLabelSelected,
  isOptionEdgeNavigateEvent,
  isPointInEdgeLabelBox,
  nearestEdgePathPoint,
  rectFace,
  resolveEdgeHoverInfoVisibility,
  type ConnectorStyle,
  type EdgeLabelLayoutOptions,
  type FloatingEdgeData,
  type Rect,
} from './FloatingEdge'
import { nodeNameRect } from '../layout'
import { routeConnections } from '../connectionRouting'
import { LifecycleBadge } from './nodes'

const parseSeconds = (v?: string) => (v ? parseFloat(v) : 0)

describe('edgeMotionTiming', () => {
  it('clamps duration between 1.20s and 2.80s', () => {
    expect(edgeMotionTiming(50, 'b', 'a', false).dur).toBe('1.20s')
    expect(edgeMotionTiming(330, 'b', 'a', false).dur).toBe('1.50s')
    expect(edgeMotionTiming(1000, 'b', 'a', false).dur).toBe('2.80s')
  })

  it('staggers different edges deterministically with non-positive begin offsets within the cycle', () => {
    const t1 = edgeMotionTiming(330, 'api', 'db', false)
    const t2 = edgeMotionTiming(330, 'api', 'cache', false)
    const t3 = edgeMotionTiming(330, 'api', 'queue', false)

    expect(t1).toEqual(edgeMotionTiming(330, 'api', 'db', false))
    expect(new Set([t1.begin, t2.begin, t3.begin]).size).toBe(3)
    for (const t of [t1, t2, t3]) {
      const begin = parseSeconds(t.begin)
      expect(begin).toBeLessThanOrEqual(0)
      expect(begin).toBeGreaterThan(-1.5)
    }
  })

  it('keeps bidirectional pairs half a cycle apart', () => {
    const forward = edgeMotionTiming(330, 'api', 'db', true)
    const reverse = edgeMotionTiming(330, 'db', 'api', true)
    const diff = Math.abs(parseSeconds(forward.begin) - parseSeconds(reverse.begin))
    expect(diff).toBeCloseTo(0.75, 2)
  })
})

describe('isEdgeLabelSelected', () => {
  it('selects all labels on a selected edge when activeStep is unset', () => {
    expect(isEdgeLabelSelected(true, undefined, undefined)).toBe(true)
    expect(isEdgeLabelSelected(true, undefined, '1')).toBe(true)
    expect(isEdgeLabelSelected(false, undefined, '1')).toBe(false)
  })

  it('selects only the matching step label when activeStep is set', () => {
    expect(isEdgeLabelSelected(true, 2, 1)).toBe(false)
    expect(isEdgeLabelSelected(true, 2, 2)).toBe(true)
    expect(isEdgeLabelSelected(true, 2, 5)).toBe(false)
    expect(isEdgeLabelSelected(false, 2, 2)).toBe(false)
  })
})

describe('edge lifecycle badge', () => {
  it('renders P, D, and H badges and omits current or unset lifecycle', () => {
    const proposed = renderToStaticMarkup(createElement(LifecycleBadge, { lifecycle: 'proposed', className: 'edge-lifecycle' }))
    expect(proposed).toContain('class="edge-lifecycle lifecycle-proposed"')
    expect(proposed).toContain('>P<')

    const deprecated = renderToStaticMarkup(createElement(LifecycleBadge, { lifecycle: 'deprecated', className: 'edge-lifecycle' }))
    expect(deprecated).toContain('class="edge-lifecycle lifecycle-deprecated"')
    expect(deprecated).toContain('>D<')

    const historical = renderToStaticMarkup(createElement(LifecycleBadge, { lifecycle: 'historical', className: 'edge-lifecycle' }))
    expect(historical).toContain('class="edge-lifecycle lifecycle-historical"')
    expect(historical).toContain('>H<')

    expect(renderToStaticMarkup(createElement(LifecycleBadge, { lifecycle: 'current', className: 'edge-lifecycle' }))).toBe('')
    expect(renderToStaticMarkup(createElement(LifecycleBadge, { className: 'edge-lifecycle' }))).toBe('')
  })
})

describe('edge confidence and paired badges', () => {
  it('renders confidence badges independently and places confidence after lifecycle', () => {
    expect(
      renderToStaticMarkup(
        createElement(EdgeBadges, { lifecycle: 'proposed', confidence: 'verified' }),
      ),
    ).toBe('')

    for (const confidence of ['verified', 'documented', 'inferred', 'unknown'] as const) {
      const html = renderToStaticMarkup(
        createElement(EdgeBadges, { confidence, showConfidence: true }),
      )
      expect(html).toContain('class="edge-badges"')
      expect(html).toContain(`class="edge-confidence confidence-${confidence}"`)
      expect(html).toContain(`title="Confidence: ${confidence}"`)
      expect(html).toContain('<svg')
      expect(html).not.toContain('edge-lifecycle')
    }

    const currentPlusConfidence = renderToStaticMarkup(
      createElement(EdgeBadges, {
        lifecycle: 'current',
        confidence: 'inferred',
        showLifecycle: true,
        showConfidence: true,
      }),
    )
    expect(currentPlusConfidence).not.toContain('edge-lifecycle')
    expect(currentPlusConfidence).toContain('edge-confidence confidence-inferred')

    const stacked = renderToStaticMarkup(
      createElement(EdgeBadges, {
        lifecycle: 'deprecated',
        confidence: 'documented',
        showLifecycle: true,
        showConfidence: true,
      }),
    )
    expect(stacked).toContain('class="edge-badges"')
    const lcIndex = stacked.indexOf('edge-lifecycle lifecycle-deprecated')
    const cfIndex = stacked.indexOf('edge-confidence confidence-documented')
    expect(lcIndex).toBeGreaterThan(-1)
    expect(cfIndex).toBeGreaterThan(lcIndex)
  })

  it('shows unlabeled edge pill when a confidence or lifecycle badge is visible', () => {
    expect(hasVisibleEdgeLabel({ connectionIds: ['c1'], confidence: 'verified' })).toBe(false)
    expect(
      hasVisibleEdgeLabel({ connectionIds: ['c1'], confidence: 'verified', showConfidenceBadges: true }),
    ).toBe(true)
    expect(
      hasVisibleEdgeLabel({ connectionIds: ['c1'], lifecycle: 'current', showLifecycleBadges: true }),
    ).toBe(false)
  })
})

function assertLabelsClear(sr: Rect, tr: Rect, forward: FloatingEdgeData, reverse: FloatingEdgeData) {
  const [sx1, sy1, tx1, ty1] = edgeEndpoints(sr, tr, true)
  const [sx2, sy2, tx2, ty2] = edgeEndpoints(tr, sr, true)
  const [lx1, ly1] = edgeLabelPosition(sr, tr, sx1, sy1, tx1, ty1, forward)
  const [lx2, ly2] = edgeLabelPosition(tr, sr, sx2, sy2, tx2, ty2, reverse)
  const s1 = estimateEdgeLabelSize(forward, forward.showLifecycleBadges, forward.showConfidenceBadges)
  const s2 = estimateEdgeLabelSize(reverse, reverse.showLifecycleBadges, reverse.showConfidenceBadges)
  const clearsX = Math.abs(lx1 - lx2) >= (s1.width + s2.width) / 2
  const clearsY = Math.abs(ly1 - ly2) >= (s1.height + s2.height) / 2
  expect(clearsX || clearsY).toBe(true)
}

describe('bidirectional edge label positioning', () => {
  it('separates labels when one node is upper-left and the other is bottom-right', () => {
    const upperLeft: Rect = { cx: 100, cy: 100, hw: 100, hh: 35 }
    const bottomRight: Rect = { cx: 300, cy: 240, hw: 100, hh: 30 }
    const forward: FloatingEdgeData = {
      connectionIds: ['c1'],
      hasReverse: true,
      label: 'Offer change notification',
      reverseLabel: { label: 'Read offer propositions' },
    }
    const reverse: FloatingEdgeData = {
      connectionIds: ['c2'],
      hasReverse: true,
      label: 'Read offer propositions',
      reverseLabel: { label: 'Offer change notification' },
    }
    assertLabelsClear(upperLeft, bottomRight, forward, reverse)
  })

  it('separates labels when one node is upper-right and the other is bottom-left', () => {
    const upperRight: Rect = { cx: 300, cy: 100, hw: 100, hh: 35 }
    const bottomLeft: Rect = { cx: 100, cy: 240, hw: 100, hh: 30 }
    const forward: FloatingEdgeData = {
      connectionIds: ['c1'],
      hasReverse: true,
      label: 'Offer change notification',
      reverseLabel: { label: 'Read offer propositions' },
    }
    const reverse: FloatingEdgeData = {
      connectionIds: ['c2'],
      hasReverse: true,
      label: 'Read offer propositions',
      reverseLabel: { label: 'Offer change notification' },
    }
    assertLabelsClear(upperRight, bottomLeft, forward, reverse)
  })

  it('separates labels for vertical and horizontal bidirectional pairs', () => {
    const top: Rect = { cx: 100, cy: 50, hw: 100, hh: 30 }
    const bottom: Rect = { cx: 100, cy: 250, hw: 100, hh: 30 }
    const left: Rect = { cx: 100, cy: 100, hw: 100, hh: 30 }
    const right: Rect = { cx: 400, cy: 100, hw: 100, hh: 30 }
    const a: FloatingEdgeData = { connectionIds: ['c1'], hasReverse: true, label: 'Request payload', reverseLabel: { label: 'Response payload' } }
    const b: FloatingEdgeData = { connectionIds: ['c2'], hasReverse: true, label: 'Response payload', reverseLabel: { label: 'Request payload' } }
    assertLabelsClear(top, bottom, a, b)
    assertLabelsClear(left, right, a, b)
  })

  it('restores sourceward label separation on routed near-horizontal bidirectional pairs', () => {
    const left: Rect = { cx: 100, cy: 100, hw: 100, hh: 30 }
    const right: Rect = { cx: 500, cy: 112, hw: 100, hh: 30 }
    const routes = routeConnections(
      [
        { id: 'forward', source: 'left', target: 'right', hasReverse: true },
        { id: 'reverse', source: 'right', target: 'left', hasReverse: true },
      ],
      new Map([
        ['left', left],
        ['right', right],
      ]),
    )
    const forward: FloatingEdgeData = {
      connectionIds: ['forward'],
      hasReverse: true,
      label: 'Forward near-horizontal request',
      reverseLabel: { label: 'Reverse near-horizontal response' },
      route: routes.get('forward'),
      reverseRoute: routes.get('reverse'),
    }
    const reverse: FloatingEdgeData = {
      connectionIds: ['reverse'],
      hasReverse: true,
      label: 'Reverse near-horizontal response',
      reverseLabel: { label: 'Forward near-horizontal request' },
      route: routes.get('reverse'),
      reverseRoute: routes.get('forward'),
    }
    assertLabelsClear(left, right, forward, reverse)
  })

  it('separates asymmetric-length labels without leaving the shorter one unshifted', () => {
    const upperLeft: Rect = { cx: 100, cy: 100, hw: 100, hh: 35 }
    const bottomRight: Rect = { cx: 300, cy: 240, hw: 100, hh: 30 }
    const forward: FloatingEdgeData = {
      connectionIds: ['c1'],
      hasReverse: true,
      label: 'Offer change notification',
      reverseLabel: { label: 'ACK' },
    }
    const reverse: FloatingEdgeData = {
      connectionIds: ['c2'],
      hasReverse: true,
      label: 'ACK',
      reverseLabel: { label: 'Offer change notification' },
    }
    assertLabelsClear(upperLeft, bottomRight, forward, reverse)
  })

  it('keeps label centered on the midpoint when the reverse edge has no visible label', () => {
    const upperLeft: Rect = { cx: 100, cy: 100, hw: 100, hh: 35 }
    const bottomRight: Rect = { cx: 300, cy: 240, hw: 100, hh: 30 }
    const [sx, sy, tx, ty] = edgeEndpoints(upperLeft, bottomRight, true)
    const [lx, ly] = edgeLabelPosition(upperLeft, bottomRight, sx, sy, tx, ty, {
      connectionIds: ['c1'],
      hasReverse: true,
      label: 'Offer change notification',
      reverseLabel: {},
    })
    expect(lx).toBeCloseTo((sx + tx) / 2, 5)
    expect(ly).toBeCloseTo((sy + ty) / 2, 5)
  })

  it('keeps side-by-side labels centered when they clear vertically', () => {
    const left: Rect = { cx: 100, cy: 100, hw: 100, hh: 35 }
    const right: Rect = { cx: 450, cy: 108, hw: 100, hh: 30 }
    const forward: FloatingEdgeData = {
      connectionIds: ['c1'],
      hasReverse: true,
      label: 'Remove LP offers on restrict',
      lifecycle: 'proposed',
      showLifecycleBadges: true,
      reverseLabel: { label: 'Loyalty user offers' },
    }
    const reverse: FloatingEdgeData = {
      connectionIds: ['c2'],
      hasReverse: true,
      label: 'Loyalty user offers',
      showLifecycleBadges: true,
      reverseLabel: { label: 'Remove LP offers on restrict', lifecycle: 'proposed' },
    }
    const [sx1, sy1, tx1, ty1] = edgeEndpoints(left, right, true)
    const [lx1, ly1] = edgeLabelPosition(left, right, sx1, sy1, tx1, ty1, forward)
    expect(lx1).toBeCloseTo((sx1 + tx1) / 2, 5)
    expect(ly1).toBeCloseTo((sy1 + ty1) / 2, 5)

    const [sx2, sy2, tx2, ty2] = edgeEndpoints(right, left, true)
    const [lx2, ly2] = edgeLabelPosition(right, left, sx2, sy2, tx2, ty2, reverse)
    expect(lx2).toBeCloseTo((sx2 + tx2) / 2, 5)
    expect(ly2).toBeCloseTo((sy2 + ty2) / 2, 5)
  })

  it('accounts for max-width wrapping when estimating label size', () => {
    const shortSize = estimateEdgeLabelSize({ label: 'Short' })
    const wrappedSize = estimateEdgeLabelSize({ label: 'Very long bidirectional edge label that wraps onto two lines' })
    expect(shortSize.width).toBeLessThan(220)
    // Text column capped at 220px, plus 16px horizontal padding and border.
    expect(wrappedSize.width).toBe(220 + 16)
    expect(wrappedSize.height).toBeGreaterThan(shortSize.height)
  })

  it('adds badge slots beside a capped label instead of counting them against the text cap', () => {
    const label = 'A very long connection name that always wraps onto a second line in the label'
    const bare = estimateEdgeLabelSize({ label })
    const badged = estimateEdgeLabelSize({ label, lifecycle: 'deprecated', confidence: 'documented' }, true, true)
    // Two badge slots of 3 chars (6px each) beside the 220px text column.
    expect(badged.width).toBe(bare.width + 2 * 3 * 6)
    expect(badged.height).toBe(bare.height)
  })
})

describe('hover label positioning and endpoint summary', () => {
  it('keeps the label at its midpoint and adds a copy with the info box on the line nearest hoverPoint while hoverDetails is active', () => {
    const sr: Rect = { cx: 0, cy: 0, hw: 50, hh: 25 }
    const tr: Rect = { cx: 300, cy: 0, hw: 50, hh: 25 }
    const [sx, sy, tx, ty] = edgeEndpoints(sr, tr, false)
    const mid = { x: (sx + tx) / 2, y: (sy + ty) / 2 }
    const hovered: FloatingEdgeData = {
      connectionIds: ['c1'],
      label: 'HTTPS',
      hovered: true,
      hoverDetails: true,
      hoverPoint: { x: 220, y: 18 },
    }
    expect(edgeLabelPlacements(sr, tr, sx, sy, tx, ty, hovered)).toEqual([
      { ...mid, hoverCopy: false, showInfo: false },
      { x: 220, y: 0, hoverCopy: true, showInfo: true },
    ])
    expect(edgeLabelPlacements(sr, tr, sx, sy, tx, ty, { ...hovered, hoverDetails: false })).toEqual([
      { ...mid, hoverCopy: false, showInfo: false },
    ])
    expect(edgeLabelPlacements(sr, tr, sx, sy, tx, ty, { ...hovered, hoverPoint: undefined })).toEqual([
      { ...mid, hoverCopy: false, showInfo: true },
    ])
  })

  it('keeps the original label at its default position even when hovering near it', () => {
    const sr: Rect = { cx: 0, cy: 0, hw: 50, hh: 25 }
    const tr: Rect = { cx: 300, cy: 0, hw: 50, hh: 25 }
    const [sx, sy, tx, ty] = edgeEndpoints(sr, tr, false)
    const mid = (sx + tx) / 2
    const { width } = estimateEdgeLabelSize({ label: 'HTTPS' })
    const at = (x: number): FloatingEdgeData => ({
      connectionIds: ['c1'],
      label: 'HTTPS',
      hoverDetails: true,
      hoverPoint: { x, y: 12 },
    })
    expect(edgeLabelPlacements(sr, tr, sx, sy, tx, ty, at(mid + width - 1))).toEqual([
      { x: mid, y: (sy + ty) / 2, hoverCopy: false, showInfo: false },
      { x: mid + width - 1, y: 0, hoverCopy: true, showInfo: true },
    ])
    expect(edgeLabelPlacements(sr, tr, sx, sy, tx, ty, at(mid + width + 1))).toHaveLength(2)
  })

  it('draws only the pointer copy for unlabeled edges, and nothing when not hovered', () => {
    const sr: Rect = { cx: 0, cy: 0, hw: 50, hh: 25 }
    const tr: Rect = { cx: 200, cy: 0, hw: 50, hh: 25 }
    const [sx, sy, tx, ty] = edgeEndpoints(sr, tr, false)
    const unlabeled: FloatingEdgeData = { connectionIds: ['c1'], hoverDetails: true, hoverPoint: { x: 142, y: 18 } }
    expect(edgeLabelPlacements(sr, tr, sx, sy, tx, ty, unlabeled)).toEqual([
      { x: 142, y: 0, hoverCopy: true, showInfo: true },
    ])
    expect(edgeLabelPlacements(sr, tr, sx, sy, tx, ty, { connectionIds: ['c1'] })).toEqual([])
  })

  it('snaps the hover point onto the edge path for straight and sinusoid connectors', () => {
    const sr: Rect = { cx: 0, cy: 0, hw: 50, hh: 25 }
    const tr: Rect = { cx: 300, cy: 200, hw: 50, hh: 25 }
    const [sx, sy, tx, ty] = edgeEndpoints(sr, tr, false)

    const [ax, ay] = nearestEdgePathPoint(sr, tr, sx, sy, tx, ty, 'straight', { x: 150, y: 60 })
    expect((ax - sx) * (ty - sy) - (ay - sy) * (tx - sx)).toBeCloseTo(0, 6)
    expect(nearestEdgePathPoint(sr, tr, sx, sy, tx, ty, 'straight', { x: -500, y: -500 })).toEqual([sx, sy])

    const onCurve = edgePathPoint(sr, tr, sx, sy, tx, ty, 'sinusoid', 0.3)
    const [bx, by] = nearestEdgePathPoint(sr, tr, sx, sy, tx, ty, 'sinusoid', { x: onCurve[0] + 0.5, y: onCurve[1] - 0.5 })
    expect(Math.hypot(bx - onCurve[0], by - onCurve[1])).toBeLessThan(1)
    for (let i = 0; i <= 20; i++) {
      const [cx, cy] = edgePathPoint(sr, tr, sx, sy, tx, ty, 'sinusoid', i / 20)
      const p = { x: cx + 6, y: cy - 6 }
      const [nx, ny] = nearestEdgePathPoint(sr, tr, sx, sy, tx, ty, 'sinusoid', p)
      expect(Math.hypot(nx - p.x, ny - p.y)).toBeLessThanOrEqual(Math.hypot(cx - p.x, cy - p.y) + 1e-3)
    }
  })

  it('reports whether the default edge label is in view', () => {
    const sr: Rect = { cx: 0, cy: 0, hw: 50, hh: 25 }
    const tr: Rect = { cx: 200, cy: 0, hw: 50, hh: 25 }
    const labeled: FloatingEdgeData = { connectionIds: ['c1'], label: 'HTTPS' }
    const unlabeled: FloatingEdgeData = { connectionIds: ['c2'] }
    const viewport = { x: 200, y: 200, zoom: 1 }
    const size = { width: 800, height: 600 }

    expect(isEdgeLabelInView(sr, tr, labeled, viewport, size)).toBe(true)
    expect(isEdgeLabelInView(sr, tr, unlabeled, viewport, size)).toBe(false)
    expect(isEdgeLabelInView(sr, tr, labeled, { x: -500, y: 200, zoom: 1 }, size)).toBe(false)
    expect(isEdgeLabelInView(sr, tr, labeled, viewport, { width: 0, height: 600 })).toBe(false)
  })

  it('reports whether a flow-space point is inside the default edge label bounding box', () => {
    const sr: Rect = { cx: 0, cy: 0, hw: 50, hh: 25 }
    const tr: Rect = { cx: 200, cy: 0, hw: 50, hh: 25 }
    const labeled: FloatingEdgeData = { connectionIds: ['c1'], label: 'HTTPS' }
    const unlabeled: FloatingEdgeData = { connectionIds: ['c2'] }

    expect(isPointInEdgeLabelBox(sr, tr, labeled, { x: 100, y: 0 })).toBe(true)
    expect(isPointInEdgeLabelBox(sr, tr, labeled, { x: 180, y: 0 })).toBe(false)
    expect(isPointInEdgeLabelBox(sr, tr, labeled, { x: 100, y: 40 })).toBe(false)
    expect(isPointInEdgeLabelBox(sr, tr, unlabeled, { x: 100, y: 0 })).toBe(false)
  })

  it('extracts component and group endpoint summaries', () => {
    expect(endpointSummary(undefined)).toBeNull()
    expect(endpointSummary({ type: 'component', data: { label: 'Orders API', type: 'api' } })).toEqual({
      kind: 'component',
      name: 'Orders API',
      componentType: 'api',
    })
    expect(
      endpointSummary({ type: 'container', data: { label: 'Payments', collapsed: true, memberCount: 3 } }),
    ).toEqual({
      kind: 'container',
      name: 'Payments',
    })
    expect(
      endpointSummary({ type: 'container', data: { label: 'Core', collapsed: false, memberCount: 2 } }),
    ).toEqual({
      kind: 'container',
      name: 'Core',
    })
  })
})

describe('connector styles and edge paths', () => {
  const sr: Rect = { cx: 0, cy: 0, hw: 50, hh: 25 }
  const tr: Rect = { cx: 240, cy: 120, hw: 50, hh: 25 }

  it('determines which face of a rectangle a border point lies on', () => {
    expect(rectFace(sr, 50, 0)).toBe(Position.Right)
    expect(rectFace(sr, -50, 0)).toBe(Position.Left)
    expect(rectFace(sr, 0, 25)).toBe(Position.Bottom)
    expect(rectFace(sr, 0, -25)).toBe(Position.Top)
  })

  it('builds valid SVG paths and finite midpoints for every connector style', () => {
    const [sx, sy, tx, ty] = edgeEndpoints(sr, tr)
    for (const style of CONNECTOR_STYLES) {
      const result = edgePath(sr, tr, sx, sy, tx, ty, style)
      expect(result.path.startsWith('M')).toBe(true)
      expect(Number.isFinite(result.labelX)).toBe(true)
      expect(Number.isFinite(result.labelY)).toBe(true)
    }
    const straight = edgePath(sr, tr, sx, sy, tx, ty, 'straight')
    const sinusoid = edgePath(sr, tr, sx, sy, tx, ty, 'sinusoid')
    expect(straight.path).not.toBe(sinusoid.path)
    expect(sinusoid.path).toContain('C')
  })

  it('computes a symmetric S-curve midpoint for horizontal and vertical sinusoid paths', () => {
    const [hPath, hx, hy] = getSinusoidPath({
      sourceX: 0,
      sourceY: 0,
      targetX: 200,
      targetY: 100,
      sourcePosition: Position.Right,
      targetPosition: Position.Left,
    })
    expect(hPath).toBe('M0,0 C100,0 100,100 200,100')
    expect(hx).toBe(100)
    expect(hy).toBe(50)

    const [vPath, vx, vy] = getSinusoidPath({
      sourceX: 0,
      sourceY: 0,
      targetX: 100,
      targetY: 200,
      sourcePosition: Position.Bottom,
      targetPosition: Position.Top,
    })
    expect(vPath).toBe('M0,0 C0,100 100,100 100,200')
    expect(vx).toBe(50)
    expect(vy).toBe(100)
  })

  it('positions edge labels at the path midpoint across connector styles', () => {
    const [sx, sy, tx, ty] = edgeEndpoints(sr, tr)
    for (const style of CONNECTOR_STYLES) {
      const { labelX, labelY } = edgePath(sr, tr, sx, sy, tx, ty, style)
      const [lx, ly] = edgeLabelPosition(sr, tr, sx, sy, tx, ty, {
        connectionIds: ['c1'],
        label: 'calls',
        connectorStyle: style,
      })
      expect(lx).toBeCloseTo(labelX, 5)
      expect(ly).toBeCloseTo(labelY, 5)
      const [px, py] = edgePathPoint(sr, tr, sx, sy, tx, ty, style, 0.5)
      expect(px).toBeCloseTo(labelX, 5)
      expect(py).toBeCloseTo(labelY, 5)
    }
  })
})

describe('edge label collision avoidance', () => {
  function placedBoxes(
    edges: { id: string; source: string; target: string; data: FloatingEdgeData }[],
    nodeRects: Map<string, Rect>,
    connectorStyle: ConnectorStyle = 'straight',
    nameRects: Rect[] = [],
    extra: Pick<EdgeLabelLayoutOptions, 'cardRects' | 'groupRects' | 'nodeParents'> = {},
  ) {
    const offsets = computeEdgeLabelOffsets(edges, nodeRects, { connectorStyle, nameRects, ...extra })
    return edges.map((e) => {
      const sr = nodeRects.get(e.source)!
      const tr = nodeRects.get(e.target)!
      const labelT = offsets.get(e.id)
      const data: FloatingEdgeData = { ...e.data, connectorStyle, labelT }
      const [sx, sy, tx, ty] = edgeEndpoints(sr, tr, data.hasReverse)
      const [x, y] = edgeLabelPosition(sr, tr, sx, sy, tx, ty, data)
      const { width, height } = estimateEdgeLabelSize(data)
      return { id: e.id, x, y, width, height, labelT }
    })
  }

  function expectAllClear(boxes: { id: string; x: number; y: number; width: number; height: number }[]) {
    for (let i = 0; i < boxes.length; i++) {
      for (let j = i + 1; j < boxes.length; j++) {
        const a = boxes[i]
        const b = boxes[j]
        const clearsX = Math.abs(a.x - b.x) >= (a.width + b.width) / 2
        const clearsY = Math.abs(a.y - b.y) >= (a.height + b.height) / 2
        expect(clearsX || clearsY).toBe(true)
      }
    }
  }

  it('symmetrically staggers a 3-way fan-out at the same height with full clearance', () => {
    const nodeRects = new Map<string, Rect>([
      ['ms', { cx: 300, cy: 50, hw: 110, hh: 40 }],
      ['db-aws', { cx: 80, cy: 230, hw: 100, hh: 40 }],
      ['dsp', { cx: 300, cy: 230, hw: 100, hh: 40 }],
      ['db-gcp', { cx: 520, cy: 230, hw: 100, hh: 40 }],
    ])
    const edges = [
      { id: 'e-aws', source: 'ms', target: 'db-aws', data: { connectionIds: ['c1'], label: 'Persist delivery state (AWS)' } },
      { id: 'e-dsp', source: 'ms', target: 'dsp', data: { connectionIds: ['c2'], label: 'Dispatch & sync delivery state' } },
      { id: 'e-gcp', source: 'ms', target: 'db-gcp', data: { connectionIds: ['c3'], label: 'Persist delivery state (GCP)' } },
    ]

    for (const style of CONNECTOR_STYLES) {
      const boxes = placedBoxes(edges, nodeRects, style)
      expectAllClear(boxes)
      const [left, mid, right] = boxes
      // Outer two edges share the same vertical tier (diverging toward the wider bottom row); middle sits on the opposite side.
      expect(left.y).toBeCloseTo(right.y, 1)
      expect((left.y - 140) * (mid.y - 140)).toBeLessThan(0)
      // Stay tight to the edge midpoint (~12px each way, not pulled far toward node borders).
      expect(Math.abs(left.y - 140)).toBeLessThanOrEqual(14)
      expect(Math.abs(mid.y - 140)).toBeLessThanOrEqual(14)
    }
  })

  it('keeps label shifts tight to the midpoint even on long edges', () => {
    const nodeRects = new Map<string, Rect>([
      ['a1', { cx: 100, cy: 50, hw: 80, hh: 30 }],
      ['b1', { cx: 100, cy: 850, hw: 80, hh: 30 }],
      ['a2', { cx: 180, cy: 50, hw: 80, hh: 30 }],
      ['b2', { cx: 180, cy: 850, hw: 80, hh: 30 }],
    ])
    const edges = [
      { id: 'e1', source: 'a1', target: 'b1', data: { connectionIds: ['c1'], label: 'Long span connection A' } },
      { id: 'e2', source: 'a2', target: 'b2', data: { connectionIds: ['c2'], label: 'Long span connection B' } },
    ]

    const boxes = placedBoxes(edges, nodeRects)
    expectAllClear(boxes)
    for (const box of boxes) {
      expect(Math.abs(box.y - 450)).toBeLessThanOrEqual(14)
    }
  })

  it('separates mixed-direction adjacent edges (one downward, one upward) in opposite screen directions', () => {
    const nodeRects = new Map<string, Rect>([
      ['a1', { cx: 100, cy: 50, hw: 90, hh: 30 }],
      ['b1', { cx: 100, cy: 230, hw: 90, hh: 30 }],
      ['a2', { cx: 210, cy: 50, hw: 90, hh: 30 }],
      ['b2', { cx: 210, cy: 230, hw: 90, hh: 30 }],
    ])
    const edges = [
      { id: 'e-down', source: 'a1', target: 'b1', data: { connectionIds: ['c1'], label: 'Long downward label text' } },
      { id: 'e-up', source: 'b2', target: 'a2', data: { connectionIds: ['c2'], label: 'Long upward label text' } },
    ]

    const boxes = placedBoxes(edges, nodeRects)
    expectAllClear(boxes)
    expect(boxes[0].y).toBeLessThan(140)
    expect(boxes[1].y).toBeGreaterThan(140)
  })

  it('staggers horizontally stacked labels in a left-to-right layout', () => {
    const nodeRects = new Map<string, Rect>([
      ['src', { cx: 80, cy: 140, hw: 60, hh: 35 }],
      ['t1', { cx: 420, cy: 120, hw: 60, hh: 18 }],
      ['t2', { cx: 420, cy: 160, hw: 60, hh: 18 }],
    ])
    const edges = [
      { id: 'e1', source: 'src', target: 't1', data: { connectionIds: ['c1'], label: 'Read primary' } },
      { id: 'e2', source: 'src', target: 't2', data: { connectionIds: ['c2'], label: 'Read replica' } },
    ]

    const boxes = placedBoxes(edges, nodeRects)
    expectAllClear(boxes)
    expect(boxes[0].x).not.toBeCloseTo(boxes[1].x, 1)
  })

  it('separates colliding labels even when vertical space between endpoint cards is tight', () => {
    const top: Rect = { cx: 200, cy: 50, hw: 100, hh: 30 } // bottom at y=80
    const b1: Rect = { cx: 140, cy: 150, hw: 90, hh: 30 } // top at y=120 (only 40px gap)
    const b2: Rect = { cx: 260, cy: 150, hw: 90, hh: 30 }
    const nodeRects = new Map<string, Rect>([
      ['top', top],
      ['b1', b1],
      ['b2', b2],
    ])
    const edges = [
      { id: 'e1', source: 'top', target: 'b1', data: { connectionIds: ['c1'], label: 'First tight edge label' } },
      { id: 'e2', source: 'top', target: 'b2', data: { connectionIds: ['c2'], label: 'Second tight edge label' } },
    ]

    const boxes = placedBoxes(edges, nodeRects)
    // Avoiding label-label collisions outranks avoiding empty component card area.
    expectAllClear(boxes)
  })

  it('leaves non-colliding edges and already-clear bidirectional pairs untouched', () => {
    const nodeRects = new Map<string, Rect>([
      ['a', { cx: 100, cy: 50, hw: 80, hh: 30 }],
      ['b', { cx: 100, cy: 250, hw: 80, hh: 30 }],
      ['c', { cx: 500, cy: 50, hw: 80, hh: 30 }],
      ['d', { cx: 500, cy: 250, hw: 80, hh: 30 }],
    ])
    const edges = [
      {
        id: 'ab',
        source: 'a',
        target: 'b',
        data: { connectionIds: ['c1'], hasReverse: true, label: 'Request', reverseLabel: { label: 'Response' } },
      },
      {
        id: 'ba',
        source: 'b',
        target: 'a',
        data: { connectionIds: ['c2'], hasReverse: true, label: 'Response', reverseLabel: { label: 'Request' } },
      },
      { id: 'cd', source: 'c', target: 'd', data: { connectionIds: ['c3'], label: 'Isolated edge' } },
    ]

    const offsets = computeEdgeLabelOffsets(edges, nodeRects)
    expect(offsets.size).toBe(0)
  })

  it('relaxes a short edge back to its midpoint once a colliding long edge moves clear', () => {
    // Mirrors a short vertical edge (60px gap, midpoint y=110) whose baseline label overlaps a long crossing edge (midpoint y=115).
    const nodeRects = new Map<string, Rect>([
      ['top', { cx: 200, cy: 50, hw: 100, hh: 30 }], // bottom at y=80
      ['mid', { cx: 200, cy: 170, hw: 100, hh: 30 }], // top at y=140 (60px gap, midpoint y=110)
      ['high', { cx: 200, cy: -150, hw: 100, hh: 30 }], // bottom at y=-120
      ['low', { cx: 200, cy: 380, hw: 100, hh: 30 }], // top at y=350 (470px gap, midpoint y=115)
    ])

    const edges = [
      { id: 'short', source: 'top', target: 'mid', data: { connectionIds: ['c1'], label: 'Create/release/refund delivery' } },
      { id: 'long', source: 'low', target: 'high', data: { connectionIds: ['c2'], label: 'Async delivery status event' } },
    ]

    const boxes = placedBoxes(edges, nodeRects)
    expectAllClear(boxes)
    const shortBox = boxes.find((b) => b.id === 'short')!
    const longBox = boxes.find((b) => b.id === 'long')!
    expect(shortBox.labelT).toBeUndefined()
    expect(shortBox.y).toBeCloseTo(110, 5)
    expect(longBox.labelT).toBeDefined()
  })

  it('prefers relaxing the shorter edge to its midpoint when both midpoints become clear', () => {
    // Two collinear vertical edges with overlapping baselines; both shift enough in Phase 1/2
    // that relaxing one back to t0 leaves the other needing to stay shifted.
    const nodeRects = new Map<string, Rect>([
      ['a1', { cx: 200, cy: 50, hw: 100, hh: 30 }], // bottom y=80
      ['a2', { cx: 200, cy: 230, hw: 100, hh: 30 }], // top y=200 (120px gap, midpoint y=140)
      ['b1', { cx: 200, cy: -200, hw: 100, hh: 30 }], // bottom y=-170
      ['b2', { cx: 200, cy: 490, hw: 100, hh: 30 }], // top y=460 (630px gap, midpoint y=145)
    ])
    const edges = [
      { id: 'short', source: 'a1', target: 'a2', data: { connectionIds: ['c1'], label: 'Short edge label text' } },
      { id: 'long', source: 'b1', target: 'b2', data: { connectionIds: ['c2'], label: 'Long edge label text' } },
    ]

    const boxes = placedBoxes(edges, nodeRects)
    expectAllClear(boxes)
    const shortBox = boxes.find((b) => b.id === 'short')!
    const longBox = boxes.find((b) => b.id === 'long')!
    expect(shortBox.labelT).toBeUndefined()
    expect(shortBox.y).toBeCloseTo(140, 5)
    expect(longBox.labelT).toBeDefined()
  })

  it('pulls a still-shifted label back to just clear once its neighbor relaxes to its midpoint', () => {
    // Short vertical edge whose label collides with a crossing edge's label just above it.
    const nodeRects = new Map<string, Rect>([
      ['playback', { cx: 998, cy: 872, hw: 98, hh: 32 }],
      ['steering', { cx: 998, cy: 992, hw: 98, hh: 32 }],
      ['zuul', { cx: 728, cy: 962, hw: 98, hh: 32 }],
    ])
    const edges = [
      { id: 'auth', source: 'zuul', target: 'playback', data: { connectionIds: ['c1'], label: 'Playback authorization request' } },
      { id: 'steer', source: 'playback', target: 'steering', data: { connectionIds: ['c2'], label: 'Request Open Connect selection' } },
    ]

    const boxes = placedBoxes(edges, nodeRects)
    expectAllClear(boxes)
    const auth = boxes.find((b) => b.id === 'auth')!
    const steer = boxes.find((b) => b.id === 'steer')!
    expect(auth.labelT).toBeUndefined()
    expect(steer.labelT).toBeDefined()
    const verticalGap = steer.y - steer.height / 2 - (auth.y + auth.height / 2)
    expect(verticalGap).toBeGreaterThanOrEqual(1)
    expect(verticalGap).toBeLessThanOrEqual(2)
  })

  function nameOverlapArea(box: { x: number; y: number; width: number; height: number }, names: Rect[], margin = 0) {
    let sum = 0
    for (const r of names) {
      const ox = box.width / 2 + r.hw + margin - Math.abs(box.x - r.cx)
      const oy = box.height / 2 + r.hh + margin - Math.abs(box.y - r.cy)
      if (ox > 0 && oy > 0) sum += ox * oy
    }
    return sum
  }

  it('moves a lone label off the title of a component its line passes over', () => {
    const nodeRects = new Map<string, Rect>([
      ['a', { cx: 0, cy: 0, hw: 90, hh: 30 }],
      ['b', { cx: 0, cy: 400, hw: 90, hh: 30 }],
    ])
    const crossed = nodeNameRect({ kind: 'component', label: 'Ledger', x: -60, y: 170, width: 195, height: 60 }, () => 50)!
    const edges = [{ id: 'ab', source: 'a', target: 'b', data: { connectionIds: ['c1'], label: 'Writes entries' } }]

    const [base] = placedBoxes(edges, nodeRects)
    expect(nameOverlapArea(base, [crossed])).toBeGreaterThan(0)

    const [box] = placedBoxes(edges, nodeRects, 'straight', [crossed])
    expect(box.labelT).toBeDefined()
    expect(nameOverlapArea(box, [crossed], 4)).toBe(0)
  })

  it("moves a label off its own endpoint's title towards the other end", () => {
    const nodeRects = new Map<string, Rect>([
      ['web', { cx: 0, cy: 0, hw: 100, hh: 30 }],
      ['api', { cx: 300, cy: 0, hw: 100, hh: 30 }],
    ])
    const names = [
      nodeNameRect({ kind: 'component', label: 'Web', x: -100, y: -30, width: 200, height: 60 }, () => 30)!,
      nodeNameRect({ kind: 'component', label: 'Payments API', x: 200, y: -30, width: 200, height: 60 }, () => 100)!,
    ]
    const edges = [
      { id: 'e', source: 'web', target: 'api', data: { connectionIds: ['c1'], label: 'Submit card authorization request' } },
    ]

    const [base] = placedBoxes(edges, nodeRects)
    expect(nameOverlapArea(base, names)).toBeGreaterThan(0)

    const [box] = placedBoxes(edges, nodeRects, 'straight', names)
    expect(box.x).toBeLessThan(base.x)
    expect(nameOverlapArea(box, names, 4)).toBe(0)
  })

  it('moves a label off a group header name for both connector styles', () => {
    const nodeRects = new Map<string, Rect>([
      ['a', { cx: 0, cy: 0, hw: 90, hh: 30 }],
      ['b', { cx: 0, cy: 420, hw: 90, hh: 30 }],
    ])
    const header = nodeNameRect(
      { kind: 'container', label: 'Core platform', x: -40, y: 190, width: 300, height: 200, memberCount: 2 },
      () => 110,
    )!
    const edges = [{ id: 'ab', source: 'a', target: 'b', data: { connectionIds: ['c1'], label: 'Sync' } }]

    for (const style of CONNECTOR_STYLES) {
      const [base] = placedBoxes(edges, nodeRects, style)
      expect(nameOverlapArea(base, [header])).toBeGreaterThan(0)
      const [box] = placedBoxes(edges, nodeRects, style, [header])
      expect(nameOverlapArea(box, [header], 4)).toBe(0)
    }
  })

  it('settles on the least name overlap when no spot along the line is clear', () => {
    const sr: Rect = { cx: 0, cy: 0, hw: 100, hh: 30 }
    const tr: Rect = { cx: 300, cy: 0, hw: 100, hh: 30 }
    const nodeRects = new Map<string, Rect>([
      ['web', sr],
      ['api', tr],
    ])
    const names = [
      nodeNameRect({ kind: 'component', label: 'Customer web portal', x: -100, y: -30, width: 200, height: 60 }, () => 135)!,
      nodeNameRect({ kind: 'component', label: 'Payments API', x: 200, y: -30, width: 200, height: 60 }, () => 100)!,
    ]
    const data: FloatingEdgeData = { connectionIds: ['c1'], label: 'Submit card authorization request' }
    const edges = [{ id: 'e', source: 'web', target: 'api', data }]

    const [box] = placedBoxes(edges, nodeRects, 'straight', names)
    const chosen = nameOverlapArea(box, names, 4)
    expect(chosen).toBeGreaterThan(0)
    const [sx, sy, tx, ty] = edgeEndpoints(sr, tr)
    for (let s = 0; s <= 18; s++) {
      const [x, y] = edgeLabelPosition(sr, tr, sx, sy, tx, ty, { ...data, labelT: 0.12 + (0.76 * s) / 18 })
      expect(chosen).toBeLessThanOrEqual(nameOverlapArea({ x, y, width: box.width, height: box.height }, names, 4) + 1e-6)
    }
  })

  it('moves a lone label completely off an intermediate component card even when not overlapping its title', () => {
    const nodeRects = new Map<string, Rect>([
      ['a', { cx: 0, cy: 0, hw: 90, hh: 30 }],
      ['b', { cx: 0, cy: 400, hw: 90, hh: 30 }],
      // Card body sits across the midpoint y=200 while its title is near the top at y=180.
      ['mid', { cx: 0, cy: 200, hw: 90, hh: 30 }],
    ])
    const edges = [{ id: 'ab', source: 'a', target: 'b', data: { connectionIds: ['c1'], label: 'Calls' } }]

    const [base] = placedBoxes(edges, nodeRects, 'straight', [], { cardRects: [] })
    expect(nameOverlapArea(base, [nodeRects.get('mid')!])).toBeGreaterThan(0)

    const [box] = placedBoxes(edges, nodeRects)
    expect(box.labelT).toBeDefined()
    expect(nameOverlapArea(box, [nodeRects.get('mid')!], 4)).toBeLessThan(1e-3)
  })

  it('moves a lone label off its own endpoint card padding when space exists along the edge', () => {
    const nodeRects = new Map<string, Rect>([
      ['a', { cx: 0, cy: 0, hw: 100, hh: 30 }],
      ['b', { cx: 400, cy: 0, hw: 100, hh: 30 }],
    ])
    const edge = {
      id: 'ab',
      source: 'a',
      target: 'b',
      data: { connectionIds: ['c1'], label: 'Call API' },
    }
    // Card extends across x in 100..205 so midpoint x=200 overlaps it, while room exists to the right (209..300).
    const shiftedCard: Rect = { cx: 152.5, cy: 0, hw: 52.5, hh: 30 }
    const [box] = placedBoxes([edge], nodeRects, 'straight', [], { cardRects: [shiftedCard] })
    expect(box.labelT).toBeDefined()
    expect(box.x).toBeGreaterThan(205)
    expect(nameOverlapArea(box, [shiftedCard], 4)).toBeLessThan(1e-3)
  })

  it('prefers avoiding another connection label over avoiding a component card when both cannot clear', () => {
    const nodeRects = new Map<string, Rect>([
      ['a1', { cx: 0, cy: 0, hw: 90, hh: 30 }],
      ['b1', { cx: 0, cy: 200, hw: 90, hh: 30 }],
      ['a2', { cx: 10, cy: 0, hw: 90, hh: 30 }],
      ['b2', { cx: 10, cy: 200, hw: 90, hh: 30 }],
    ])
    // A wide obstacle covering the entire corridor leaves no spot clear of cards, so labels must still separate.
    const fullCard: Rect = { cx: 5, cy: 100, hw: 200, hh: 200 }
    const edges = [
      { id: 'e1', source: 'a1', target: 'b1', data: { connectionIds: ['c1'], label: 'First label' } },
      { id: 'e2', source: 'a2', target: 'b2', data: { connectionIds: ['c2'], label: 'Second label' } },
    ]

    const boxes = placedBoxes(edges, nodeRects, 'straight', [], { cardRects: [fullCard] })
    expectAllClear(boxes)
  })

  it('prefers avoiding a component card over avoiding an expanded group box', () => {
    const nodeRects = new Map<string, Rect>([
      ['a', { cx: 0, cy: 0, hw: 90, hh: 30 }],
      ['b', { cx: 0, cy: 400, hw: 90, hh: 30 }],
    ])
    // Lower half is a component card; upper half is an expanded group box.
    const card: Rect = { cx: 0, cy: 260, hw: 120, hh: 80 }
    const group = { id: 'g1', rect: { cx: 0, cy: 110, hw: 160, hh: 80 } }
    const edges = [{ id: 'ab', source: 'a', target: 'b', data: { connectionIds: ['c1'], label: 'Call' } }]

    const [box] = placedBoxes(edges, nodeRects, 'straight', [], {
      cardRects: [card],
      groupRects: [group],
      nodeParents: new Map([['a', undefined], ['b', undefined]]),
    })
    expect(nameOverlapArea(box, [card], 4)).toBe(0)
  })

  it('avoids collapsed group cards passed in cardRects', () => {
    const nodeRects = new Map<string, Rect>([
      ['a', { cx: 0, cy: 0, hw: 90, hh: 30 }],
      ['b', { cx: 0, cy: 420, hw: 90, hh: 30 }],
    ])
    const collapsedGroup: Rect = { cx: 0, cy: 210, hw: 100, hh: 36 }
    const edges = [{ id: 'ab', source: 'a', target: 'b', data: { connectionIds: ['c1'], label: 'Crosses' } }]

    const [box] = placedBoxes(edges, nodeRects, 'straight', [], { cardRects: [collapsedGroup] })
    expect(box.labelT).toBeDefined()
    expect(nameOverlapArea(box, [collapsedGroup], 4)).toBe(0)
  })

  it('slides a cross-group edge label just outside an expanded group box with a 4px margin', () => {
    const nodeRects = new Map<string, Rect>([
      ['a', { cx: 0, cy: 0, hw: 90, hh: 30 }],
      ['b', { cx: 0, cy: 500, hw: 90, hh: 30 }],
    ])
    const group = { id: 'g1', rect: { cx: 0, cy: 160, hw: 160, hh: 120 } } // y in 40..280, midpoint y=250 is inside
    const edges = [{ id: 'ab', source: 'a', target: 'b', data: { connectionIds: ['c1'], label: 'Out' } }]

    const [box] = placedBoxes(edges, nodeRects, 'straight', [], {
      cardRects: [nodeRects.get('a')!, nodeRects.get('b')!],
      groupRects: [group],
      nodeParents: new Map([['a', 'g1'], ['b', undefined]]),
    })
    expect(box.labelT).toBeDefined()
    expect(nameOverlapArea(box, [group.rect], 4)).toBeLessThan(1e-3)
    // Relaxed to just outside the group's bottom edge (y=280) plus 4px margin.
    expect(box.y - box.height / 2).toBeGreaterThanOrEqual(284 - 1e-2)
    expect(box.y - box.height / 2).toBeLessThanOrEqual(286)
  })

  it('excludes expanded groups containing both endpoints via parentId ancestry', () => {
    const nodeRects = new Map<string, Rect>([
      ['a', { cx: 0, cy: 100, hw: 90, hh: 30 }],
      ['b', { cx: 0, cy: 400, hw: 90, hh: 30 }],
    ])
    const outer = { id: 'outer', rect: { cx: 0, cy: 250, hw: 240, hh: 220 } }
    const edges = [{ id: 'ab', source: 'a', target: 'b', data: { connectionIds: ['c1'], label: 'Internal' } }]

    const offsets = computeEdgeLabelOffsets(edges, nodeRects, {
      cardRects: [nodeRects.get('a')!, nodeRects.get('b')!],
      groupRects: [outer],
      nodeParents: new Map([['a', 'outer'], ['b', 'outer'], ['outer', undefined]]),
    })
    expect(offsets.size).toBe(0)
  })

  it('handles nested groups by excluding shared outer ancestors while avoiding inner groups', () => {
    const nodeRects = new Map<string, Rect>([
      ['a', { cx: 0, cy: 80, hw: 90, hh: 30 }],
      ['b', { cx: 0, cy: 480, hw: 90, hh: 30 }],
    ])
    const outer = { id: 'outer', rect: { cx: 0, cy: 280, hw: 260, hh: 260 } }
    const inner = { id: 'inner', rect: { cx: 0, cy: 190, hw: 180, hh: 120 } } // y in 70..310, midpoint y=280 is inside inner
    const edges = [{ id: 'ab', source: 'a', target: 'b', data: { connectionIds: ['c1'], label: 'Sibling' } }]

    const [box] = placedBoxes(edges, nodeRects, 'straight', [], {
      cardRects: [nodeRects.get('a')!, nodeRects.get('b')!],
      groupRects: [outer, inner],
      nodeParents: new Map([['a', 'inner'], ['inner', 'outer'], ['b', 'outer'], ['outer', undefined]]),
    })
    expect(box.labelT).toBeDefined()
    expect(nameOverlapArea(box, [inner.rect], 4)).toBe(0)
    // Stays inside outer (since outer is excluded) and settles just below inner's bottom edge (310 + 4).
    expect(box.y - box.height / 2).toBeGreaterThanOrEqual(314 - 1e-2)
    expect(box.y - box.height / 2).toBeLessThanOrEqual(316)
  })

  it('keeps isPointInEdgeLabelBox in sync when labelT shifts a label off the midpoint', () => {
    const sr: Rect = { cx: 100, cy: 50, hw: 60, hh: 30 }
    const tr: Rect = { cx: 100, cy: 250, hw: 60, hh: 30 }
    const shifted: FloatingEdgeData = { connectionIds: ['c1'], label: 'HTTPS', labelT: 0.25 }
    const [sx, sy, tx, ty] = edgeEndpoints(sr, tr)
    const [lx, ly] = edgeLabelPosition(sr, tr, sx, sy, tx, ty, shifted)

    expect(isPointInEdgeLabelBox(sr, tr, shifted, { x: lx, y: ly })).toBe(true)
    expect(isPointInEdgeLabelBox(sr, tr, shifted, { x: 100, y: 150 })).toBe(false)
  })
})

describe('fitTextBatch', () => {
  it('performs all DOM reads before any style writes and skips single-line or disconnected elements', () => {
    const ops: string[] = []
    const makeEl = (id: string, opts: { offsetWidth: number; boxWidth: number; connected?: boolean }) => {
      let width = ''
      return {
        id,
        isConnected: opts.connected ?? true,
        get offsetWidth() {
          ops.push(`read:${id}`)
          return opts.offsetWidth
        },
        getBoundingClientRect() {
          return { width: opts.boxWidth }
        },
        style: {
          get width() {
            return width
          },
          set width(v: string) {
            ops.push(`write:${id}=${v}`)
            width = v
          },
        },
      }
    }

    const wrappedA = makeEl('a', { offsetWidth: 200, boxWidth: 100 }) // scale = 0.5
    const singleLine = makeEl('b', { offsetWidth: 80, boxWidth: 40 })
    const disconnected = makeEl('c', { offsetWidth: 200, boxWidth: 100, connected: false })
    const wrappedD = makeEl('d', { offsetWidth: 200, boxWidth: 200 }) // scale = 1.0

    const rectsByEl = new Map<object, { width: number }[]>([
      [wrappedA, [{ width: 70 }, { width: 55 }]],
      [singleLine, [{ width: 40 }]],
      [disconnected, [{ width: 60 }, { width: 40 }]],
      [wrappedD, [{ width: 132.2 }, { width: 90 }]],
    ])

    fitTextBatch([wrappedA, singleLine, disconnected, wrappedD], (el) => rectsByEl.get(el) ?? [])

    // Every read must precede every write (no interleaved read-write layout thrashing).
    const firstWrite = ops.findIndex((o) => o.startsWith('write:'))
    const lastRead = ops.reduce((idx, o, i) => (o.startsWith('read:') ? i : idx), -1)
    expect(firstWrite).toBeGreaterThan(lastRead)

    expect(wrappedA.style.width).toBe('141px') // ceil(70 / 0.5) + 1
    expect(singleLine.style.width).toBe('')
    expect(disconnected.style.width).toBe('')
    expect(wrappedD.style.width).toBe('134px') // ceil(132.2 / 1) + 1
  })
})

describe('resolveEdgeHoverInfoVisibility', () => {
  it('shows connected components and descriptions in regular view', () => {
    expect(
      resolveEdgeHoverInfoVisibility({ inFlowView: false, hasEndpoints: true, hasDescriptions: true }),
    ).toEqual({ showEndpoints: true, showDescriptions: true, showPopup: true })

    expect(
      resolveEdgeHoverInfoVisibility({ inFlowView: false, hasEndpoints: true, hasDescriptions: false }),
    ).toEqual({ showEndpoints: true, showDescriptions: false, showPopup: true })
  })

  it('shows only step descriptions in flow view and falls back to name when available', () => {
    expect(
      resolveEdgeHoverInfoVisibility({ inFlowView: true, hasEndpoints: true, hasDescriptions: true }),
    ).toEqual({ showEndpoints: false, showDescriptions: true, showPopup: true })

    expect(
      resolveEdgeHoverInfoVisibility({ inFlowView: true, hasEndpoints: true, hasDescriptions: false }),
    ).toEqual({ showEndpoints: false, showDescriptions: false, showPopup: false })

    expect(
      resolveEdgeHoverInfoVisibility({
        inFlowView: true,
        hasEndpoints: true,
        hasDescriptions: false,
        hasNameFallback: true,
      }),
    ).toEqual({ showEndpoints: false, showDescriptions: false, showPopup: true })
  })
})

describe('isOptionEdgeNavigateEvent', () => {
  it('matches Alt/Option only when no other modifier is held', () => {
    expect(isOptionEdgeNavigateEvent({ altKey: true, metaKey: false, ctrlKey: false, shiftKey: false })).toBe(true)
    expect(isOptionEdgeNavigateEvent({ altKey: false, metaKey: false, ctrlKey: false, shiftKey: false })).toBe(false)
    expect(isOptionEdgeNavigateEvent({ altKey: true, metaKey: true, ctrlKey: false, shiftKey: false })).toBe(false)
    expect(isOptionEdgeNavigateEvent({ altKey: true, metaKey: false, ctrlKey: true, shiftKey: false })).toBe(false)
    expect(isOptionEdgeNavigateEvent({ altKey: true, metaKey: false, ctrlKey: false, shiftKey: true })).toBe(false)
  })
})

