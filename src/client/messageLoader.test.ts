import { describe, expect, it, vi } from 'vitest'
import { parseArchitecture } from './parse'
import {
  CONFIGURE_MESSAGE_TYPE,
  DEFAULT_UI_CONFIG,
  TOOLBAR_ITEM_KEYS,
  YAML_MESSAGE_TYPE,
  mergeUiConfig,
  parseConfigureMessage,
  parseYamlMessage,
  resolveBorder,
  resolveEffectiveUiConfig,
  resolveLoadDefaults,
  resolveToolbarAutoHide,
  resolveToolbarVisibility,
} from './messageLoader'

describe('parseYamlMessage', () => {
  it('extracts yaml and file name from a matching message', () => {
    expect(parseYamlMessage({ type: YAML_MESSAGE_TYPE, yaml: 'name: x', fileName: 'arch.yaml' })).toEqual({
      fileName: 'arch.yaml',
      yaml: 'name: x',
    })
  })

  it('falls back to a default file name when none is given', () => {
    expect(parseYamlMessage({ type: YAML_MESSAGE_TYPE, yaml: 'name: x' })?.fileName).toBe('message.yaml')
    expect(parseYamlMessage({ type: YAML_MESSAGE_TYPE, yaml: 'name: x', fileName: '  ' })?.fileName).toBe('message.yaml')
  })

  it('ignores messages with other types, non-objects, or missing/blank yaml', () => {
    expect(parseYamlMessage({ type: 'other', yaml: 'name: x' })).toBeNull()
    expect(parseYamlMessage('name: x')).toBeNull()
    expect(parseYamlMessage(null)).toBeNull()
    expect(parseYamlMessage({ type: YAML_MESSAGE_TYPE })).toBeNull()
    expect(parseYamlMessage({ type: YAML_MESSAGE_TYPE, yaml: '   ' })).toBeNull()
  })

  it('parses valid full and partial defaults and trims whitespace', () => {
    expect(
      parseYamlMessage({
        type: YAML_MESSAGE_TYPE,
        yaml: 'name: x',
        defaults: {
          layout: 'layered-down',
          perspective: ' runtime ',
          flow: 'checkout',
        },
      }),
    ).toEqual({
      fileName: 'message.yaml',
      yaml: 'name: x',
      defaults: {
        layout: 'layered-down',
        perspective: 'runtime',
        flow: 'checkout',
      },
    })

    expect(
      parseYamlMessage({
        type: YAML_MESSAGE_TYPE,
        yaml: 'name: x',
        defaults: { layout: 'force' },
      }),
    ).toEqual({
      fileName: 'message.yaml',
      yaml: 'name: x',
      defaults: { layout: 'stress+layered-down' },
    })
  })

  it('omits defaults when missing, empty, non-object, or containing only invalid entries', () => {
    expect(parseYamlMessage({ type: YAML_MESSAGE_TYPE, yaml: 'name: x', defaults: undefined })).toEqual({
      fileName: 'message.yaml',
      yaml: 'name: x',
    })
    expect(parseYamlMessage({ type: YAML_MESSAGE_TYPE, yaml: 'name: x', defaults: {} })).toEqual({
      fileName: 'message.yaml',
      yaml: 'name: x',
    })
    expect(parseYamlMessage({ type: YAML_MESSAGE_TYPE, yaml: 'name: x', defaults: ['force'] })).toEqual({
      fileName: 'message.yaml',
      yaml: 'name: x',
    })
    expect(parseYamlMessage({ type: YAML_MESSAGE_TYPE, yaml: 'name: x', defaults: 'force' })).toEqual({
      fileName: 'message.yaml',
      yaml: 'name: x',
    })
    expect(
      parseYamlMessage({
        type: YAML_MESSAGE_TYPE,
        yaml: 'name: x',
        defaults: { layout: '  ', perspective: 123, flow: null },
      }),
    ).toEqual({
      fileName: 'message.yaml',
      yaml: 'name: x',
    })
  })

  it('warns and ignores unknown layout values while keeping valid sibling fields', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      expect(
        parseYamlMessage({
          type: YAML_MESSAGE_TYPE,
          yaml: 'name: x',
          defaults: { layout: 'spiral', perspective: 'runtime' },
        }),
      ).toEqual({
        fileName: 'message.yaml',
        yaml: 'name: x',
        defaults: { perspective: 'runtime' },
      })
      expect(warn).toHaveBeenCalledTimes(1)
      expect(warn.mock.calls[0][0]).toContain('unknown defaults.layout "spiral"')
    } finally {
      warn.mockRestore()
    }
  })
})

