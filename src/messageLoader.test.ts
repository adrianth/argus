import { describe, expect, it } from 'vitest'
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
