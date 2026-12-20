import {
  TOOLBAR_ITEM_KEYS,
  type ToolbarDefaults,
  type ToolbarItemKey,
} from './model'
import type { LoadedYaml } from './urlLoader'

/** `type` value a `window.postMessage()` payload must carry to load a diagram. */
export const YAML_MESSAGE_TYPE = 'argus:load-yaml'

/** `type` value a `window.postMessage()` payload must carry to configure the viewer UI. */
export const CONFIGURE_MESSAGE_TYPE = 'argus:configure'

/** `type` value Argus posts to `window.parent` once its `message` listener is attached. */
export const READY_MESSAGE_TYPE = 'argus:ready'

const DEFAULT_FILE_NAME = 'message.yaml'

export { TOOLBAR_ITEM_KEYS, type ToolbarItemKey }

/** Toolbar items hidden by default when `embed: true` is configured. */
export const EMBED_HIDDEN_TOOLBAR_ITEMS: readonly ToolbarItemKey[] = [
  'brand',
  'open',
  'paste',
  'download',
  'theme',
  'github',
]

const EMBED_HIDDEN_SET = new Set<ToolbarItemKey>(EMBED_HIDDEN_TOOLBAR_ITEMS)

export type EmbedThemeOption = 'light' | 'dark' | 'auto'

export interface UiConfig {
  embed: boolean
  border?: boolean
  controls: boolean
  theme?: EmbedThemeOption
  toolbarVisible: boolean
  toolbarAutoHide?: boolean
  toolbarItems: Partial<Record<ToolbarItemKey, boolean>>
}

export const DEFAULT_UI_CONFIG: UiConfig = {
  embed: false,
  controls: true,
  toolbarVisible: true,
  toolbarItems: {},
}

export interface ConfigureMessagePatch {
  embed?: boolean
  border?: boolean
  controls?: boolean
  theme?: EmbedThemeOption
  toolbarVisible?: boolean
  toolbarAutoHide?: boolean
  toolbarItems?: Partial<Record<ToolbarItemKey, boolean>>
}

/** Extracts YAML content from a `postMessage` payload shaped as `{ type, yaml, fileName? }`, or returns null if it does not match. */
export function parseYamlMessage(data: unknown): LoadedYaml | null {
  if (!data || typeof data !== 'object') return null
  const message = data as { type?: unknown; yaml?: unknown; fileName?: unknown }
  if (message.type !== YAML_MESSAGE_TYPE) return null
  if (typeof message.yaml !== 'string' || !message.yaml.trim()) return null
  const fileName = typeof message.fileName === 'string' && message.fileName.trim() ? message.fileName.trim() : DEFAULT_FILE_NAME
  return { fileName, yaml: message.yaml }
}

/**
 * Extracts UI configuration options from a `postMessage` payload shaped as
 * `{ type: 'argus:configure', embed?, border?, controls?, toolbar? }`, or returns null if it does not match.
 */
export function parseConfigureMessage(data: unknown): ConfigureMessagePatch | null {
  if (!data || typeof data !== 'object') return null
  const message = data as {
    type?: unknown
    embed?: unknown
    border?: unknown
    controls?: unknown
    theme?: unknown
    toolbar?: unknown
  }
  if (message.type !== CONFIGURE_MESSAGE_TYPE) return null

  const patch: ConfigureMessagePatch = {}
  if (typeof message.embed === 'boolean') patch.embed = message.embed
  if (typeof message.border === 'boolean') patch.border = message.border
  if (typeof message.controls === 'boolean') patch.controls = message.controls
  if (message.theme === 'light' || message.theme === 'dark' || message.theme === 'auto') {
    patch.theme = message.theme
  }

  if (message.toolbar && typeof message.toolbar === 'object' && !Array.isArray(message.toolbar)) {
    const toolbar = message.toolbar as Record<string, unknown>
    if (typeof toolbar.visible === 'boolean') patch.toolbarVisible = toolbar.visible
    if (typeof toolbar.autoHide === 'boolean') patch.toolbarAutoHide = toolbar.autoHide
    const items: Partial<Record<ToolbarItemKey, boolean>> = {}
    let hasItems = false
    for (const key of TOOLBAR_ITEM_KEYS) {
      if (typeof toolbar[key] === 'boolean') {
        items[key] = toolbar[key]
        hasItems = true
      }
    }
    if (hasItems) patch.toolbarItems = items
  }

  return patch
}

/** Merges a `ConfigureMessagePatch` into the current `UiConfig`, preserving unspecified fields. */
export function mergeUiConfig(prev: UiConfig, patch: ConfigureMessagePatch): UiConfig {
  return {
    embed: patch.embed ?? prev.embed,
    border: patch.border ?? prev.border,
    controls: patch.controls ?? prev.controls,
    theme: patch.theme ?? prev.theme,
    toolbarVisible: patch.toolbarVisible ?? prev.toolbarVisible,
    toolbarAutoHide: patch.toolbarAutoHide ?? prev.toolbarAutoHide,
    toolbarItems: patch.toolbarItems
      ? { ...prev.toolbarItems, ...patch.toolbarItems }
      : prev.toolbarItems,
  }
}

/** Applies `document.defaults.toolbar` overrides on top of `UiConfig` (taking precedence over `argus:configure`). */
export function resolveEffectiveUiConfig(uiConfig: UiConfig, toolbarDefaults?: ToolbarDefaults): UiConfig {
  if (!toolbarDefaults) return uiConfig
  return {
    ...uiConfig,
    toolbarVisible: toolbarDefaults.visible ?? uiConfig.toolbarVisible,
    toolbarAutoHide: toolbarDefaults.autoHide ?? uiConfig.toolbarAutoHide,
    toolbarItems: toolbarDefaults.items
      ? { ...uiConfig.toolbarItems, ...toolbarDefaults.items }
      : uiConfig.toolbarItems,
  }
}

/** Computes effective visibility for the 1px exterior border given the current `UiConfig`. */
export function resolveBorder(config: UiConfig): boolean {
  return config.border ?? config.embed
}

/** Computes whether the toolbar hides automatically and reveals on top-edge hover. */
export function resolveToolbarAutoHide(config: UiConfig): boolean {
  return config.toolbarAutoHide ?? config.embed
}

/** Computes effective visibility for every toolbar item given the current `UiConfig`. */
export function resolveToolbarVisibility(config: UiConfig): Record<ToolbarItemKey, boolean> {
  const result = {} as Record<ToolbarItemKey, boolean>
  for (const key of TOOLBAR_ITEM_KEYS) {
    const override = config.toolbarItems[key]
    if (override !== undefined) {
      result[key] = override
    } else {
      result[key] = !(config.embed && EMBED_HIDDEN_SET.has(key))
    }
  }
  return result
}