describe('resolveLoadDefaults', () => {
  const sampleArchYaml = `
schemaVersion: "2.0"
document:
  id: demo
  name: Demo
  defaults:
    layout: stress
    perspective: logical
    flow: signup
perspectives:
  - id: logical
    name: Logical
    default: true
  - id: runtime
    name: Runtime
components:
  - id: a
    name: A
  - id: b
    name: B
connections:
  - id: c1
    from: a
    to: b
flows:
  - id: signup
    name: Signup
    steps:
      - connection: c1
  - id: checkout
    name: Checkout
    steps:
      - connection: c1
`
  const sampleArch = parseArchitecture(sampleArchYaml).architecture!

  it('uses document.defaults when no overrides are given', () => {
    expect(resolveLoadDefaults(sampleArch)).toEqual({
      layout: 'stress+layered-down',
      perspectiveId: 'logical',
      flowId: 'signup',
      diagnostics: [],
    })
  })

  it('overrides layout, perspective, and flow independently', () => {
    expect(resolveLoadDefaults(sampleArch, { layout: 'layered-down' })).toEqual({
      layout: 'layered-down',
      perspectiveId: 'logical',
      flowId: 'signup',
      diagnostics: [],
    })

    expect(resolveLoadDefaults(sampleArch, { perspective: 'runtime' })).toEqual({
      layout: 'stress+layered-down',
      perspectiveId: 'runtime',
      flowId: 'signup',
      diagnostics: [],
    })

    expect(resolveLoadDefaults(sampleArch, { flow: 'checkout' })).toEqual({
      layout: 'stress+layered-down',
      perspectiveId: 'logical',
      flowId: 'checkout',
      diagnostics: [],
    })

    expect(
      resolveLoadDefaults(sampleArch, {
        layout: 'radial+grid',
        perspective: 'runtime',
        flow: 'checkout',
      }),
    ).toEqual({
      layout: 'radial+grid',
      perspectiveId: 'runtime',
      flowId: 'checkout',
      diagnostics: [],
    })
  })

  it('overrides perspectives[].default when document.defaults.perspective is unset', () => {
    const noDocDefaults = parseArchitecture(`
schemaVersion: "2.0"
perspectives:
  - id: logical
    name: Logical
    default: true
  - id: runtime
    name: Runtime
components:
  - id: a
    name: A
`).architecture!

    expect(resolveLoadDefaults(noDocDefaults, { perspective: 'runtime' })).toEqual({
      layout: undefined,
      perspectiveId: 'runtime',
      flowId: '',
      diagnostics: [],
    })
  })

  it('falls back to YAML defaults and records warning diagnostics for unknown IDs', () => {
    const resolved = resolveLoadDefaults(sampleArch, {
      perspective: 'missing-perspective',
      flow: 'missing-flow',
    })
    expect(resolved.layout).toBe('stress+layered-down')
    expect(resolved.perspectiveId).toBe('logical')
    expect(resolved.flowId).toBe('signup')
    expect(resolved.diagnostics).toHaveLength(2)
    expect(resolved.diagnostics[0].severity).toBe('warning')
    expect(resolved.diagnostics[0].message).toContain('missing-flow')
    expect(resolved.diagnostics[1].severity).toBe('warning')
    expect(resolved.diagnostics[1].message).toContain('missing-perspective')
  })

  it('applies urlFlow with precedence overrides.flow > urlFlow > document.defaults.flow', () => {
    expect(resolveLoadDefaults(sampleArch, undefined, 'checkout')).toEqual({
      layout: 'stress+layered-down',
      perspectiveId: 'logical',
      flowId: 'checkout',
      diagnostics: [],
    })

    expect(resolveLoadDefaults(sampleArch, { flow: 'signup' }, 'checkout')).toEqual({
      layout: 'stress+layered-down',
      perspectiveId: 'logical',
      flowId: 'signup',
      diagnostics: [],
    })

    const unknownUrlFlow = resolveLoadDefaults(sampleArch, undefined, 'missing-url-flow')
    expect(unknownUrlFlow.flowId).toBe('signup')
    expect(unknownUrlFlow.diagnostics).toHaveLength(1)
    expect(unknownUrlFlow.diagnostics[0].severity).toBe('warning')
    expect(unknownUrlFlow.diagnostics[0].message).toContain('missing-url-flow')
  })

  it('clamps document.defaults.perspective and overrides to flow.perspectives[0]', () => {
    const restricted = parseArchitecture(`
schemaVersion: "2.0"
document:
  id: d
  name: D
  defaults:
    perspective: runtime
    flow: checkout
perspectives:
  - id: logical
    name: Logical
    default: true
  - id: runtime
    name: Runtime
components:
  - id: a
    name: A
  - id: b
    name: B
connections:
  - id: ab
    from: a
    to: b
flows:
  - id: checkout
    name: Checkout
    perspectives: [logical]
    steps:
      - connection: ab
  - id: empty-restricted
    name: Empty
    perspectives: []
    steps:
      - connection: ab
`).architecture!

    expect(resolveLoadDefaults(restricted)).toEqual({
      layout: undefined,
      perspectiveId: 'logical',
      flowId: 'checkout',
      diagnostics: [],
    })

    const overridden = resolveLoadDefaults(restricted, { perspective: 'runtime', flow: 'checkout' })
    expect(overridden.perspectiveId).toBe('logical')
    expect(overridden.diagnostics).toHaveLength(1)
    expect(overridden.diagnostics[0].severity).toBe('warning')
    expect(overridden.diagnostics[0].message).toContain('is not allowed by flow "checkout"')

    expect(resolveLoadDefaults(restricted, { perspective: 'runtime', flow: 'empty-restricted' })).toEqual({
      layout: undefined,
      perspectiveId: 'runtime',
      flowId: 'empty-restricted',
      diagnostics: [],
    })
  })

  it('handles null architecture without crashing or emitting unknown-ID warnings', () => {
    expect(resolveLoadDefaults(null, { layout: 'grid+grid', perspective: 'runtime', flow: 'checkout' })).toEqual({
      layout: 'grid+grid',
      perspectiveId: undefined,
      flowId: '',
      diagnostics: [],
    })
  })
})

