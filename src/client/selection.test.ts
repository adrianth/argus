import { describe, expect, it } from 'vitest'
import { filterByFlow, isEntityInView } from './graph'
import { parseArchitecture } from './parse'
import { selectionInView } from './selection'

const yaml = `
schemaVersion: "2.0"
document:
  name: Test
perspectives:
  - id: logical
    name: Logical
    default: true
    groups:
      - id: core
        name: Core
        members: [api, db]
  - id: deploy
    name: Deploy
    includeUngrouped: false
    groups:
      - id: cluster
        name: Cluster
        members: [api, worker]
components:
  - id: api
    name: API
  - id: db
    name: DB
  - id: worker
    name: Worker
connections:
  - id: api-db
    from: api
    to: db
  - id: api-worker
    from: api
    to: worker
flows:
  - id: write
    name: Write
    steps:
      - connection: api-db
`

const arch = parseArchitecture(yaml).architecture!
const flowArch = filterByFlow(arch, arch.flows.write)

describe('isEntityInView', () => {
  it('follows perspective membership for components, groups, and connections', () => {
    expect(isEntityInView(arch, arch, 'db', 'logical')).toBe(true)
    expect(isEntityInView(arch, arch, 'db', 'deploy')).toBe(false)
    expect(isEntityInView(arch, arch, 'core', 'logical')).toBe(true)
    expect(isEntityInView(arch, arch, 'core', 'deploy')).toBe(false)
    expect(isEntityInView(arch, arch, 'api-db', 'deploy')).toBe(false)
    expect(isEntityInView(arch, arch, 'api-worker', 'deploy')).toBe(true)
  })

  it('hides entities removed by an active flow', () => {
    expect(isEntityInView(arch, flowArch, 'api-db', 'logical')).toBe(true)
    expect(isEntityInView(arch, flowArch, 'worker', 'logical')).toBe(false)
    expect(isEntityInView(arch, flowArch, 'api-worker', 'logical')).toBe(false)
  })

  it('treats other entity kinds as always in view', () => {
    expect(isEntityInView(arch, flowArch, 'write', 'deploy')).toBe(true)
  })
})

describe('selectionInView', () => {
  const bundle = { type: 'bundle' as const, edgeId: 'bundle:api>x', connectionIds: ['api-db', 'api-worker'], source: 'api', target: 'x' }

  it('keeps an in-view selection and hides one outside the view', () => {
    const selection = { type: 'entity' as const, id: 'db' }
    expect(selectionInView(selection, arch, arch, 'logical')).toBe(selection)
    expect(selectionInView(selection, arch, arch, 'deploy')).toBeNull()
  })

  it('narrows bundles to their in-view connections', () => {
    expect(selectionInView(bundle, arch, arch, '')).toBe(bundle)
    expect(selectionInView(bundle, arch, arch, 'deploy')).toEqual({ type: 'entity', id: 'api-worker' })
    expect(selectionInView({ ...bundle, connectionIds: ['api-db'] }, arch, arch, 'deploy')).toBeNull()
  })
})
