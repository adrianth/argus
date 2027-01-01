import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { Architecture } from '../model'
import {
  ARTIFACTS_OPEN_KEY,
  clampFlowHeight,
  clampSidebarWidth,
  CONNECTIONS_OPEN_KEY,
  GROUPS_OPEN_KEY,
  isSidebarToggleShortcut,
  loadOpen,
  MIN_SIDEBAR_WIDTH,
  resolveSidebarResize,
  saveOpen,
  Sidebar,
  SIDEBAR_HIDE_THRESHOLD,
  SOURCES_OPEN_KEY,
} from './Sidebar'
import {
  ArtifactViewer,
  getArtifactChips,
  isElementOverflowing,
  isMarkdownArtifact,
  isMermaidArtifact,
  loadMermaid,
  MERMAID_CDN_INTEGRITY,
  MERMAID_CDN_URL,
  MermaidLoadError,
  nextMermaidZoom,
  parseSvgDimensions,
  renderMarkdown,
  resetMermaidLoaderForTest,
  UriLine,
  type MermaidApi,
} from './ArtifactViewer'

function makeArch(): Architecture {
  return {
    sources: {},
    artifacts: {},
    flows: {},
    perspectives: {
      logical: { id: 'logical', name: 'Logical', default: true, includeUngrouped: true, sources: [], artifacts: [], rootGroupIds: ['core'] },
    },
    groups: {
      core: { id: 'core', name: 'Core', perspectiveId: 'logical', technology: [], members: ['api', 'db'], children: [], sources: [], artifacts: [] },
    },
    components: {
      api: { id: 'api', name: 'API Service', type: 'service', container: 'core', technology: [], aliases: [], sources: [], artifacts: [], repoUrl: [] },
      db: { id: 'db', name: 'Orders DB', type: 'database', container: 'core', technology: [], aliases: [], sources: [], artifacts: [], repoUrl: [] },
      mystery: { id: 'mystery', name: 'Mystery', aliases: [], technology: [], sources: [], artifacts: [], repoUrl: [] },
    },
    connections: {
      'api-db': { id: 'api-db', from: 'api', to: 'db', sources: [], artifacts: [] },
      'core-mystery': { id: 'core-mystery', from: 'core', to: 'mystery', sources: [], artifacts: [] },
    },
  }
}

describe('Sidebar component links', () => {
  it('renders the colored type icon between COMP and the component name in container members and connection links', () => {
    const arch = makeArch()
    const html = renderToStaticMarkup(
      createElement(Sidebar, {
        arch,
        selection: { type: 'entity', id: 'core' },
        onNavigate: () => {},
        canBack: false,
        canForward: false,
        onBack: () => {},
        onForward: () => {},
      }),
    )

    expect(html).toMatch(
      /<span class="kind kind-component">comp<\/span><span class="entity-type-icon t-service"><svg class="type-icon"[^>]*>.*?<\/svg><\/span>API Service/,
    )
    expect(html).toMatch(
      /<span class="kind kind-component">comp<\/span><span class="entity-type-icon t-database"><svg class="type-icon"[^>]*>.*?<\/svg><\/span>Orders DB/,
    )
    expect(html).toMatch(
      /<span class="kind kind-component">comp<\/span><span class="entity-type-icon t-other"><svg class="type-icon"[^>]*>.*?<\/svg><\/span>Mystery/,
    )
  })

  it('does not render a type icon for container links', () => {
    const arch = makeArch()
    const html = renderToStaticMarkup(
      createElement(Sidebar, {
        arch,
        selection: { type: 'entity', id: 'core-mystery' },
        onNavigate: () => {},
        canBack: false,
        canForward: false,
        onBack: () => {},
        onForward: () => {},
      }),
    )

    expect(html).toContain('<span class="kind kind-group">grp</span>Core</button>')
    expect(html).toMatch(
      /<span class="kind kind-component">comp<\/span><span class="entity-type-icon t-other"><svg class="type-icon"[^>]*>.*?<\/svg><\/span>Mystery/,
    )
  })

  it('prefixes the connection subtitle with the workflow icon', () => {
    const arch = makeArch()
    const html = renderToStaticMarkup(
      createElement(Sidebar, {
        arch,
        selection: { type: 'entity', id: 'api-db' },
        onNavigate: () => {},
        canBack: false,
        canForward: false,
        onBack: () => {},
        onForward: () => {},
      }),
    )

    expect(html).toMatch(
      /<div class="muted"><span class="subtitle-type"><svg[^>]*width="14" height="14"[^>]*><rect width="8" height="8" x="3" y="3" rx="2"><\/rect><path d="M7 11v4a2 2 0 0 0 2 2h4"><\/path><rect width="8" height="8" x="13" y="13" rx="2"><\/rect><\/svg> connection<\/span><\/div>/,
    )
  })
})

