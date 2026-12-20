import { describe, expect, it } from 'vitest'
import type { Architecture } from '../model'
import { parseSearchTerms, searchEntities } from './Search'

function makeArch(): Architecture {
  return {
    sources: {},
    artifacts: {},
    perspectives: {
      logical: { id: 'logical', name: 'Logical', default: true, includeUngrouped: true, sources: [], artifacts: [], rootGroupIds: ['core'] },
    },
    groups: {
      core: { id: 'core', name: 'Core Platform', perspectiveId: 'logical', technology: [], members: ['used-linking', 'orders-svc', 'link-db'], children: [], sources: [], artifacts: [] },
    },
    components: {
      'used-linking': {
        id: 'used-linking',
        name: 'UsedLinkingIdentifiers',
        type: 'service',
        container: 'core',
        technology: [],
        aliases: ['Link Registry'],
        sources: [],
        artifacts: [],
        repoUrl: [],
      },
      'orders-svc': {
        id: 'orders-svc',
        name: 'Orders API Service',
        type: 'service',
        container: 'core',
        technology: [],
        aliases: ['OMS', 'Order Manager'],
        sources: [],
        artifacts: [],
        repoUrl: [],
      },
      'link-db': {
        id: 'link-db',
        name: 'Link Store',
        type: 'database',
        container: 'core',
        technology: [],
        aliases: [],
        sources: [],
        artifacts: [],
        repoUrl: [],
      },
    },
    connections: {
      'orders-to-links': { id: 'orders-to-links', name: 'Fetch Used Links', from: 'orders-svc', to: 'used-linking', sources: [], artifacts: [] },
    },
    flows: {
      'checkout-flow': { id: 'checkout-flow', name: 'Order Checkout Flow', steps: [], sources: [], artifacts: [] },
    },
  }
}

describe('parseSearchTerms', () => {
  it('splits on sequences of whitespace and lowercases terms', () => {
    expect(parseSearchTerms('  use   \t link \n id  ')).toEqual(['use', 'link', 'id'])
  })

  it('keeps double-quoted sequences as a single term including internal spaces', () => {
    expect(parseSearchTerms('"orders api"')).toEqual(['orders api'])
    expect(parseSearchTerms('core "orders api"  oms')).toEqual(['core', 'orders api', 'oms'])
    expect(parseSearchTerms('"a  b" "c d"')).toEqual(['a  b', 'c d'])
  })

  it('handles unclosed quotes and ignores empty quotes', () => {
    expect(parseSearchTerms('"orders api')).toEqual(['orders api'])
    expect(parseSearchTerms('""')).toEqual([])
    expect(parseSearchTerms('"')).toEqual([])
    expect(parseSearchTerms('"" use "" link')).toEqual(['use', 'link'])
    expect(parseSearchTerms('   ')).toEqual([])
  })
})

describe('searchEntities', () => {
  it('matches entities when all whitespace-separated words match', () => {
    const arch = makeArch()
    expect(searchEntities(arch, 'use link').map((h) => h.id)).toEqual(['used-linking', 'orders-to-links'])
    expect(searchEntities(arch, 'link   use').map((h) => h.id)).toEqual(['used-linking', 'orders-to-links'])
    expect(searchEntities(arch, 'use\tident').map((h) => h.id)).toEqual(['used-linking'])
  })

  it('matches words across name, id, and aliases of the same entity', () => {
    const arch = makeArch()
    expect(searchEntities(arch, 'orders oms').map((h) => h.id)).toEqual(['orders-svc'])
    expect(searchEntities(arch, 'svc manager').map((h) => h.id)).toEqual(['orders-svc'])
  })

  it('treats double-quoted text as a single exact phrase within a field', () => {
    const arch = makeArch()
    expect(searchEntities(arch, '"use link"')).toEqual([])
    expect(searchEntities(arch, '"used links"').map((h) => h.id)).toEqual(['orders-to-links'])
    expect(searchEntities(arch, '"orders api" oms').map((h) => h.id)).toEqual(['orders-svc'])
    expect(searchEntities(arch, '"service oms"')).toEqual([])
  })

  it('returns no hits for empty or quote-only queries', () => {
    const arch = makeArch()
    expect(searchEntities(arch, '')).toEqual([])
    expect(searchEntities(arch, '   ')).toEqual([])
    expect(searchEntities(arch, '""')).toEqual([])
    expect(searchEntities(arch, '"')).toEqual([])
  })

  it('orders results as component, connection, flow, then group', () => {
    const arch = makeArch()
    arch.groups['core-order'] = { id: 'core-order', name: 'Order Group', perspectiveId: 'logical', technology: [], members: [], children: [], sources: [], artifacts: [] }
    arch.connections['order-conn'] = { id: 'order-conn', name: 'Order Connection', from: 'orders-svc', to: 'link-db', sources: [], artifacts: [] }
    expect(searchEntities(arch, 'order').map((h) => h.kind)).toEqual([
      'component',
      'connection',
      'connection',
      'flow',
      'group',
    ])
  })
})
