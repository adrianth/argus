export interface ShortcutKeyEvent {
  metaKey: boolean
  ctrlKey: boolean
  altKey: boolean
  shiftKey: boolean
  key: string
}

export interface EditableTargetLike {
  tagName?: string
  isContentEditable?: boolean
}

export function isEditableTarget(target: EditableTargetLike | null): boolean {
  return !!target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || !!target.isContentEditable)
}

export function isCopyShortcut(e: ShortcutKeyEvent): boolean {
  return (e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'c'
}

export function isPasteShortcut(e: ShortcutKeyEvent): boolean {
  return (e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'v'
}

const MAX_LISTED_COMPONENT_NAMES = 3

export function formatCopiedComponentsMessage(names: readonly string[]): string {
  if (names.length === 0) return ''
  if (names.length === 1) return `Copied component name: ${names[0]}`
  const shown = names.slice(0, MAX_LISTED_COMPONENT_NAMES).join(', ')
  const remaining = names.length - MAX_LISTED_COMPONENT_NAMES
  const suffix = remaining > 0 ? ` (+${remaining} more)` : ''
  return `Copied ${names.length} component names: ${shown}${suffix}`
}

export function formatCopiedYamlMessage(fileName?: string): string {
  const trimmed = fileName?.trim()
  return trimmed ? `Copied diagram YAML (${trimmed})` : 'Copied diagram YAML'
}

export function clipboardFileName(documentId?: string): string {
  const id = documentId?.trim()
  if (!id) return 'clipboard.yaml'
  return id.toLowerCase().endsWith('.yaml') || id.toLowerCase().endsWith('.yml') ? id : `${id}.yaml`
}