describe('Sidebar category counts', () => {
  it('displays entity counts in parentheses for sources, artifacts, connections, flows, and components', () => {
    const arch: Architecture = {
      sources: {
        s1: { id: 's1', title: 'Repo', type: 'git', uri: 'https://example.com' },
        s2: { id: 's2', title: 'Doc', type: 'doc', uri: 'https://example.com/doc' },
      },
      artifacts: {
        a1: { id: 'a1', title: 'Spec', type: 'markdown', content: '# Spec' },
      },
      flows: {
        f1: { id: 'f1', name: 'Checkout', steps: [{ connection: 'api-db' }], sources: [], artifacts: [] },
        f2: { id: 'f2', name: 'Refund', steps: [{ connection: 'api-db' }], sources: [], artifacts: [] },
        f3: { id: 'f3', name: 'Sync', steps: [{ connection: 'ext-api' }], sources: [], artifacts: [] },
      },
      perspectives: {
        logical: { id: 'logical', name: 'Logical', default: true, includeUngrouped: true, sources: [], artifacts: [], rootGroupIds: ['core'] },
      },
      groups: {
        core: { id: 'core', name: 'Core', perspectiveId: 'logical', technology: [], members: ['api', 'db'], children: [], sources: ['s1'], artifacts: ['a1'] },
      },
      components: {
        api: {
          id: 'api',
          name: 'API Service',
          type: 'service',
          container: 'core',
          technology: [],
          aliases: [],
          sources: ['s1', 's2'],
          artifacts: ['a1'],
          repoUrl: [],
        },
        db: { id: 'db', name: 'Orders DB', type: 'database', container: 'core', technology: [], aliases: [], sources: [], artifacts: [], repoUrl: [] },
        ext: { id: 'ext', name: 'Gateway', type: 'service', technology: [], aliases: [], sources: [], artifacts: [], repoUrl: [] },
      },
      connections: {
        'api-db': { id: 'api-db', from: 'api', to: 'db', sources: ['s1'], artifacts: ['a1'] },
        'api-ext': { id: 'api-ext', from: 'api', to: 'ext', sources: [], artifacts: [] },
        'ext-api': { id: 'ext-api', from: 'ext', to: 'api', sources: [], artifacts: [] },
        'core-ext': { id: 'core-ext', from: 'core', to: 'ext', sources: [], artifacts: [] },
      },
    }

    const compHtml = renderToStaticMarkup(
      createElement(Sidebar, {
        arch,
        selection: { type: 'entity', id: 'api' },
        onNavigate: () => {},
        canBack: false,
        canForward: false,
        onBack: () => {},
        onForward: () => {},
      }),
    )

    expect(compHtml).toContain('<details class="section-disclosure sources-disclosure">')
    expect(compHtml).toMatch(/<summary class="disclosure-summary"><svg[^>]*>.*?<\/svg><span>Sources \(2\)<\/span><\/summary>/)
    expect(compHtml).toContain('<details class="section-disclosure groups-disclosure">')
    expect(compHtml).toMatch(/<summary class="disclosure-summary"><svg[^>]*>.*?<\/svg><span>Groups \(1\)<\/span><\/summary>/)
    expect(compHtml).toContain('<details class="section-disclosure artifacts-disclosure">')
    expect(compHtml).toMatch(/<summary class="disclosure-summary"><svg[^>]*>.*?<\/svg><span>Artifacts \(1\)<\/span><\/summary>/)
    expect(compHtml).toContain('<details class="section-disclosure connections-disclosure">')
    expect(compHtml).toMatch(/<summary class="disclosure-summary"><svg[^>]*>.*?<\/svg><span>Connections \(3\)<\/span><\/summary>/)
    expect(compHtml).toContain('<h4>Incoming (1)</h4>')
    expect(compHtml).toContain('<h4>Outgoing (2)</h4>')
    expect(compHtml.indexOf('<h4>Incoming (1)</h4>')).toBeLessThan(compHtml.indexOf('<h4>Outgoing (2)</h4>'))
    expect(compHtml).toContain('<h3>Flows</h3>')
    expect(compHtml.indexOf('<h3>Flows</h3>')).toBeLessThan(compHtml.indexOf('connections-disclosure'))
    expect(compHtml.indexOf('connections-disclosure')).toBeLessThan(compHtml.indexOf('groups-disclosure'))
    expect(compHtml.indexOf('groups-disclosure')).toBeLessThan(compHtml.indexOf('artifacts-disclosure'))
    expect(compHtml.indexOf('artifacts-disclosure')).toBeLessThan(compHtml.indexOf('sources-disclosure'))

    const connHtml = renderToStaticMarkup(
      createElement(Sidebar, {
        arch,
        selection: { type: 'entity', id: 'api-db' },
        onNavigate: () => {},
        canBack: false,
        canForward: false,
        onBack: () => {},
        onForward: () => {},
      }),
    )

    expect(connHtml).toContain('<h3>Flows</h3>')
    expect(connHtml.indexOf('<h3>Flows</h3>')).toBeLessThan(connHtml.indexOf('artifacts-disclosure'))
    expect(connHtml.indexOf('artifacts-disclosure')).toBeLessThan(connHtml.indexOf('sources-disclosure'))

    const contHtml = renderToStaticMarkup(
      createElement(Sidebar, {
        arch,
        selection: { type: 'entity', id: 'core' },
        onNavigate: () => {},
        canBack: false,
        canForward: false,
        onBack: () => {},
        onForward: () => {},
      }),
    )

    expect(contHtml).toContain('<h3>Components (2)</h3>')
    expect(contHtml).toContain('<details class="section-disclosure connections-disclosure">')
    expect(contHtml).toMatch(/<summary class="disclosure-summary"><svg[^>]*>.*?<\/svg><span>Connections \(1\)<\/span><\/summary>/)
    expect(contHtml).toContain('<h4>Outgoing (1)</h4>')
    expect(contHtml.indexOf('connections-disclosure')).toBeLessThan(contHtml.indexOf('artifacts-disclosure'))
    expect(contHtml.indexOf('artifacts-disclosure')).toBeLessThan(contHtml.indexOf('sources-disclosure'))
  })

  it('renders artifact title and type chip inline inside a single summary span like sources', () => {
    const arch: Architecture = {
      sources: {
        s1: { id: 's1', title: 'Repo', type: 'git', uri: 'https://example.com' },
      },
      artifacts: {
        a1: { id: 'a1', title: 'Spec', type: 'markdown', content: '# Spec' },
      },
      flows: {},
      perspectives: {},
      groups: {},
      components: {
        api: {
          id: 'api',
          name: 'API Service',
          type: 'service',
          technology: [],
          aliases: [],
          sources: ['s1'],
          artifacts: ['a1'],
          repoUrl: [],
        },
      },
      connections: {},
    }

    const html = renderToStaticMarkup(
      createElement(Sidebar, {
        arch,
        selection: { type: 'entity', id: 'api' },
        onNavigate: () => {},
        canBack: false,
        canForward: false,
        onBack: () => {},
        onForward: () => {},
      }),
    )

    expect(html).toContain('<div class="ref-title">Repo <span class="chip">git</span></div>')
    expect(html).toMatch(
      /<summary class="disclosure-summary"><svg[^>]*>.*?<\/svg><span>Spec <span class="chip">markdown<\/span><\/span><\/summary>/,
    )
  })

  it('persists collapsible sources, groups, artifacts, and connections section states in localStorage', () => {
    const origStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
    const store = new Map<string, string>()
    const fakeStorage = {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => {
        store.set(key, value)
      },
    }

    const arch: Architecture = {
      sources: {
        s1: { id: 's1', title: 'Repo', type: 'git', uri: 'https://example.com' },
      },
      artifacts: {
        a1: { id: 'a1', title: 'Spec', type: 'markdown', content: '# Spec' },
      },
      flows: {},
      perspectives: {
        logical: { id: 'logical', name: 'Logical', default: true, includeUngrouped: true, sources: [], artifacts: [], rootGroupIds: ['core'] },
      },
      groups: {
        core: { id: 'core', name: 'Core', perspectiveId: 'logical', technology: [], members: ['api'], children: [], sources: [], artifacts: [] },
      },
      components: {
        api: {
          id: 'api',
          name: 'API Service',
          type: 'service',
          technology: [],
          aliases: [],
          sources: ['s1'],
          artifacts: ['a1'],
          repoUrl: [],
        },
        db: { id: 'db', name: 'Orders DB', type: 'database', technology: [], aliases: [], sources: [], artifacts: [], repoUrl: [] },
      },
      connections: {
        'api-db': { id: 'api-db', from: 'api', to: 'db', sources: [], artifacts: [] },
      },
    }

    const renderSidebar = () =>
      renderToStaticMarkup(
        createElement(Sidebar, {
          arch,
          selection: { type: 'entity', id: 'api' },
          onNavigate: () => {},
          canBack: false,
          canForward: false,
          onBack: () => {},
          onForward: () => {},
        }),
      )

    try {
      Object.defineProperty(globalThis, 'localStorage', { value: fakeStorage, configurable: true })

      expect(loadOpen(SOURCES_OPEN_KEY)).toBe(false)
      expect(loadOpen(GROUPS_OPEN_KEY)).toBe(false)
      expect(loadOpen(ARTIFACTS_OPEN_KEY)).toBe(false)
      expect(loadOpen(CONNECTIONS_OPEN_KEY)).toBe(false)
      const initial = renderSidebar()
      expect(initial).toContain('<details class="section-disclosure sources-disclosure">')
      expect(initial).toContain('<details class="section-disclosure groups-disclosure">')
      expect(initial).toContain('<details class="section-disclosure artifacts-disclosure">')
      expect(initial).toContain('<details class="section-disclosure connections-disclosure">')

      saveOpen(SOURCES_OPEN_KEY, true)
      saveOpen(GROUPS_OPEN_KEY, true)
      saveOpen(ARTIFACTS_OPEN_KEY, true)
      saveOpen(CONNECTIONS_OPEN_KEY, true)
      expect(store.get(SOURCES_OPEN_KEY)).toBe('1')
      expect(store.get(GROUPS_OPEN_KEY)).toBe('1')
      expect(store.get(ARTIFACTS_OPEN_KEY)).toBe('1')
      expect(store.get(CONNECTIONS_OPEN_KEY)).toBe('1')
      expect(loadOpen(SOURCES_OPEN_KEY)).toBe(true)
      expect(loadOpen(GROUPS_OPEN_KEY)).toBe(true)
      expect(loadOpen(ARTIFACTS_OPEN_KEY)).toBe(true)
      expect(loadOpen(CONNECTIONS_OPEN_KEY)).toBe(true)
      const expanded = renderSidebar()
      expect(expanded).toContain('<details class="section-disclosure sources-disclosure" open="">')
      expect(expanded).toContain('<details class="section-disclosure groups-disclosure" open="">')
      expect(expanded).toContain('<details class="section-disclosure artifacts-disclosure" open="">')
      expect(expanded).toContain('<details class="section-disclosure connections-disclosure" open="">')

      saveOpen(SOURCES_OPEN_KEY, false)
      saveOpen(GROUPS_OPEN_KEY, false)
      saveOpen(ARTIFACTS_OPEN_KEY, false)
      saveOpen(CONNECTIONS_OPEN_KEY, false)
      expect(store.get(SOURCES_OPEN_KEY)).toBe('0')
      expect(store.get(GROUPS_OPEN_KEY)).toBe('0')
      expect(store.get(ARTIFACTS_OPEN_KEY)).toBe('0')
      expect(store.get(CONNECTIONS_OPEN_KEY)).toBe('0')
      expect(loadOpen(SOURCES_OPEN_KEY)).toBe(false)
      expect(loadOpen(GROUPS_OPEN_KEY)).toBe(false)
      expect(loadOpen(ARTIFACTS_OPEN_KEY)).toBe(false)
      expect(loadOpen(CONNECTIONS_OPEN_KEY)).toBe(false)
      const collapsed = renderSidebar()
      expect(collapsed).toContain('<details class="section-disclosure sources-disclosure">')
      expect(collapsed).toContain('<details class="section-disclosure groups-disclosure">')
      expect(collapsed).toContain('<details class="section-disclosure artifacts-disclosure">')
      expect(collapsed).toContain('<details class="section-disclosure connections-disclosure">')
    } finally {
      if (origStorage) Object.defineProperty(globalThis, 'localStorage', origStorage)
      else delete (globalThis as Record<string, unknown>).localStorage
    }
  })
})

