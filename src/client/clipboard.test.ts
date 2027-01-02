import { describe, expect, it } from 'vitest'
import {
  clipboardFileName,
  formatCopiedComponentsMessage,
  formatCopiedYamlMessage,
  isCopyShortcut,
  isEditableTarget,
  isPasteShortcut,
} from './clipboard'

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

describe('formatCopiedComponentsMessage', () => {
  it('returns an empty string when no components are provided', () => {
    expect(formatCopiedComponentsMessage([])).toBe('')
  })

  it('names a single copied component', () => {
    expect(formatCopiedComponentsMessage(['Auth Service'])).toBe('Copied component name: Auth Service')
  })

  it('lists up to three copied component names', () => {
    expect(formatCopiedComponentsMessage(['Auth Service', 'Billing API'])).toBe(
      'Copied 2 component names: Auth Service, Billing API',
    )
    expect(formatCopiedComponentsMessage(['Auth Service', 'Billing API', 'Orders DB'])).toBe(
      'Copied 3 component names: Auth Service, Billing API, Orders DB',
    )
  })

  it('summarizes additional copied component names beyond three', () => {
    expect(
      formatCopiedComponentsMessage(['Auth Service', 'Billing API', 'Orders DB', 'Payments Worker', 'Search Index']),
    ).toBe('Copied 5 component names: Auth Service, Billing API, Orders DB (+2 more)')
  })
})

describe('formatCopiedYamlMessage', () => {
  it('includes the file name when present', () => {
    expect(formatCopiedYamlMessage('ordering-domain-architecture.yaml')).toBe(
      'Copied diagram YAML (ordering-domain-architecture.yaml)',
    )
  })

  it('falls back when file name is missing or blank', () => {
    expect(formatCopiedYamlMessage()).toBe('Copied diagram YAML')
    expect(formatCopiedYamlMessage('   ')).toBe('Copied diagram YAML')
  })
})

describe('clipboardFileName', () => {
  it('uses the document id with a .yaml extension', () => {
    expect(clipboardFileName('ordering-domain-architecture')).toBe('ordering-domain-architecture.yaml')
  })

  it('preserves an existing .yaml or .yml extension', () => {
    expect(clipboardFileName('ordering.yaml')).toBe('ordering.yaml')
    expect(clipboardFileName('ordering.YML')).toBe('ordering.YML')
  })

  it('falls back to clipboard.yaml when document id is missing or blank', () => {
    expect(clipboardFileName()).toBe('clipboard.yaml')
    expect(clipboardFileName('   ')).toBe('clipboard.yaml')
  })
})
