import { describe, expect, it } from 'vitest'
import { buildExportHtml, DATA_ELEMENT_ID } from './exporter'

describe('buildExportHtml', () => {
  it('strips the argus-server meta hint while embedding payload and title', () => {
    const template = [
      '<!doctype html>',
      '<html>',
      '<head>',
      '  <title>Argus</title>',
      '  <meta name="argus-server" content="1" />',
      '</head>',
      '<body><div id="root"></div></body>',
      '</html>',
    ].join('\n')

    const out = buildExportHtml(
      template,
      {
        fileName: 'demo.yaml',
        yaml: 'schemaVersion: "2.0"\n',
        view: { layout: 'stress+grid', collapsed: [] },
        extensions: {
          version: '0.1',
          generatedAt: '2026-12-26T23:00:00.000Z',
          observations: [],
        },
      },
      'My Arch',
    )

    expect(out).not.toContain('argus-server')
    expect(out).toContain('<title>My Arch</title>')
    expect(out).toContain(`id="${DATA_ELEMENT_ID}"`)
    expect(out).toContain('"extensions"')
  })
})