describe('Sidebar flow resizer', () => {
  it('renders a horizontal separator between the flow panel and details only when a flow is active', () => {
    const arch = makeArch()
    const baseProps = {
      arch,
      selection: { type: 'entity' as const, id: 'api' },
      onNavigate: () => {},
      canBack: false,
      canForward: false,
      onBack: () => {},
      onForward: () => {},
    }

    const withoutFlow = renderToStaticMarkup(createElement(Sidebar, baseProps))
    expect(withoutFlow).not.toContain('flow-resizer')

    const withFlow = renderToStaticMarkup(
      createElement(Sidebar, {
        ...baseProps,
        flow: {
          id: 'checkout',
          name: 'Checkout',
          steps: [{ connection: 'api-db' }],
          sources: [],
          artifacts: [],
        },
      }),
    )
    expect(withFlow).toContain('class="flow-resizer" role="separator" aria-orientation="horizontal"')
  })

  it('shows only the flow panel when a flow is active and nothing is selected', () => {
    const arch = makeArch()
    const html = renderToStaticMarkup(
      createElement(Sidebar, {
        arch,
        selection: null,
        onNavigate: () => {},
        canBack: false,
        canForward: false,
        onBack: () => {},
        onForward: () => {},
        flow: {
          id: 'checkout',
          name: 'Checkout',
          steps: [{ connection: 'api-db' }],
          sources: [],
          artifacts: [],
        },
      }),
    )

    expect(html).toContain('class="flow-panel flow-panel--solo"')
    expect(html).toContain('Checkout')
    expect(html).not.toContain('flow-resizer')
    expect(html).not.toContain('sidebar-body')
    expect(html).not.toContain('aria-label="Back"')
  })

  it('clamps flow panel height within minimum and details-preserving bounds', () => {
    expect(clampFlowHeight(20, 600)).toBe(80)
    expect(clampFlowHeight(250, 600)).toBe(250)
    expect(clampFlowHeight(550, 600)).toBe(480)
    expect(clampFlowHeight(20, 600, 110)).toBe(110)
    expect(clampFlowHeight(20, 180, 110)).toBe(110)
  })
})

