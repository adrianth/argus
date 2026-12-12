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
