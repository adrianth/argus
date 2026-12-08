import { describe, expect, it } from 'vitest'
import { edgeLinkDirection, nodesAfterNodeClick, selectionAfterNodeClick } from './Diagram'

describe('Diagram node click selection', () => {
  it('unselects only the last clicked entity when multiple entities or containers are selected', () => {
    const nodes = [
      { id: 'comp-a', selected: true },
      { id: 'container-b', selected: true },
      { id: 'comp-c', selected: true },
    ]
    const selection = { type: 'entity' as const, id: 'comp-c' }

    expect(selectionAfterNodeClick({ id: 'comp-c', selected: true }, selection)).toBeNull()
    expect(nodesAfterNodeClick(nodes, { id: 'comp-c', selected: true }, selection, false)).toEqual([
      { id: 'comp-a', selected: true },
      { id: 'container-b', selected: true },
      { id: 'comp-c', selected: false },
    ])
  })

  it('unselects only the clicked node and preserves panel selection when another selected node is clicked', () => {
    const nodes = [
      { id: 'comp-a', selected: true },
      { id: 'container-b', selected: true },
      { id: 'comp-c', selected: true },
    ]
    const selection = { type: 'entity' as const, id: 'comp-c' }

    expect(selectionAfterNodeClick({ id: 'container-b', selected: true }, selection)).toBeUndefined()
    expect(nodesAfterNodeClick(nodes, { id: 'container-b', selected: true }, selection, true)).toEqual([
      { id: 'comp-a', selected: true },
      { id: 'container-b', selected: false },
      { id: 'comp-c', selected: true },
    ])
  })

  it('unselects only the clicked node when multiple nodes were box-selected without panel selection', () => {
    const nodes = [
      { id: 'comp-a', selected: true },
      { id: 'container-b', selected: true },
    ]

    expect(selectionAfterNodeClick({ id: 'comp-a', selected: true }, null)).toBeUndefined()
    expect(nodesAfterNodeClick(nodes, { id: 'comp-a', selected: true }, null, false)).toEqual([
      { id: 'comp-a', selected: false },
      { id: 'container-b', selected: true },
    ])
  })

  it('clears both node and panel selection when the only selected node is clicked', () => {
    const nodes = [{ id: 'comp-a', selected: true }]
    const selection = { type: 'entity' as const, id: 'comp-a' }

    expect(selectionAfterNodeClick({ id: 'comp-a', selected: true }, selection)).toBeNull()
    expect(nodesAfterNodeClick(nodes, { id: 'comp-a', selected: true }, selection, false)).toEqual([
      { id: 'comp-a', selected: false },
    ])
  })

  it('preserves a panel-selected node when extending selection with a modifier click', () => {
    const nodes = [
      { id: 'comp-a', selected: false },
      { id: 'comp-b', selected: true },
    ]
    const selection = { type: 'entity' as const, id: 'comp-a' }

    expect(selectionAfterNodeClick({ id: 'comp-b', selected: false }, selection)).toEqual({
      type: 'entity',
      id: 'comp-b',
    })
    expect(nodesAfterNodeClick(nodes, { id: 'comp-b', selected: false }, selection, true)).toEqual([
      { id: 'comp-a', selected: true },
      { id: 'comp-b', selected: true },
    ])
  })

  it('returns nodes unchanged when clicking an unselected node without multi-select', () => {
    const nodes = [
      { id: 'comp-a', selected: false },
      { id: 'comp-b', selected: true },
    ]
    const selection = { type: 'entity' as const, id: 'comp-a' }

    expect(selectionAfterNodeClick({ id: 'comp-b', selected: false }, selection)).toEqual({
      type: 'entity',
      id: 'comp-b',
    })
    expect(nodesAfterNodeClick(nodes, { id: 'comp-b', selected: false }, selection, false)).toBe(nodes)
  })
})

describe('edgeLinkDirection', () => {
  it('marks edges leaving a selected component as outgoing and arriving edges as incoming', () => {
    const selected = new Set(['api'])
    expect(edgeLinkDirection({ source: 'api', target: 'db' }, selected, false)).toBe('outgoing')
    expect(edgeLinkDirection({ source: 'web', target: 'api' }, selected, false)).toBe('incoming')
    expect(edgeLinkDirection({ source: 'web', target: 'db' }, selected, false)).toBeUndefined()
  })

  it('gives outgoing precedence when both endpoints are selected and omits direction when the edge itself is selected', () => {
    const selected = new Set(['api', 'db'])
    expect(edgeLinkDirection({ source: 'api', target: 'db' }, selected, false)).toBe('outgoing')
    expect(edgeLinkDirection({ source: 'api', target: 'db' }, selected, true)).toBeUndefined()
  })
})