describe('Sidebar drag-to-hide resize', () => {
  it('enters preview-hide below 180px and resumes clamped resizing at or above 180px', () => {
    expect(SIDEBAR_HIDE_THRESHOLD).toBe(180)
    expect(MIN_SIDEBAR_WIDTH).toBe(260)

    expect(resolveSidebarResize(179, 1200)).toEqual({ previewHidden: true, width: 260 })
    expect(resolveSidebarResize(40, 1200)).toEqual({ previewHidden: true, width: 260 })
    expect(resolveSidebarResize(-20, 1200)).toEqual({ previewHidden: true, width: 260 })

    expect(resolveSidebarResize(180, 1200)).toEqual({ previewHidden: false, width: 260 })
    expect(resolveSidebarResize(259, 1200)).toEqual({ previewHidden: false, width: 260 })
    expect(resolveSidebarResize(420, 1200)).toEqual({ previewHidden: false, width: 420 })
    expect(resolveSidebarResize(1100, 1200)).toEqual({ previewHidden: false, width: 960 })
    expect(clampSidebarWidth(100, 1200)).toBe(260)
  })

  it('applies hidden and preview-hidden classes while keeping the resizer rendered', () => {
    const arch = makeArch()
    const baseProps = {
      arch,
      selection: { type: 'entity' as const, id: 'api' },
      onNavigate: () => {},
      canBack: false,
      canForward: false,
      onBack: () => {},
      onForward: () => {},
    }

    const visible = renderToStaticMarkup(createElement(Sidebar, baseProps))
    expect(visible).toContain('class="sidebar"')
    expect(visible).not.toMatch(/<aside[^>]*aria-hidden="true"/)
    expect(visible).toContain('title="Drag to resize or double-click to hide (S)"')

    const hidden = renderToStaticMarkup(createElement(Sidebar, { ...baseProps, hidden: true }))
    expect(hidden).toContain('class="sidebar sidebar--hidden"')
    expect(hidden).toMatch(/<aside[^>]*aria-hidden="true"/)

    const preview = renderToStaticMarkup(createElement(Sidebar, { ...baseProps, previewHidden: true }))
    expect(preview).toContain('class="sidebar sidebar--preview-hidden"')
    expect(preview).toMatch(/<aside[^>]*aria-hidden="true"/)
    expect(preview).toContain('class="sidebar-resizer"')
  })
})

