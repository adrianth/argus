import { describe, expect, it } from 'vitest'
import { isCopyShortcut, isEditableTarget, isPasteShortcut } from './clipboard'

describe('isCopyShortcut', () => {
  it('matches Cmd+C on macOS and Ctrl+C on Windows/Linux', () => {
    expect(isCopyShortcut({ metaKey: true, ctrlKey: false, altKey: false, shiftKey: false, key: 'c' })).toBe(true)
    expect(isCopyShortcut({ metaKey: false, ctrlKey: true, altKey: false, shiftKey: false, key: 'c' })).toBe(true)
    expect(isCopyShortcut({ metaKey: false, ctrlKey: true, altKey: false, shiftKey: false, key: 'C' })).toBe(true)
  })

  it('rejects modified or unrelated shortcuts', () => {
    expect(isCopyShortcut({ metaKey: true, ctrlKey: false, altKey: false, shiftKey: true, key: 'c' })).toBe(false)
    expect(isCopyShortcut({ metaKey: false, ctrlKey: true, altKey: true, shiftKey: false, key: 'c' })).toBe(false)
    expect(isCopyShortcut({ metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, key: 'c' })).toBe(false)
    expect(isCopyShortcut({ metaKey: true, ctrlKey: false, altKey: false, shiftKey: false, key: 'v' })).toBe(false)
  })
})

describe('isPasteShortcut', () => {
  it('matches Cmd+V on macOS and Ctrl+V on Windows/Linux', () => {
    expect(isPasteShortcut({ metaKey: true, ctrlKey: false, altKey: false, shiftKey: false, key: 'v' })).toBe(true)
    expect(isPasteShortcut({ metaKey: false, ctrlKey: true, altKey: false, shiftKey: false, key: 'v' })).toBe(true)
    expect(isPasteShortcut({ metaKey: false, ctrlKey: true, altKey: false, shiftKey: false, key: 'V' })).toBe(true)
  })

  it('rejects modified or unrelated shortcuts', () => {
    expect(isPasteShortcut({ metaKey: true, ctrlKey: false, altKey: false, shiftKey: true, key: 'v' })).toBe(false)
    expect(isPasteShortcut({ metaKey: false, ctrlKey: true, altKey: true, shiftKey: false, key: 'v' })).toBe(false)
    expect(isPasteShortcut({ metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, key: 'v' })).toBe(false)
    expect(isPasteShortcut({ metaKey: true, ctrlKey: false, altKey: false, shiftKey: false, key: 'c' })).toBe(false)
  })
})

describe('isEditableTarget', () => {
  it('detects inputs, textareas, and contentEditable elements', () => {
    expect(isEditableTarget({ tagName: 'INPUT' })).toBe(true)
    expect(isEditableTarget({ tagName: 'TEXTAREA' })).toBe(true)
    expect(isEditableTarget({ tagName: 'DIV', isContentEditable: true })).toBe(true)
    expect(isEditableTarget({ tagName: 'DIV', isContentEditable: false })).toBe(false)
    expect(isEditableTarget(null)).toBe(false)
  })
})
