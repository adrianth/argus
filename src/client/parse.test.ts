import { describe, expect, it } from 'vitest'
import { defaultPerspectiveId } from './model'
import { parseArchitecture } from './parse'
import example from './example.yaml?raw'

const doc = (body: string) => `schemaVersion: "1.0"\ndocument:\n  id: d\n  name: D\n${body}`

describe('parseArchitecture', () => {
  it('parses the example without errors', () => {
    const { architecture, diagnostics } = parseArchitecture(example)
    expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([])
    expect(Object.keys(architecture!.components)).toContain('cmp-member-service')
    expect(architecture!.groups['grp-clients'].members).toContain('cmp-member-service')
    expect(architecture!.perspectives['persp-deployment']).toBeDefined()
    expect(architecture!.components.aws).toBeUndefined()
  })

  it('reports YAML syntax errors with a position and no architecture', () => {
    const { architecture, diagnostics } = parseArchitecture('a: [1, 2')
    expect(architecture).toBeNull()
    expect(diagnostics[0]).toMatchObject({ severity: 'error', line: expect.any(Number) })
  })

  it('rejects an unsupported schema version but still loads entities', () => {
    const { architecture, diagnostics } = parseArchitecture(
      'schemaVersion: "3.0"\ndocument: {id: d, name: D}\ncomponents:\n  - id: a\n',
    )
    expect(diagnostics.some((d) => d.severity === 'error' && /schemaVersion/.test(d.message))).toBe(true)
    expect(architecture!.components.a).toBeDefined()
  })

  it('flags duplicate IDs and cross-type collisions, keeping the first definition', () => {
    const { architecture, diagnostics } = parseArchitecture(
      doc('containers:\n  - id: x\ncomponents:\n  - id: x\n  - id: y\n  - id: y\n    name: Second\n'),
    )
    expect(diagnostics.filter((d) => d.severity === 'error')).toHaveLength(2)
    expect(architecture!.groups.x).toBeDefined()
    expect(architecture!.components.x).toBeUndefined()
    expect(architecture!.components.y.name).toBeUndefined()
  })

  it('warns on unresolved references and errors on wrong-type references', () => {
    const { architecture, diagnostics } = parseArchitecture(
      doc(
        'components:\n  - id: a\n    container: nope\n    sources: [missing]\n  - id: b\n    container: a\n' +
          'connections:\n  - id: c\n    from: a\n    to: ghost\n',
      ),
    )
    const sev = (re: RegExp) => diagnostics.find((d) => re.test(d.message))?.severity
    expect(sev(/container "nope"/)).toBe('warning')
    expect(sev(/source "missing"/)).toBe('warning')
    expect(sev(/container "a" is a component/)).toBe('error')
    expect(sev(/"to" endpoint|to "ghost"/)).toBeDefined()
    expect(architecture!.components.a.container).toBeUndefined()
    expect(architecture!.connections.c.to).toBeUndefined()
  })

  it('treats null endpoints as missing and warns', () => {
    const { diagnostics } = parseArchitecture(doc('connections:\n  - id: c\n    from: null\n'))
    expect(diagnostics.filter((d) => /no "(from|to)" endpoint/.test(d.message))).toHaveLength(2)
  })

  it('warns on invalid ID format without dropping the entity', () => {
    const { architecture, diagnostics } = parseArchitecture(doc('components:\n  - id: Bad_Id\n'))
    expect(diagnostics.some((d) => d.severity === 'warning' && /recommended pattern/.test(d.message))).toBe(true)
    expect(diagnostics.some((d) => /prefix/.test(d.message))).toBe(false)
    expect(architecture!.components['Bad_Id']).toBeDefined()
  })

  it('warns when IDs omit recommended kind-based prefixes and accepts prefixed IDs cleanly', () => {
    const unprefixed = parseArchitecture(`schemaVersion: "2.0"
document: {id: d, name: D}
components:
  - id: order-service
perspectives:
  - id: logical
    groups:
      - id: ordering
        members: [order-service]
connections:
  - id: web-to-orders
    from: order-service
    to: ordering
flows:
  - id: place-order
    steps: [{connection: web-to-orders}]
sources:
  - id: shop-repo
artifacts:
  - id: order-api
    uri: https://example.com/openapi.yaml
`)
    const prefixWarnings = unprefixed.diagnostics.filter(
      (d) => d.severity === 'warning' && /does not use the recommended ".*" prefix/.test(d.message),
    )
    expect(prefixWarnings).toHaveLength(7)
    expect(prefixWarnings.map((d) => d.message)).toEqual([
      expect.stringContaining('"persp-" prefix for perspectives'),
      expect.stringContaining('"grp-" prefix for groups'),
      expect.stringContaining('"cmp-" prefix for components'),
      expect.stringContaining('"conn-" prefix for connections'),
      expect.stringContaining('"src-" prefix for sources'),
      expect.stringContaining('"art-" prefix for artifacts'),
      expect.stringContaining('"flow-" prefix for flows'),
    ])
    expect(unprefixed.architecture!.components['order-service']).toBeDefined()

    const prefixed = parseArchitecture(`schemaVersion: "2.0"
document: {id: shop-platform, name: Shop Platform}
components:
  - id: cmp-order-service
    name: Order Service
perspectives:
  - id: persp-logical
    name: Logical
    groups:
      - id: grp-ordering
        name: Ordering
        members: [cmp-order-service]
connections:
  - id: conn-orders-to-grp
    name: Link
    from: cmp-order-service
    to: grp-ordering
flows:
  - id: flow-place-order
    name: Place order
    steps: [{connection: conn-orders-to-grp}]
sources:
  - id: src-shop-repo
    title: Shop Repo
artifacts:
  - id: art-order-api
    title: Order API
    uri: https://example.com/openapi.yaml
`)
    expect(prefixed.diagnostics).toEqual([])
  })

  it('maps legacy and retired connection types onto interaction and style', () => {
    const { architecture, diagnostics } = parseArchitecture(
      doc(
        'components:\n  - id: a\n  - id: b\nconnections:\n' +
          ['publish-subscribe', 'database-access', 'batch', 'synchronous', 'smoke-signal']
            .map((t, i) => `  - id: c${i}\n    from: a\n    to: b\n    type: ${t}\n`)
            .join(''),
      ),
    )
    expect(architecture!.connections.c0).toMatchObject({ interaction: 'async', style: 'event' })
    expect(architecture!.connections.c1).toMatchObject({ interaction: 'sync', style: 'request-response' })
    expect(architecture!.connections.c2).toMatchObject({ interaction: 'async', style: 'batch' })
    expect(architecture!.connections.c3).toMatchObject({ interaction: 'sync', style: 'request-response' })
    expect(architecture!.connections.c0).not.toHaveProperty('type')
    expect(diagnostics.filter((d) => /unknown type/.test(d.message)).map((d) => d.entityId)).toEqual(['c4'])
    expect(diagnostics.filter((d) => /retired type/.test(d.message)).map((d) => d.entityId)).toEqual(['c0', 'c1'])
  })

  it('keeps interaction and style as given and drops unknown values', () => {
    const { architecture, diagnostics } = parseArchitecture(
      doc(
        'components:\n  - id: a\n  - id: b\nconnections:\n' +
          '  - id: c0\n    from: a\n    to: b\n    interaction: async\n    style: stream\n' +
          '  - id: c1\n    from: a\n    to: b\n    interaction: maybe\n    style: telepathy\n',
      ),
    )
    expect(architecture!.connections.c0).toMatchObject({ interaction: 'async', style: 'stream' })
    expect(architecture!.connections.c1.interaction).toBeUndefined()
    expect(architecture!.connections.c1.style).toBeUndefined()
    expect(
      diagnostics
        .filter((d) => d.severity === 'warning' && !/prefix/.test(d.message))
        .map((d) => d.entityId),
    ).toEqual(['c1', 'c1'])
  })

  it('defaults component aliases to an empty list and keeps given aliases', () => {
    const { architecture } = parseArchitecture(
      doc('components:\n  - id: a\n    aliases: [Billing, Invoicer]\n  - id: b\n'),
    )
    expect(architecture!.components.a.aliases).toEqual(['Billing', 'Invoicer'])
    expect(architecture!.components.b.aliases).toEqual([])
  })

  it('keeps valid flow confidence and drops unknown values with a warning', () => {
    const { architecture, diagnostics } = parseArchitecture(
      doc('flows:\n  - id: f1\n    confidence: documented\n  - id: f2\n    confidence: guessed\n'),
    )
    expect(architecture!.flows.f1.confidence).toBe('documented')
    expect(architecture!.flows.f2.confidence).toBeUndefined()
    expect(diagnostics.filter((d) => d.severity === 'warning' && !/prefix/.test(d.message))).toHaveLength(1)
  })

  it('keeps flow sources and artifacts and drops unknown references with a warning', () => {
    const { architecture, diagnostics } = parseArchitecture(
      doc(
        'sources:\n  - id: s1\nartifacts:\n  - id: a1\n    uri: x\nflows:\n  - id: f\n    description: d\n    sources: [s1, nope]\n    artifacts: [a1]\n',
      ),
    )
    expect(architecture!.flows.f.sources).toEqual(['s1'])
    expect(architecture!.flows.f.artifacts).toEqual(['a1'])
    expect(architecture!.flows.f.description).toBe('d')
    expect(diagnostics.filter((d) => d.severity === 'warning' && !/prefix/.test(d.message))).toHaveLength(1)
  })

  it('keeps valid lifecycle on components, connections and flows and drops unknown values with a warning', () => {
    const { architecture, diagnostics } = parseArchitecture(
      doc(
        'components:\n  - id: a\n    lifecycle: proposed\n  - id: b\n    lifecycle: dead\n' +
          'connections:\n  - id: c0\n    from: a\n    to: b\n    lifecycle: deprecated\n' +
          'flows:\n  - id: f1\n    lifecycle: historical\n',
      ),
    )
    expect(architecture!.components.a.lifecycle).toBe('proposed')
    expect(architecture!.components.b.lifecycle).toBeUndefined()
    expect(architecture!.connections.c0.lifecycle).toBe('deprecated')
    expect(architecture!.flows.f1.lifecycle).toBe('historical')
    expect(diagnostics.some((d) => d.severity === 'warning' && d.message.includes('lifecycle "dead"'))).toBe(true)
  })

  it('keeps valid confidence on components and connections and drops unknown values with a warning', () => {
    const { architecture, diagnostics } = parseArchitecture(
      doc(
        'components:\n  - id: a\n    confidence: verified\n  - id: b\n    confidence: guessed\n' +
          'connections:\n  - id: c0\n    from: a\n    to: b\n    confidence: inferred\n',
      ),
    )
    expect(architecture!.components.a.confidence).toBe('verified')
    expect(architecture!.components.b.confidence).toBeUndefined()
    expect(architecture!.connections.c0.confidence).toBe('inferred')
    expect(
      diagnostics
        .filter((d) => d.severity === 'warning' && !/prefix/.test(d.message))
        .map((d) => d.entityId),
    ).toEqual(['b'])
  })

  it('preserves unknown types and metadata', () => {
    const { architecture } = parseArchitecture(
      doc('components:\n  - id: a\n    type: hologram\n    metadata: {x: {y: 1}}\n'),
    )
    expect(architecture!.components.a.type).toBe('hologram')
    expect(architecture!.components.a.metadata).toEqual({ x: { y: 1 } })
  })

  it('preserves schema 2.0 component and connection extension bindings', () => {
    const { architecture, diagnostics } = parseArchitecture(`schemaVersion: "2.0"
document: {id: d, name: D}
components:
  - id: api
    extensions:
      newrelic:
        entityGuid: entity-1
        panels: [health, throughput, errors]
  - id: worker
connections:
  - id: api-to-worker
    from: api
    to: worker
    extensions:
      newrelic:
        panels: [traffic]
`)

    expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([])
    expect(architecture!.components.api.extensions).toEqual({
      newrelic: { entityGuid: 'entity-1', panels: ['health', 'throughput', 'errors'] },
    })
    expect(architecture!.connections['api-to-worker'].extensions).toEqual({
      newrelic: { panels: ['traffic'] },
    })
  })

  it('drops malformed bindings and ignores extensions in schema 1.0', () => {
    const v2 = parseArchitecture(`schemaVersion: "2.0"
document: {id: d, name: D}
components:
  - id: api
    extensions:
      newrelic: invalid
      custom: {enabled: true}
`)
    expect(v2.architecture!.components.api.extensions).toEqual({ custom: { enabled: true } })
    expect(v2.diagnostics.some((d) => d.severity === 'warning' && d.message.includes('newrelic'))).toBe(true)

    const v1 = parseArchitecture(
      doc('components:\n  - id: api\n    extensions:\n      newrelic: {entityGuid: entity-1}\n'),
    )
    expect(v1.architecture!.components.api.extensions).toBeUndefined()
    expect(v1.diagnostics.some((d) => d.severity === 'warning' && d.message.includes('schemaVersion "2.0"'))).toBe(true)
  })

  it('parses schemaVersion 2.0 perspectives, nested groups, and validates cardinality', () => {
    const { architecture, diagnostics } = parseArchitecture(`schemaVersion: "2.0"
document: {id: d, name: D}
components:
  - id: svc
    name: Service
  - id: db
    name: DB
  - id: nat
    name: NAT
    perspectives: [deployment]
perspectives:
  - id: logical
    name: Logical
    default: true
    groups:
      - id: core
        name: Core
        members: [svc, db]
      - id: other
        name: Other
        members: [svc]
  - id: deployment
    name: Deployment
    allowMultiple: true
    includeUngrouped: false
    groups:
      - id: gcp
        name: GCP
        type: cloud
        groups:
          - id: us
            name: US
            type: region
            members: [svc, db, nat]
          - id: eu
            name: EU
            type: region
            members: [svc, db]
connections:
  - id: failover
    from: svc
    fromGroup: us
    to: db
    toGroup: eu
`)
    expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([])
    expect(diagnostics.some((d) => d.severity === 'warning' && /allowMultiple/.test(d.message))).toBe(true)
    expect(architecture!.groups.core.members).toEqual(['svc', 'db'])
    expect(architecture!.groups.other.members).toEqual([])
    expect(architecture!.groups.us.parentId).toBe('gcp')
    expect(architecture!.groups.us.members).toEqual(['svc', 'db', 'nat'])
    expect(architecture!.groups.eu.members).toEqual(['svc', 'db'])
    expect(architecture!.connections.failover).toMatchObject({ fromGroup: 'us', toGroup: 'eu' })
  })

  it('parses document.defaults and prefers defaults.perspective over perspective.default', () => {
    const { architecture, diagnostics } = parseArchitecture(`schemaVersion: "2.0"
document:
  id: d
  name: D
  defaults:
    layout: layered-down
    perspective: deployment
    flow: main-flow
    focus: [svc, prod, svc]
components:
  - id: svc
    name: Service
  - id: db
    name: DB
perspectives:
  - id: logical
    name: Logical
    default: true
    groups:
      - id: core
        name: Core
        members: [svc, db]
  - id: deployment
    name: Deployment
    groups:
      - id: prod
        name: Prod
        members: [svc, db]
connections:
  - id: svc-db
    from: svc
    to: db
flows:
  - id: main-flow
    name: Main
    steps:
      - connection: svc-db
`)
    expect(diagnostics.filter((d) => !/prefix/.test(d.message))).toEqual([])
    expect(architecture!.document?.defaults).toEqual({
      layout: 'layered-down',
      perspective: 'deployment',
      flow: 'main-flow',
      focus: ['svc', 'prod'],
    })
    expect(defaultPerspectiveId(architecture!)).toBe('deployment')
  })

  it('warns and drops invalid defaults values, unknown keys, bad types, and wrong-kind focus IDs', () => {
    const { architecture, diagnostics } = parseArchitecture(`schemaVersion: "2.0"
document:
  id: d
  name: D
  defaults:
    layouts: stress
    layout: bogus-layout
    perspective: missing-p
    flow: missing-f
    focus: [svc, missing-id, svc-db, src-1, 42]
components:
  - id: svc
    name: Service
  - id: db
    name: DB
connections:
  - id: svc-db
    from: svc
    to: db
sources:
  - id: src-1
    title: Repo
`)
    expect(architecture!.document?.defaults).toEqual({ focus: ['svc'] })
    expect(diagnostics.every((d) => d.severity === 'warning')).toBe(true)
    expect(diagnostics.some((d) => /unknown property "layouts"/.test(d.message))).toBe(true)
    expect(diagnostics.some((d) => /unknown layout "bogus-layout"/.test(d.message))).toBe(true)
    expect(diagnostics.some((d) => /perspective "missing-p"/.test(d.message))).toBe(true)
    expect(diagnostics.some((d) => /flow "missing-f"/.test(d.message))).toBe(true)
    expect(diagnostics.some((d) => /focus "missing-id"/.test(d.message))).toBe(true)
    expect(diagnostics.some((d) => /focus "svc-db" is a connection/.test(d.message))).toBe(true)
    expect(diagnostics.some((d) => /focus "src-1" is a source/.test(d.message))).toBe(true)
    expect(diagnostics.some((d) => /non-empty strings/.test(d.message))).toBe(true)
  })

  it('keeps valid sibling defaults when one defaults field has the wrong type', () => {
    const { architecture, diagnostics } = parseArchitecture(`schemaVersion: "2.0"
document:
  id: d
  name: D
  defaults:
    layout: force
    focus: svc
components:
  - id: svc
    name: Service
`)
    expect(architecture!.document?.defaults).toEqual({ layout: 'stress+layered-down' })
    expect(diagnostics.filter((d) => !/prefix/.test(d.message))).toEqual([
      expect.objectContaining({
        severity: 'warning',
        message: expect.stringContaining('document.defaults.focus must be a list'),
      }),
    ])
  })

  it('normalizes bare shorthands and legacy force layout silently while accepting outer+inner layouts', () => {
    for (const [input, expected] of [
      ['stress', 'stress+layered-down'],
      ['mrtree', 'mrtree+mrtree'],
      ['force', 'stress+layered-down'],
      ['stress+layered-down', 'stress+layered-down'],
      ['layered-down+grid', 'layered-down+grid'],
      ['grid', 'grid+layered-down'],
      ['radial', 'radial+layered-down'],
      ['radial+stress', 'radial+stress'],
      ['grid+mrtree', 'grid+mrtree'],
    ]) {
      const { architecture, diagnostics } = parseArchitecture(`schemaVersion: "2.0"
document:
  id: d
  name: D
  defaults:
    layout: ${input}
components:
  - id: svc
    name: Service
`)
      expect(architecture!.document?.defaults?.layout).toBe(expected)
      expect(diagnostics.filter((d) => !/prefix/.test(d.message))).toEqual([])
    }
  })

  it('warns on cross-field defaults mismatches (perspective/flow conflict and hidden focus IDs)', () => {
    const { architecture, diagnostics } = parseArchitecture(`schemaVersion: "2.0"
document:
  id: d
  name: D
  defaults:
    perspective: deployment
    flow: main-flow
    focus: [svc, core, logical-only, ungrouped, unused-comp]
components:
  - id: svc
    name: Service
  - id: db
    name: DB
  - id: logical-only
    name: Logical Only
    perspectives: [logical]
  - id: ungrouped
    name: Ungrouped
  - id: unused-comp
    name: Unused
perspectives:
  - id: logical
    name: Logical
    default: true
    groups:
      - id: core
        name: Core
        members: [svc, db, logical-only]
  - id: deployment
    name: Deployment
    includeUngrouped: false
    groups:
      - id: prod
        name: Prod
        members: [svc, db, unused-comp]
connections:
  - id: svc-db
    from: svc
    to: db
flows:
  - id: main-flow
    name: Main
    perspectives: [logical]
    steps:
      - connection: svc-db
`)
    expect(architecture!.document?.defaults).toEqual({
      perspective: 'deployment',
      flow: 'main-flow',
      focus: ['svc', 'core'],
    })
    expect(diagnostics.every((d) => d.severity === 'warning')).toBe(true)
    expect(diagnostics.some((d) => /restricted to perspectives \[logical\]/.test(d.message))).toBe(true)
    expect(diagnostics.some((d) => /focus "unused-comp" is not part of the default flow "main-flow"/.test(d.message))).toBe(true)
    // Because defaults.flow restricts perspectives to [logical], focus is validated against the effective logical perspective.
    expect(diagnostics.some((d) => /focus group "core" belongs to perspective "logical"/.test(d.message))).toBe(false)
    expect(diagnostics.some((d) => /focus component "logical-only" is hidden/.test(d.message))).toBe(false)
    expect(diagnostics.some((d) => /focus component "ungrouped" is ungrouped and hidden/.test(d.message))).toBe(false)
  })

  it('warns on focus targets hidden in the default perspective when flow does not override it', () => {
    const { diagnostics } = parseArchitecture(`schemaVersion: "2.0"
document:
  id: d
  name: D
  defaults:
    perspective: deployment
    focus: [core, logical-only, ungrouped]
components:
  - id: svc
    name: Service
  - id: logical-only
    name: Logical Only
    perspectives: [logical]
  - id: ungrouped
    name: Ungrouped
perspectives:
  - id: logical
    name: Logical
    default: true
    groups:
      - id: core
        name: Core
        members: [svc, logical-only]
  - id: deployment
    name: Deployment
    includeUngrouped: false
    groups:
      - id: prod
        name: Prod
        members: [svc]
`)
    expect(diagnostics.some((d) => /focus group "core" belongs to perspective "logical"/.test(d.message))).toBe(true)
    expect(diagnostics.some((d) => /focus component "logical-only" is hidden/.test(d.message))).toBe(true)
    expect(diagnostics.some((d) => /focus component "ungrouped" is ungrouped and hidden/.test(d.message))).toBe(true)
  })

  it('parses document.defaults.toolbar and warns on invalid types or unknown keys', () => {
    const valid = parseArchitecture(`schemaVersion: "2.0"
document:
  id: d
  name: D
  defaults:
    toolbar:
      visible: true
      autoHide: false
      brand: false
      download: true
`)
    expect(valid.diagnostics).toEqual([])
    expect(valid.architecture!.document?.defaults).toEqual({
      toolbar: {
        visible: true,
        autoHide: false,
        items: { brand: false, download: true },
      },
    })

    const invalid = parseArchitecture(`schemaVersion: "2.0"
document:
  id: d
  name: D
  defaults:
    toolbar:
      visible: "yes"
      autoHide: true
      bogus: false
      search: 1
`)
    expect(invalid.architecture!.document?.defaults).toEqual({
      toolbar: { autoHide: true },
    })
    expect(invalid.diagnostics.every((d) => d.severity === 'warning')).toBe(true)
    expect(invalid.diagnostics.some((d) => /toolbar\.visible must be a boolean/.test(d.message))).toBe(true)
    expect(invalid.diagnostics.some((d) => /toolbar has unknown property "bogus"/.test(d.message))).toBe(true)
    expect(invalid.diagnostics.some((d) => /toolbar\.search must be a boolean/.test(d.message))).toBe(true)

    const nonMapping = parseArchitecture(`schemaVersion: "2.0"
document:
  id: d
  name: D
  defaults:
    toolbar: false
`)
    expect(nonMapping.architecture!.document?.defaults).toBeUndefined()
    expect(nonMapping.diagnostics.some((d) => /toolbar must be a mapping/.test(d.message))).toBe(true)
  })

  it('reports line and column numbers for schema, reference, enum, and defaults diagnostics', () => {
    const yaml = [
      'schemaVersion: "2.0"', // 1
      'document:', // 2
      '  id: d', // 3
      '  name: D', // 4
      '  defaults:', // 5
      '    unknownProp:', // 6
      '      - a', // 7
      '    focus:', // 8
      '      - missing-focus', // 9
      'components:', // 10
      '  - id: Bad_Id', // 11
      '    name: Bad', // 12
      '    lifecycle: bogus', // 13
      '  - id: Bad_Id', // 14
      '    name: Dup', // 15
      'connections:', // 16
      '  - id: c1', // 17
      '    from: Bad_Id', // 18
      '    to: missing-comp', // 19
      'flows:', // 20
      '  - id: f1', // 21
      '    steps:', // 22
      '      - connection: missing-conn', // 23
    ].join('\n')

    const { diagnostics } = parseArchitecture(yaml)
    const byMsg = (re: RegExp) => diagnostics.find((d) => re.test(d.message))

    expect(byMsg(/unknown property "unknownProp"/)).toMatchObject({ line: 6, column: 5 })
    expect(byMsg(/focus "missing-focus" does not exist/)).toMatchObject({ line: 9, column: 9 })
    expect(byMsg(/ID "Bad_Id" does not match/)).toMatchObject({ line: 11, column: 9 })
    expect(byMsg(/unknown lifecycle "bogus"/)).toMatchObject({ line: 13, column: 16 })
    expect(byMsg(/Duplicate component "Bad_Id"/)).toMatchObject({ line: 14, column: 9 })
    expect(byMsg(/c1: to "missing-comp" does not exist/)).toMatchObject({ line: 19, column: 9 })
    expect(byMsg(/Flow "f1": connection "missing-conn" does not exist/)).toMatchObject({ line: 23, column: 21 })
  })
})