describe('isSidebarToggleShortcut', () => {
  it('matches unmodified s and S', () => {
    expect(
      isSidebarToggleShortcut({ key: 's', metaKey: false, ctrlKey: false, shiftKey: false, altKey: false }),
    ).toBe(true)
    expect(
      isSidebarToggleShortcut({ key: 'S', metaKey: false, ctrlKey: false, shiftKey: false, altKey: false }),
    ).toBe(true)
  })

  it('ignores modified shortcuts, repeated keydowns, and unrelated keys', () => {
    expect(
      isSidebarToggleShortcut({ key: 's', metaKey: true, ctrlKey: false, shiftKey: false, altKey: false }),
    ).toBe(false)
    expect(
      isSidebarToggleShortcut({ key: 's', metaKey: false, ctrlKey: true, shiftKey: false, altKey: false }),
    ).toBe(false)
    expect(
      isSidebarToggleShortcut({ key: 's', metaKey: false, ctrlKey: false, shiftKey: true, altKey: false }),
    ).toBe(false)
    expect(
      isSidebarToggleShortcut({ key: 's', metaKey: false, ctrlKey: false, shiftKey: false, altKey: true }),
    ).toBe(false)
    expect(
      isSidebarToggleShortcut({ key: 's', metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, repeat: true }),
    ).toBe(false)
    expect(
      isSidebarToggleShortcut({ key: 't', metaKey: false, ctrlKey: false, shiftKey: false, altKey: false }),
    ).toBe(false)
  })
})

