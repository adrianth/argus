import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { edgeMotionTiming, isEdgeLabelSelected } from './FloatingEdge'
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
