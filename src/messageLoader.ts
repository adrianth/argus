import type { LoadedYaml } from './urlLoader'

/** `type` value a `window.postMessage()` payload must carry to load a diagram. */
export const YAML_MESSAGE_TYPE = 'argus:load-yaml'

const DEFAULT_FILE_NAME = 'message.yaml'

/** Extracts YAML content from a `postMessage` payload shaped as `{ type, yaml, fileName? }`, or returns null if it does not match. */
export function parseYamlMessage(data: unknown): LoadedYaml | null {
  if (!data || typeof data !== 'object') return null
  const message = data as { type?: unknown; yaml?: unknown; fileName?: unknown }
  if (message.type !== YAML_MESSAGE_TYPE) return null
  if (typeof message.yaml !== 'string' || !message.yaml.trim()) return null
  const fileName = typeof message.fileName === 'string' && message.fileName.trim() ? message.fileName.trim() : DEFAULT_FILE_NAME
  return { fileName, yaml: message.yaml }
}