describe('UriLine 2-line clamping and overflow detection', () => {
  it('renders HTTP links with the 2-line clamp class and full href', () => {
    const uri = 'https://example.com/some/path'
    const html = renderToStaticMarkup(createElement(UriLine, { uri }))
    expect(html).toBe(
      `<span class="uri-wrap"><a href="${uri}" target="_blank" rel="noopener noreferrer" class="uri is-clamped">${uri}</a></span>`,
    )
  })

  it('detects when a clamped link overflows 2 lines', () => {
    expect(isElementOverflowing({ scrollHeight: 40, clientHeight: 40 })).toBe(false)
    expect(isElementOverflowing({ scrollHeight: 41, clientHeight: 40 })).toBe(false)
    expect(isElementOverflowing({ scrollHeight: 60, clientHeight: 40 })).toBe(true)
  })

  it('renders clamped links in both sidebar sources and artifacts', () => {
    const sourceUri = `https://example.com/source/${'s'.repeat(130)}`
    const artifactUri = `https://example.com/artifact/${'a'.repeat(130)}`
    const arch: Architecture = {
      sources: {
        s1: { id: 's1', title: 'Long Source', uri: sourceUri },
      },
      artifacts: {
        a1: { id: 'a1', title: 'Long Artifact', uri: artifactUri },
      },
      flows: {},
      perspectives: {},
      groups: {},
      components: {
        api: {
          id: 'api',
          name: 'API Service',
          type: 'service',
          technology: [],
          aliases: [],
          sources: ['s1'],
          artifacts: ['a1'],
          repoUrl: [],
        },
      },
      connections: {},
    }

    const html = renderToStaticMarkup(
      createElement(Sidebar, {
        arch,
        selection: { type: 'entity', id: 'api' },
        onNavigate: () => {},
        canBack: false,
        canForward: false,
        onBack: () => {},
        onForward: () => {},
      }),
    )

    expect(html).toContain(`<a href="${sourceUri}" target="_blank" rel="noopener noreferrer" class="uri is-clamped">${sourceUri}</a>`)
    expect(html).toContain(`<a href="${artifactUri}" target="_blank" rel="noopener noreferrer" class="uri is-clamped">${artifactUri}</a>`)
  })
})

describe('ArtifactViewer markdown rendering', () => {
  it('detects markdown artifacts by type or format', () => {
    expect(isMarkdownArtifact({ type: 'markdown' })).toBe(true)
    expect(isMarkdownArtifact({ format: 'markdown' })).toBe(true)
    expect(isMarkdownArtifact({ format: 'MD' })).toBe(true)
    expect(isMarkdownArtifact({ type: 'text/markdown' })).toBe(true)
    expect(isMarkdownArtifact({ type: 'openapi', format: 'yaml' })).toBe(false)
    expect(isMarkdownArtifact({ type: 'mermaid', format: 'mermaid' })).toBe(false)
  })

  it('renders markdown artifacts with marked inside .markdown-view instead of <pre class="code">', () => {
    const html = renderToStaticMarkup(
      createElement(ArtifactViewer, {
        artifact: {
          id: 'doc-1',
          title: 'Overview',
          type: 'markdown',
          content: '# Platform\n\n- **Control plane** with `edge`\n- [Docs](https://example.com/docs)',
        },
      }),
    )

    expect(html).toContain('<div class="markdown-view">')
    expect(html).not.toContain('<pre class="code">')
    expect(html).toContain('<h1>Platform</h1>')
    expect(html).toContain('<li><strong>Control plane</strong> with <code>edge</code></li>')
    expect(html).toContain('<a href="https://example.com/docs" target="_blank" rel="noopener noreferrer">Docs</a>')
  })

  it('keeps non-markdown artifacts in <pre class="code">', () => {
    const html = renderToStaticMarkup(
      createElement(ArtifactViewer, {
        artifact: {
          id: 'spec-1',
          type: 'openapi',
          format: 'yaml',
          content: 'openapi: 3.1.0',
        },
      }),
    )

    expect(html).toContain('<pre class="code">openapi: 3.1.0</pre>')
    expect(html).not.toContain('markdown-view')
  })

  it('escapes raw HTML and strips unsafe link/image protocols', () => {
    const html = renderMarkdown(
      '<script>alert(1)</script>\n\n[Click](javascript:alert(1)) and ![pic](javascript:alert(2))',
    )

    expect(html).not.toContain('<script>')
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;')
    expect(html).not.toContain('javascript:')
    expect(html).toContain('Click')
  })
})

