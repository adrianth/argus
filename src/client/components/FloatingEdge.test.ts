import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { Position } from '@xyflow/react'
import { describe, expect, it } from 'vitest'
import {
  CONNECTOR_STYLES,
  EdgeBadges,
  edgeEndpoints,
  edgeLabelPosition,
  edgeMotionTiming,
  edgePath,
  endpointSummary,
  estimateEdgeLabelSize,
  getSinusoidPath,
  hasVisibleEdgeLabel,
  isEdgeLabelInView,
  isEdgeLabelSelected,
  isPointInEdgeLabelBox,
  rectFace,
  resolvedEdgeLabelPosition,
  type FloatingEdgeData,
  type Rect,
} from './FloatingEdge'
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
    expect(wrappedSize.width).toBe(220)
    expect(wrappedSize.height).toBeGreaterThan(shortSize.height)
  })
})

describe('hover label positioning and endpoint summary', () => {
  it('centers the label on hoverPoint only when hoverDetails is active, and falls back to midpoint otherwise', () => {
    const sr: Rect = { cx: 0, cy: 0, hw: 50, hh: 25 }
    const tr: Rect = { cx: 200, cy: 0, hw: 50, hh: 25 }
    const [sx, sy, tx, ty] = edgeEndpoints(sr, tr, false)
    const hovered: FloatingEdgeData = {
      connectionIds: ['c1'],
      label: 'HTTPS',
      hovered: true,
      hoverDetails: true,
      hoverPoint: { x: 142, y: 18 },
    }
    expect(resolvedEdgeLabelPosition(sr, tr, sx, sy, tx, ty, hovered)).toEqual([142, 18])
    expect(resolvedEdgeLabelPosition(sr, tr, sx, sy, tx, ty, { ...hovered, hoverDetails: false })).toEqual([
      (sx + tx) / 2,
      (sy + ty) / 2,
    ])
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
      typeLabel: 'group · 3 members',
    })
    expect(
      endpointSummary({ type: 'container', data: { label: 'Core', collapsed: false, memberCount: 2 } }),
    ).toEqual({
      kind: 'container',
      name: 'Core',
      typeLabel: 'group',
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
    }
  })
})