describe('parseConfigureMessage', () => {
  it('ignores non-matching messages', () => {
    expect(parseConfigureMessage(null)).toBeNull()
    expect(parseConfigureMessage('argus:configure')).toBeNull()
    expect(parseConfigureMessage({ type: YAML_MESSAGE_TYPE, yaml: 'x' })).toBeNull()
    expect(parseConfigureMessage({ type: 'other' })).toBeNull()
  })

  it('parses embed, border, controls, theme, and toolbar object options', () => {
    expect(
      parseConfigureMessage({
        type: CONFIGURE_MESSAGE_TYPE,
        embed: true,
        border: true,
        controls: false,
        theme: 'dark',
        toolbar: { visible: false, autoHide: true },
      }),
    ).toEqual({
      embed: true,
      border: true,
      controls: false,
      theme: 'dark',
      toolbarVisible: false,
      toolbarAutoHide: true,
    })

    expect(parseConfigureMessage({ type: CONFIGURE_MESSAGE_TYPE, theme: 'light' })).toEqual({ theme: 'light' })
    expect(parseConfigureMessage({ type: CONFIGURE_MESSAGE_TYPE, theme: 'auto' })).toEqual({ theme: 'auto' })
    expect(parseConfigureMessage({ type: CONFIGURE_MESSAGE_TYPE, theme: 'sepia' })).toEqual({})
  })

  it('parses per-item toolbar flags and ignores non-boolean or unknown fields', () => {
    expect(
      parseConfigureMessage({
        type: CONFIGURE_MESSAGE_TYPE,
        embed: 'yes',
        border: 1,
        toolbar: {
          visible: false,
          brand: false,
          download: true,
          theme: 'dark',
          unknownItem: false,
        },
      }),
    ).toEqual({
      toolbarVisible: false,
      toolbarItems: {
        brand: false,
        download: true,
      },
    })
  })

  it('ignores non-object values passed as toolbar (booleans or arrays)', () => {
    expect(parseConfigureMessage({ type: CONFIGURE_MESSAGE_TYPE, toolbar: false })).toEqual({})
    expect(parseConfigureMessage({ type: CONFIGURE_MESSAGE_TYPE, toolbar: true })).toEqual({})
    expect(parseConfigureMessage({ type: CONFIGURE_MESSAGE_TYPE, toolbar: ['brand'] })).toEqual({})
  })
})