describe('ArtifactViewer actions and fullscreen helpers', () => {
  it('detects mermaid artifacts by type or format', () => {
    expect(isMermaidArtifact({ type: 'mermaid' })).toBe(true)
    expect(isMermaidArtifact({ format: ' Mermaid ' })).toBe(true)
    expect(isMermaidArtifact({ type: 'markdown' })).toBe(false)
    expect(isMermaidArtifact({ type: 'openapi', format: 'yaml' })).toBe(false)
  })

  it('collects and deduplicates artifact type and format chips', () => {
    expect(getArtifactChips({ type: 'openapi', format: 'yaml' })).toEqual(['openapi', 'yaml'])
    expect(getArtifactChips({ type: 'mermaid', format: 'Mermaid' })).toEqual(['mermaid'])
    expect(getArtifactChips({ format: 'markdown' })).toEqual(['markdown'])
    expect(getArtifactChips({})).toEqual([])
  })

  it('renders Full screen and Copy content action buttons for all artifact types with content', () => {
    for (const artifact of [
      { id: 'm1', type: 'mermaid', format: 'mermaid', content: 'flowchart TD\n  A-->B' },
      { id: 'md1', type: 'markdown', content: '# Heading' },
      { id: 'c1', type: 'openapi', format: 'yaml', content: 'openapi: 3.1.0' },
    ]) {
      const html = renderToStaticMarkup(createElement(ArtifactViewer, { artifact }))
      expect(html).toContain('class="artifact-actions"')
      expect(html).toContain('class="fullscreen-btn"')
      expect(html).toContain('aria-label="Full screen"')
      expect(html).toContain('class="copy-btn"')
      expect(html).toContain('aria-label="Copy content"')
      expect(html.indexOf('class="copy-btn"')).toBeLessThan(html.indexOf('class="fullscreen-btn"'))
    }
  })

  it('omits action buttons when artifact content is not loaded', () => {
    const html = renderToStaticMarkup(
      createElement(ArtifactViewer, {
        artifact: { id: 'ext-1', type: 'openapi', uri: 'https://example.com/spec.yaml' },
      }),
    )
    expect(html).not.toContain('artifact-actions')
    expect(html).not.toContain('fullscreen-btn')
    expect(html).not.toContain('copy-btn')
  })

  it('parses SVG intrinsic dimensions from viewBox or attributes', () => {
    expect(parseSvgDimensions('<svg viewBox="0 0 640 480"></svg>')).toEqual({ width: 640, height: 480 })
    expect(parseSvgDimensions('<svg viewBox="-10 -5 320.5 180.5"></svg>')).toEqual({ width: 320.5, height: 180.5 })
    expect(parseSvgDimensions('<svg width="400px" height="250px"></svg>')).toEqual({ width: 400, height: 250 })
    expect(parseSvgDimensions('<svg></svg>')).toBeNull()
  })

  it('steps zoom cleanly from fit and numeric levels within bounds', () => {
    expect(nextMermaidZoom('fit', 1, 0.8)).toBe(1)
    expect(nextMermaidZoom('fit', -1, 0.8)).toBe(0.75)
    expect(nextMermaidZoom(1, 1)).toBe(1.25)
    expect(nextMermaidZoom(1, -1)).toBe(0.75)
    expect(nextMermaidZoom(4, 1)).toBe(4)
    expect(nextMermaidZoom(0.25, -1)).toBe(0.25)
  })
})

