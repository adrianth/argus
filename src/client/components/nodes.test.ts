import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { ReactFlowProvider, type Node, type NodeProps } from '@xyflow/react'
import { ComponentBadges, ComponentNode, ContainerNode, type ComponentData, type ContainerData } from './nodes'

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

  it('shows lifecycle and confidence badges independently on a component node', () => {
    const props = { selected: false, id: 'a', type: 'component', zIndex: 10, dragging: false, isConnectable: false, positionAbsoluteX: 0, positionAbsoluteY: 0, draggable: true, selectable: true, deletable: true } as unknown as Omit<NodeProps<Node<ComponentData>>, 'data'>
    const data: ComponentData = { label: 'A', lifecycle: 'proposed', confidence: 'inferred' }
    const render = (overrides: Partial<ComponentData> = {}) =>
      renderToStaticMarkup(
        createElement(ReactFlowProvider, null, createElement(ComponentNode, { ...props, data: { ...data, ...overrides } })),
      )

    expect(render()).not.toContain('node-badge')

    const lifecycleOnly = render({ showLifecycleBadges: true })
    expect(lifecycleOnly).toContain('node-badge-lifecycle')
    expect(lifecycleOnly).not.toContain('node-badge-confidence')

    const confidenceOnly = render({ showConfidenceBadges: true })
    expect(confidenceOnly).not.toContain('node-badge-lifecycle')
    expect(confidenceOnly).toContain('node-badge-confidence')

    const both = render({ showLifecycleBadges: true, showConfidenceBadges: true })
    expect(both).toContain('node-badge-lifecycle')
    expect(both).toContain('node-badge-confidence')
  })

  it('renders the description pop-up only when showDescription is true and description is non-empty', () => {
    const props = { selected: false, id: 'a', type: 'component', zIndex: 10, dragging: false, isConnectable: false, positionAbsoluteX: 0, positionAbsoluteY: 0, draggable: true, selectable: true, deletable: true } as unknown as Omit<NodeProps<Node<ComponentData>>, 'data'>
    const render = (overrides: Partial<ComponentData> = {}) =>
      renderToStaticMarkup(
        createElement(ReactFlowProvider, null, createElement(ComponentNode, { ...props, data: { label: 'API', ...overrides } })),
      )

    expect(render({ description: 'Handles requests' })).not.toContain('node-description-popup')
    expect(render({ showDescription: true })).not.toContain('node-description-popup')
    expect(render({ showDescription: true, description: '   ' })).not.toContain('node-description-popup')

    const visible = render({ showDescription: true, description: 'Handles requests' })
    expect(visible).toContain('class="node-description-popup"')
    expect(visible).toContain('role="tooltip"')
    expect(visible).toContain('>Handles requests<')
  })
})

describe('ContainerNode', () => {
  it('renders the group name without a native title tooltip', () => {
    const props = {
      selected: false,
      id: 'upstream',
      type: 'container',
      zIndex: 0,
      dragging: false,
      isConnectable: false,
      positionAbsoluteX: 0,
      positionAbsoluteY: 0,
      draggable: true,
      selectable: true,
      deletable: true,
    } as unknown as Omit<NodeProps<Node<ContainerData>>, 'data'>

    const html = renderToStaticMarkup(
      createElement(
        ReactFlowProvider,
        null,
        createElement(ContainerNode, {
          ...props,
          data: { label: 'Upstream Channels & Adjacent Domains', collapsed: false, memberCount: 6 },
        }),
      ),
    )

    expect(html).toContain('<span class="node-title">Upstream Channels &amp; Adjacent Domains</span>')
    expect(html).not.toContain('title="Upstream Channels')
  })
})
