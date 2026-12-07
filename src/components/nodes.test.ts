import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { ComponentBadges, ComponentNode } from './nodes'

describe('ComponentBadges', () => {
  it('renders P, D, and H lifecycle badges and omits current or unset lifecycle', () => {
    expect(renderToStaticMarkup(createElement(ComponentBadges, { lifecycle: 'proposed' }))).toContain(
      'class="node-badge node-badge-lifecycle lifecycle-proposed"',
    )
    expect(renderToStaticMarkup(createElement(ComponentBadges, { lifecycle: 'proposed' }))).toContain('>P<')
    expect(renderToStaticMarkup(createElement(ComponentBadges, { lifecycle: 'deprecated' }))).toContain(
      'class="node-badge node-badge-lifecycle lifecycle-deprecated"',
    )
    expect(renderToStaticMarkup(createElement(ComponentBadges, { lifecycle: 'deprecated' }))).toContain('>D<')
    expect(renderToStaticMarkup(createElement(ComponentBadges, { lifecycle: 'historical' }))).toContain(
      'class="node-badge node-badge-lifecycle lifecycle-historical"',
    )
    expect(renderToStaticMarkup(createElement(ComponentBadges, { lifecycle: 'historical' }))).toContain('>H<')
    expect(renderToStaticMarkup(createElement(ComponentBadges, { lifecycle: 'current' }))).toBe('')
    expect(renderToStaticMarkup(createElement(ComponentBadges, {}))).toBe('')
  })

  it('renders a confidence badge with a Lucide SVG icon for each defined confidence level', () => {
    for (const confidence of ['verified', 'documented', 'inferred', 'unknown'] as const) {
      const html = renderToStaticMarkup(createElement(ComponentBadges, { confidence }))
      expect(html).toContain(`class="node-badge node-badge-confidence confidence-${confidence}"`)
      expect(html).toContain(`title="Confidence: ${confidence}"`)
      expect(html).toContain('<svg')
    }
  })

  it('renders both lifecycle and confidence badges when both are present', () => {
    const html = renderToStaticMarkup(
      createElement(ComponentBadges, { lifecycle: 'deprecated', confidence: 'inferred' }),
    )
    expect(html).toContain('node-badge-lifecycle lifecycle-deprecated')
    expect(html).toContain('>D<')
    expect(html).toContain('node-badge-confidence confidence-inferred')
    expect(html).toContain('<svg')
  })

  it('hides badges on a component node when showBadges is false', () => {
    const props = { selected: false, id: 'a', type: 'component', zIndex: 10, dragging: false, isConnectable: false, positionAbsoluteX: 0, positionAbsoluteY: 0, draggable: true, selectable: true, deletable: true } as never
    const data = { label: 'A', lifecycle: 'proposed', confidence: 'inferred' }
    expect(renderToStaticMarkup(createElement(ComponentNode, { ...props, data }))).not.toContain('node-badge')
    expect(renderToStaticMarkup(createElement(ComponentNode, { ...props, data: { ...data, showBadges: true } }))).toContain('node-badge-lifecycle')
  })
})