describe('loadMermaid lazy loader', () => {
  it('fast-fails with MermaidLoadError when offline and allows retry once back online', async () => {
    const origNav = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
    const origWin = Object.getOwnPropertyDescriptor(globalThis, 'window')
    resetMermaidLoaderForTest()

    try {
      Object.defineProperty(globalThis, 'navigator', { value: { onLine: false }, configurable: true })
      Object.defineProperty(globalThis, 'window', { value: {}, configurable: true })

      await expect(loadMermaid('light')).rejects.toThrow(MermaidLoadError)

      const calls: Array<{ theme: string }> = []
      const fakeApi: MermaidApi = {
        initialize(cfg) {
          calls.push({ theme: cfg.theme })
        },
        async render() {
          return { svg: '<svg></svg>' }
        },
      }
      Object.defineProperty(globalThis, 'navigator', { value: { onLine: true }, configurable: true })
      Object.defineProperty(globalThis, 'window', { value: { mermaid: fakeApi }, configurable: true })

      const api = await loadMermaid('light')
      expect(api).toBe(fakeApi)
      expect(calls).toEqual([{ theme: 'default' }])

      await loadMermaid('light')
      expect(calls).toHaveLength(1)

      await loadMermaid('dark')
      expect(calls).toEqual([{ theme: 'default' }, { theme: 'dark' }])
    } finally {
      resetMermaidLoaderForTest()
      if (origNav) Object.defineProperty(globalThis, 'navigator', origNav)
      else delete (globalThis as Record<string, unknown>).navigator
      if (origWin) Object.defineProperty(globalThis, 'window', origWin)
      else delete (globalThis as Record<string, unknown>).window
    }
  })

  it('injects a pinned SRI script tag and clears failed loads for retry', async () => {
    const origNav = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
    const origWin = Object.getOwnPropertyDescriptor(globalThis, 'window')
    const origDoc = Object.getOwnPropertyDescriptor(globalThis, 'document')
    resetMermaidLoaderForTest()

    try {
      const fakeWin: { mermaid?: MermaidApi } = {}
      const appended: Array<Record<string, unknown>> = []
      const fakeDoc = {
        createElement() {
          const el: Record<string, unknown> = {
            removed: false,
            remove() {
              el.removed = true
            },
          }
          return el
        },
        head: {
          appendChild(el: Record<string, unknown>) {
            appended.push(el)
            return el
          },
        },
      }
      Object.defineProperty(globalThis, 'navigator', { value: { onLine: true }, configurable: true })
      Object.defineProperty(globalThis, 'window', { value: fakeWin, configurable: true })
      Object.defineProperty(globalThis, 'document', { value: fakeDoc, configurable: true })

      const first = loadMermaid('light')
      expect(appended).toHaveLength(1)
      expect(appended[0].src).toBe(MERMAID_CDN_URL)
      expect(appended[0].integrity).toBe(MERMAID_CDN_INTEGRITY)
      expect(appended[0].crossOrigin).toBe('anonymous')
      ;(appended[0].onerror as () => void)()
      await expect(first).rejects.toThrow(MermaidLoadError)
      expect(appended[0].removed).toBe(true)

      const fakeApi: MermaidApi = {
        initialize() {},
        async render() {
          return { svg: '<svg></svg>' }
        },
      }
      const second = loadMermaid('dark')
      expect(appended).toHaveLength(2)
      fakeWin.mermaid = fakeApi
      ;(appended[1].onload as () => void)()
      await expect(second).resolves.toBe(fakeApi)
    } finally {
      resetMermaidLoaderForTest()
      if (origNav) Object.defineProperty(globalThis, 'navigator', origNav)
      else delete (globalThis as Record<string, unknown>).navigator
      if (origWin) Object.defineProperty(globalThis, 'window', origWin)
      else delete (globalThis as Record<string, unknown>).window
      if (origDoc) Object.defineProperty(globalThis, 'document', origDoc)
      else delete (globalThis as Record<string, unknown>).document
    }
  })
})

describe('Sidebar artifact and source views', () => {
  it('renders a selected artifact with chips, description, content, attached-to links, and metadata', () => {
    const arch = makeArch()
    arch.artifacts['art-openapi'] = {
      id: 'art-openapi',
      title: 'Orders OpenAPI',
      type: 'openapi',
      format: 'yaml',
      description: 'Public REST contract for orders.',
      content: 'openapi: 3.1.0\ninfo:\n  title: Orders',
      metadata: { owner: 'orders-team' },
    }
    arch.components.api.artifacts = ['art-openapi']
    arch.flows['checkout-flow'] = {
      id: 'checkout-flow',
      name: 'Checkout Flow',
      steps: [],
      sources: [],
      artifacts: ['art-openapi'],
    }
    const html = renderToStaticMarkup(
      createElement(Sidebar, {
        arch,
        selection: { type: 'entity', id: 'art-openapi' },
        onNavigate: () => {},
        onPickFlow: () => {},
        canBack: false,
        canForward: false,
        onBack: () => {},
        onForward: () => {},
      }),
    )

    expect(html).toContain('Orders OpenAPI')
    expect(html).toContain('<span class="kind kind-artifact">art</span>')
    expect(html).toContain('openapi')
    expect(html).toContain('yaml')
    expect(html).toContain('Public REST contract for orders.')
    expect(html).toContain('openapi: 3.1.0')
    expect(html).toContain('Attached to (2)')
    expect(html).toContain('API Service')
    expect(html).toContain('Checkout Flow')
    expect(html).toContain('orders-team')
  })

  it('renders a selected source with type chip, uri, description, attached-to links, and metadata', () => {
    const arch = makeArch()
    arch.sources['src-rfc'] = {
      id: 'src-rfc',
      title: 'Orders RFC',
      type: 'confluence',
      uri: 'https://example.com/rfc',
      description: 'Architecture decision record for orders.',
      metadata: { reviewed: true },
    }
    arch.groups.core.sources = ['src-rfc']
    const html = renderToStaticMarkup(
      createElement(Sidebar, {
        arch,
        selection: { type: 'entity', id: 'src-rfc' },
        onNavigate: () => {},
        canBack: false,
        canForward: false,
        onBack: () => {},
        onForward: () => {},
      }),
    )

    expect(html).toContain('Orders RFC')
    expect(html).toContain('<span class="kind kind-source">src</span>')
    expect(html).toContain('confluence')
    expect(html).toContain('https://example.com/rfc')
    expect(html).toContain('Architecture decision record for orders.')
    expect(html).toContain('Attached to (1)')
    expect(html).toContain('Core')
    expect(html).toContain('reviewed')
  })
})
