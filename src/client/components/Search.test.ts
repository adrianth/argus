import { describe, expect, it } from 'vitest'
import type { Architecture } from '../model'
import { isSearchFocusShortcut, makeSearchSnippet, parseSearchTerms, searchEntities } from './Search'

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

  it('treats alias matches as name matches ahead of ID matches across kinds', () => {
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
    // Component 'alias-only' matches 'checkout' in its alias (treated as name match, rank 0)
    // and therefore ranks ahead of flow 'checkout-flow' (rank 0, lower kind order)
    // and component 'checkout-id-only' (ID-only, rank 2).
    expect(searchEntities(arch, 'checkout').map((h) => h.id)).toEqual([
      'alias-only',
      'checkout-flow',
      'checkout-id-only',
    ])
  })

  it('ranks full name/alias matches ahead of partial name/alias + ID matches and ID-only matches', () => {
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
    arch.components['name-and-id'] = {
      id: 'oms-adapter',
      name: 'Orders Adapter',
      type: 'service',
      container: 'core',
      technology: [],
      aliases: [],
      sources: [],
      artifacts: [],
      repoUrl: [],
    }
    arch.components['id-only'] = {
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
    // 'orders-svc' (name 'Orders' + alias 'OMS') and 'svc-1' (both in name) are rank 0;
    // 'oms-adapter' (name 'Orders' + ID 'oms') is rank 1;
    // 'orders-oms-legacy' (both only in ID) is rank 2.
    expect(searchEntities(arch, 'orders oms').map((h) => h.id)).toEqual([
      'orders-svc',
      'svc-1',
      'oms-adapter',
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

  it('orders all kinds as component, connection, flow, artifact, group, then source', () => {
    const arch = makeArch()
    arch.groups['grp-alpha'] = {
      id: 'grp-alpha',
      name: 'Alpha Group',
      perspectiveId: 'logical',
      technology: [],
      members: [],
      children: [],
      sources: [],
      artifacts: [],
    }
    arch.connections['conn-alpha'] = {
      id: 'conn-alpha',
      name: 'Alpha Connection',
      from: 'orders-svc',
      to: 'link-db',
      sources: [],
      artifacts: [],
    }
    arch.flows['flow-alpha'] = {
      id: 'flow-alpha',
      name: 'Alpha Flow',
      steps: [],
      sources: [],
      artifacts: [],
    }
    arch.artifacts['art-alpha'] = {
      id: 'art-alpha',
      title: 'Alpha Artifact',
    }
    arch.sources['src-alpha'] = {
      id: 'src-alpha',
      title: 'Alpha Source',
    }
    arch.components['cmp-alpha'] = {
      id: 'cmp-alpha',
      name: 'Alpha Component',
      type: 'service',
      container: 'core',
      technology: [],
      aliases: [],
      sources: [],
      artifacts: [],
      repoUrl: [],
    }
    expect(searchEntities(arch, 'alpha').map((h) => h.id)).toEqual([
      'cmp-alpha',
      'conn-alpha',
      'flow-alpha',
      'art-alpha',
      'grp-alpha',
      'src-alpha',
    ])
  })

  it('searches descriptions at lower priority than name, alias, and ID, and includes a snippet', () => {
    const arch = makeArch()
    arch.components['cmp-desc'] = {
      id: 'cmp-desc',
      name: 'Catalog Service',
      description: 'Publishes idempotent webhook retries for downstream consumers.',
      type: 'service',
      container: 'core',
      technology: [],
      aliases: [],
      sources: [],
      artifacts: [],
      repoUrl: [],
    }
    arch.components['cmp-id'] = {
      id: 'webhook-dispatcher',
      name: 'Event Relay',
      type: 'service',
      container: 'core',
      technology: [],
      aliases: [],
      sources: [],
      artifacts: [],
      repoUrl: [],
    }
    arch.components['cmp-name'] = {
      id: 'cmp-name',
      name: 'Webhook API',
      type: 'service',
      container: 'core',
      technology: [],
      aliases: [],
      sources: [],
      artifacts: [],
      repoUrl: [],
    }
    const hits = searchEntities(arch, 'webhook')
    expect(hits.map((h) => h.id)).toEqual(['cmp-name', 'webhook-dispatcher', 'cmp-desc'])
    expect(hits[0].snippet).toBeUndefined()
    expect(hits[1].snippet).toBeUndefined()
    expect(hits[2].snippet).toEqual({
      field: 'description',
      text: 'Publishes idempotent webhook retries for downstream consumers.',
    })
  })

  it('searches flow step names and descriptions as part of the parent flow at description rank', () => {
    const arch = makeArch()
    arch.flows['checkout-flow'].steps = [
      { connection: 'orders-to-links', name: 'Reserve Inventory', description: 'Checks warehouse stock levels.' },
    ]
    const byStepName = searchEntities(arch, 'reserve')
    expect(byStepName.map((h) => h.id)).toEqual(['checkout-flow'])
    expect(byStepName[0].snippet).toEqual({
      field: 'step',
      text: 'Reserve Inventory: Checks warehouse stock levels.',
    })

    const byStepDesc = searchEntities(arch, 'warehouse')
    expect(byStepDesc.map((h) => h.id)).toEqual(['checkout-flow'])
    expect(byStepDesc[0].snippet).toEqual({
      field: 'step',
      text: 'Reserve Inventory: Checks warehouse stock levels.',
    })

    // Step match (rank 3) ranks behind a component ID match (rank 2).
    arch.components['warehouse-id'] = {
      id: 'warehouse-id',
      name: 'Stock Adapter',
      type: 'service',
      container: 'core',
      technology: [],
      aliases: [],
      sources: [],
      artifacts: [],
      repoUrl: [],
    }
    expect(searchEntities(arch, 'warehouse').map((h) => h.id)).toEqual(['warehouse-id', 'checkout-flow'])
  })

  it('searches artifacts by title, id, description, and content in priority order, ignoring uri/type/format/metadata', () => {
    const arch = makeArch()
    arch.artifacts['art-title'] = { id: 'art-title', title: 'Ledger Spec', content: 'unrelated' }
    arch.artifacts['ledger-id'] = { id: 'ledger-id', title: 'Accounting Doc' }
    arch.artifacts['art-desc'] = { id: 'art-desc', title: 'Finance Notes', description: 'Covers ledger reconciliation rules.' }
    arch.artifacts['art-content'] = {
      id: 'art-content',
      title: 'Sequence Diagram',
      content: 'sequenceDiagram\n  API->>Ledger: postEntry',
    }
    arch.artifacts['art-ignored'] = {
      id: 'art-ignored',
      title: 'Other Doc',
      uri: 'https://example.com/ledger',
      type: 'ledger-spec',
      format: 'ledger',
      metadata: { domain: 'ledger' },
    }
    const hits = searchEntities(arch, 'ledger')
    expect(hits.map((h) => h.id)).toEqual(['art-title', 'ledger-id', 'art-desc', 'art-content'])
    expect(hits[0].snippet).toBeUndefined()
    expect(hits[1].snippet).toBeUndefined()
    expect(hits[2].snippet).toEqual({ field: 'description', text: 'Covers ledger reconciliation rules.' })
    expect(hits[3].snippet).toEqual({ field: 'content', text: 'sequenceDiagram API->>Ledger: postEntry' })
  })

  it('ranks artifact title matches ahead of component description matches', () => {
    const arch = makeArch()
    arch.components['cmp-desc'] = {
      id: 'cmp-desc',
      name: 'Core Service',
      description: 'Uses reconciliation rules overnight.',
      type: 'service',
      container: 'core',
      technology: [],
      aliases: [],
      sources: [],
      artifacts: [],
      repoUrl: [],
    }
    arch.artifacts['art-title'] = { id: 'art-title', title: 'Reconciliation Spec' }
    expect(searchEntities(arch, 'reconciliation').map((h) => h.id)).toEqual(['art-title', 'cmp-desc'])
  })

  it('searches sources by title, id, and description, ignoring uri/type/metadata', () => {
    const arch = makeArch()
    arch.sources['src-title'] = { id: 'src-title', title: 'Payments RFC' }
    arch.sources['payments-rfc-id'] = { id: 'payments-rfc-id', title: 'Design Doc' }
    arch.sources['src-desc'] = { id: 'src-desc', title: 'Wiki Page', description: 'Explains payments retry policy.' }
    arch.sources['src-ignored'] = {
      id: 'src-ignored',
      title: 'Other Source',
      uri: 'https://example.com/payments',
      type: 'payments-doc',
      metadata: { owner: 'payments' },
    }
    const hits = searchEntities(arch, 'payments')
    expect(hits.map((h) => h.id)).toEqual(['src-title', 'payments-rfc-id', 'src-desc'])
    expect(hits[2].snippet).toEqual({ field: 'description', text: 'Explains payments retry policy.' })
  })
})

describe('makeSearchSnippet', () => {
  it('collapses whitespace and returns short text intact', () => {
    expect(makeSearchSnippet('  hello\n   world  ', ['world'])).toBe('hello world')
  })

  it('centers long text around the first matching term with ellipses', () => {
    const text = `${'a'.repeat(80)} needle ${'b'.repeat(80)}`
    const snippet = makeSearchSnippet(text, ['needle'], 40)
    expect(snippet).toContain('needle')
    expect(snippet.startsWith('…')).toBe(true)
    expect(snippet.endsWith('…')).toBe(true)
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