describe('mergeUiConfig, resolveToolbarVisibility, and resolveBorder', () => {
  it('shows all toolbar items by default', () => {
    const vis = resolveToolbarVisibility(DEFAULT_UI_CONFIG)
    for (const key of TOOLBAR_ITEM_KEYS) {
      expect(vis[key]).toBe(true)
    }
  })

  it('hides brand and right-side action buttons when embed is true while keeping navigation controls', () => {
    const cfg = mergeUiConfig(DEFAULT_UI_CONFIG, { embed: true })
    expect(resolveToolbarVisibility(cfg)).toEqual({
      brand: false,
      search: true,
      layout: true,
      perspective: true,
      flow: true,
      open: false,
      paste: false,
      download: false,
      theme: false,
      github: false,
    })
  })

  it('merges subsequent patches and lets explicit toolbar items override embed defaults', () => {
    const first = mergeUiConfig(DEFAULT_UI_CONFIG, {
      embed: true,
      border: true,
      controls: false,
      toolbarItems: { download: true, brand: true },
    })
    const second = mergeUiConfig(first, {
      toolbarVisible: false,
      toolbarItems: { theme: true },
    })

    expect(second.embed).toBe(true)
    expect(second.border).toBe(true)
    expect(second.controls).toBe(false)
    expect(second.toolbarVisible).toBe(false)
    expect(resolveToolbarVisibility(second)).toEqual({
      brand: true,
      search: true,
      layout: true,
      perspective: true,
      flow: true,
      open: false,
      paste: false,
      download: true,
      theme: true,
      github: false,
    })
  })

  it('enables the border automatically when embed is true unless explicitly overridden', () => {
    expect(resolveBorder(DEFAULT_UI_CONFIG)).toBe(false)

    const embedded = mergeUiConfig(DEFAULT_UI_CONFIG, { embed: true })
    expect(resolveBorder(embedded)).toBe(true)

    const embeddedNoBorder = mergeUiConfig(embedded, { border: false })
    expect(resolveBorder(embeddedNoBorder)).toBe(false)

    const unembedded = mergeUiConfig(embedded, { embed: false })
    expect(resolveBorder(unembedded)).toBe(false)

    const borderedOnly = mergeUiConfig(DEFAULT_UI_CONFIG, { border: true })
    expect(resolveBorder(borderedOnly)).toBe(true)
  })

  it('enables toolbar autoHide automatically when embed is true unless explicitly overridden', () => {
    expect(resolveToolbarAutoHide(DEFAULT_UI_CONFIG)).toBe(false)

    const embedded = mergeUiConfig(DEFAULT_UI_CONFIG, { embed: true })
    expect(resolveToolbarAutoHide(embedded)).toBe(true)

    const embeddedPinned = mergeUiConfig(embedded, { toolbarAutoHide: false })
    expect(resolveToolbarAutoHide(embeddedPinned)).toBe(false)

    const unembedded = mergeUiConfig(embedded, { embed: false })
    expect(resolveToolbarAutoHide(unembedded)).toBe(false)

    const autoHideOnly = mergeUiConfig(DEFAULT_UI_CONFIG, { toolbarAutoHide: true })
    expect(resolveToolbarAutoHide(autoHideOnly)).toBe(true)
  })

  it('lets document.defaults.toolbar override argus:configure settings', () => {
    const configured = mergeUiConfig(DEFAULT_UI_CONFIG, {
      embed: true,
      toolbarVisible: false,
      toolbarAutoHide: true,
      toolbarItems: { download: true, brand: true },
    })

    const effective = resolveEffectiveUiConfig(configured, {
      visible: true,
      autoHide: false,
      items: { brand: false, search: false },
    })

    expect(effective.toolbarVisible).toBe(true)
    expect(resolveToolbarAutoHide(effective)).toBe(false)
    expect(resolveToolbarVisibility(effective)).toMatchObject({
      brand: false,
      search: false,
      download: true,
      open: false,
    })

    expect(resolveEffectiveUiConfig(configured, undefined)).toBe(configured)
  })
})
