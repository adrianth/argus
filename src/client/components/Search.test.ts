import { describe, expect, it } from 'vitest'
import type { Architecture } from '../model'
import { isSearchFocusShortcut, parseSearchTerms, searchEntities } from './Search'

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

  it('orders name matches by component, connection, flow, then group, ahead of id/alias-only matches', () => {
    const arch = makeArch()
    arch.groups['core-order'] = { id: 'core-order', name: 'Order Group', perspectiveId: 'logical', technology: [], members: [], children: [], sources: [], artifacts: [] }
    arch.connections['order-conn'] = { id: 'order-conn', name: 'Order Connection', from: 'orders-svc', to: 'link-db', sources: [], artifacts: [] }
    expect(searchEntities(arch, 'order').map((h) => h.id)).toEqual([
      'orders-svc',
      'order-conn',
      'checkout-flow',
      'core-order',
      'orders-to-links',
    ])
  })

  it('places name matches ahead of alias and ID matches across kinds', () => {
    const arch = makeArch()
    arch.components['alias-only'] = {
      id: 'alias-only',
      name: 'Customer Profile',
      type: 'service',
      container: 'core',
      technology: [],
      aliases: ['Checkout Helper'],
      sources: [],
      artifacts: [],
      repoUrl: [],
    }
    arch.components['checkout-id-only'] = {
      id: 'checkout-id-only',
      name: 'Payment Gateway',
      type: 'service',
      container: 'core',
      technology: [],
      aliases: [],
      sources: [],
      artifacts: [],
      repoUrl: [],
    }
    // Flow 'checkout-flow' has 'Checkout' in its name; components only match in alias or ID.
    expect(searchEntities(arch, 'checkout').map((h) => h.id)).toEqual([
      'checkout-flow',
      'alias-only',
      'checkout-id-only',
    ])
  })

  it('ranks full name matches ahead of partial name matches and alias/ID-only matches', () => {
    const arch = makeArch()
    arch.components['all-in-name'] = {
      id: 'svc-1',
      name: 'Orders OMS Gateway',
      type: 'service',
      container: 'core',
      technology: [],
      aliases: [],
      sources: [],
      artifacts: [],
      repoUrl: [],
    }
    arch.components['id-and-alias-only'] = {
      id: 'orders-oms-legacy',
      name: 'Legacy Adapter',
      type: 'service',
      container: 'core',
      technology: [],
      aliases: [],
      sources: [],
      artifacts: [],
      repoUrl: [],
    }
    // 'all-in-name' has both 'orders' and 'oms' in name;
    // 'orders-svc' has 'orders' in name and 'oms' in alias;
    // 'id-and-alias-only' has both only in ID.
    expect(searchEntities(arch, 'orders oms').map((h) => h.id)).toEqual([
      'svc-1',
      'orders-svc',
      'orders-oms-legacy',
    ])
  })

  it('ranks entities with the first search term closer to the start of the name higher', () => {
    const arch = makeArch()
    arch.components['late-match'] = {
      id: 'late-match',
      name: 'Legacy Order Processor',
      type: 'service',
      container: 'core',
      technology: [],
      aliases: [],
      sources: [],
      artifacts: [],
      repoUrl: [],
    }
    arch.components['mid-match'] = {
      id: 'mid-match',
      name: 'Core Order Validator',
      type: 'service',
      container: 'core',
      technology: [],
      aliases: [],
      sources: [],
      artifacts: [],
      repoUrl: [],
    }
    arch.flows['start-match'] = {
      id: 'start-match',
      name: 'Order Fulfillment',
      steps: [],
      sources: [],
      artifacts: [],
    }
    // All three services rank ahead of flows, ordered by position of 'order' in name:
    // 'orders-svc' (0), 'mid-match' (5), 'late-match' (7), then flows, then id-only matches.
    expect(searchEntities(arch, 'order').map((h) => h.id)).toEqual([
      'orders-svc',
      'mid-match',
      'late-match',
      'checkout-flow',
      'start-match',
      'orders-to-links',
    ])
  })

  it('ranks component types with service first even when another type matches earlier in the name', () => {
    const arch = makeArch()
    arch.components['a-db'] = {
      id: 'a-db',
      name: 'Billing Store',
      type: 'database',
      container: 'core',
      technology: [],
      aliases: [],
      sources: [],
      artifacts: [],
      repoUrl: [],
    }
    arch.components['b-queue'] = {
      id: 'b-queue',
      name: 'Billing Events',
      type: 'queue',
      container: 'core',
      technology: [],
      aliases: [],
      sources: [],
      artifacts: [],
      repoUrl: [],
    }
    arch.components['z-service'] = {
      id: 'z-service',
      name: 'Core Billing Worker',
      type: 'service',
      container: 'core',
      technology: [],
      aliases: [],
      sources: [],
      artifacts: [],
      repoUrl: [],
    }
    arch.components['c-api'] = {
      id: 'c-api',
      name: 'Billing Gateway',
      type: 'api',
      container: 'core',
      technology: [],
      aliases: [],
      sources: [],
      artifacts: [],
      repoUrl: [],
    }
    expect(searchEntities(arch, 'billing').map((h) => h.id)).toEqual([
      'z-service',
      'c-api',
      'a-db',
      'b-queue',
    ])
  })
})

describe('isSearchFocusShortcut', () => {
  it('matches unmodified / and ignores modified, repeated, or other keys', () => {
    expect(isSearchFocusShortcut({ key: '/', metaKey: false, ctrlKey: false, altKey: false })).toBe(true)
    expect(isSearchFocusShortcut({ key: '/', metaKey: true, ctrlKey: false, altKey: false })).toBe(false)
    expect(isSearchFocusShortcut({ key: '/', metaKey: false, ctrlKey: true, altKey: false })).toBe(false)
    expect(isSearchFocusShortcut({ key: '/', metaKey: false, ctrlKey: false, altKey: true })).toBe(false)
    expect(isSearchFocusShortcut({ key: '/', metaKey: false, ctrlKey: false, altKey: false, repeat: true })).toBe(false)
    expect(isSearchFocusShortcut({ key: '?', metaKey: false, ctrlKey: false, altKey: false })).toBe(false)
  })
})
