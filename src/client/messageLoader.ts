import {
  LAYOUT_KINDS,
  TOOLBAR_ITEM_KEYS,
  clampPerspectiveForFlow,
  defaultPerspectiveId,
  flowAllowedPerspectiveIds,
  normalizeLayoutKind,
  type Architecture,
  type Diagnostic,
  type LayoutKind,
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

/** Optional initial viewer defaults passed in `argus:load-yaml` to override `document.defaults`. */
export interface LoadYamlDefaults {
  layout?: LayoutKind
  perspective?: string
  flow?: string
}

export interface ParsedYamlMessage extends LoadedYaml {
  defaults?: LoadYamlDefaults
}

export interface ResolvedLoadDefaults {
  flowId: string
  perspectiveId: string | undefined
  layout?: LayoutKind
  diagnostics: Diagnostic[]
}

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

/**
 * Extracts YAML content and optional initial viewer `defaults` from a `postMessage` payload
 * shaped as `{ type, yaml, fileName?, defaults? }`, or returns null if it does not match.
 */
export function parseYamlMessage(data: unknown): ParsedYamlMessage | null {
  if (!data || typeof data !== 'object') return null
  const message = data as { type?: unknown; yaml?: unknown; fileName?: unknown; defaults?: unknown }
  if (message.type !== YAML_MESSAGE_TYPE) return null
  if (typeof message.yaml !== 'string' || !message.yaml.trim()) return null
  const fileName = typeof message.fileName === 'string' && message.fileName.trim() ? message.fileName.trim() : DEFAULT_FILE_NAME

  const parsed: ParsedYamlMessage = { fileName, yaml: message.yaml }
  const defaults = parseLoadYamlDefaults(message.defaults)
  if (defaults) parsed.defaults = defaults
  return parsed
}

function parseLoadYamlDefaults(raw: unknown): LoadYamlDefaults | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined
  const record = raw as Record<string, unknown>
  const defaults: LoadYamlDefaults = {}

  if (typeof record.layout === 'string') {
    const layout = record.layout.trim()
    if (layout) {
      const normalized = normalizeLayoutKind(layout)
      if (normalized) {
        defaults.layout = normalized
      } else {
        console.warn(
          `argus:load-yaml: unknown defaults.layout "${layout}" (expected one of: ${LAYOUT_KINDS.join(', ')}); ignored.`,
        )
      }
    }
  }

  if (typeof record.perspective === 'string') {
    const perspective = record.perspective.trim()
    if (perspective) defaults.perspective = perspective
  }

  if (typeof record.flow === 'string') {
    const flow = record.flow.trim()
    if (flow) defaults.flow = flow
  }

  return Object.keys(defaults).length > 0 ? defaults : undefined
}

/**
 * Merges `argus:load-yaml` `defaults` overrides and an optional `?flow=` URL query parameter
 * over `document.defaults` from the architecture.
 * Each field (`layout`, `perspective`, `flow`) is resolved independently; unknown or missing
 * overrides fall back to the next source and then Argus's own default behavior.
 * Flow precedence: `overrides.flow` > `urlFlow` > `document.defaults.flow`.
 */
export function resolveLoadDefaults(
  arch: Architecture | null,
  overrides?: LoadYamlDefaults,
  urlFlow?: string | null,
): ResolvedLoadDefaults {
  const docDefaults = arch?.document?.defaults
  const diagnostics: Diagnostic[] = []

  let flowId = ''
  if (overrides?.flow) {
    if (arch?.flows[overrides.flow]) {
      flowId = overrides.flow
    } else if (arch) {
      diagnostics.push({
        severity: 'warning',
        message: `argus:load-yaml defaults.flow "${overrides.flow}" does not exist.`,
      })
    }
  }
  if (!flowId && urlFlow) {
    if (arch?.flows[urlFlow]) {
      flowId = urlFlow
    } else if (arch) {
      diagnostics.push({
        severity: 'warning',
        message: `URL query parameter "flow" "${urlFlow}" does not exist.`,
      })
    }
  }
  if (!flowId && docDefaults?.flow && arch?.flows[docDefaults.flow]) {
    flowId = docDefaults.flow
  }

  const flow = flowId && arch ? arch.flows[flowId] : undefined
  const basePerspective = arch ? defaultPerspectiveId(arch) ?? '' : ''
  let perspectiveId: string | undefined

  if (overrides?.perspective) {
    if (arch?.perspectives[overrides.perspective]) {
      perspectiveId = overrides.perspective
    } else if (arch) {
      diagnostics.push({
        severity: 'warning',
        message: `argus:load-yaml defaults.perspective "${overrides.perspective}" does not exist.`,
      })
    }
  }
  if (perspectiveId === undefined && docDefaults?.perspective && arch?.perspectives[docDefaults.perspective]) {
    perspectiveId = docDefaults.perspective
  }
  const allowed = flowAllowedPerspectiveIds(flow)
  if (allowed) {
    const candidate = perspectiveId ?? basePerspective
    const clamped = clampPerspectiveForFlow(candidate, flow)
    if (clamped !== candidate) {
      if (overrides?.perspective && perspectiveId === overrides.perspective) {
        diagnostics.push({
          severity: 'warning',
          message: `argus:load-yaml defaults.perspective "${overrides.perspective}" is not allowed by flow "${flow!.id}" (${allowed.join(', ')}).`,
        })
      }
      perspectiveId = clamped
    }
  }

  const layout = overrides?.layout ?? docDefaults?.layout
  return { flowId, perspectiveId, layout, diagnostics }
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
