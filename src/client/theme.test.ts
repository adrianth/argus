import { describe, expect, it } from 'vitest'
import {
  detectDocumentTheme,
  isThemeToggleShortcut,
  parseColorLuminance,
  resolveEffectiveTheme,
  type ThemeDocumentLike,
  type ThemeElementLike,
  type ThemeStyleSource,
} from './theme'

function makeEl(opts: { attrs?: Record<string, string>; classes?: string[] } = {}): ThemeElementLike {
  const attrs = opts.attrs ?? {}
  const classes = new Set(opts.classes ?? [])
  return {
    getAttribute: (name) => attrs[name] ?? null,
    classList: { contains: (token) => classes.has(token) },
  }
}

describe('parseColorLuminance', () => {
  it('parses rgb and rgba colors and returns null for transparent or invalid colors', () => {
    expect(parseColorLuminance('rgb(0, 0, 0)')).toBe(0)
    expect(parseColorLuminance('rgb(255, 255, 255)')).toBe(1)
    expect(parseColorLuminance('rgba(18, 22, 31, 0.9)')).toBeLessThan(0.2)
    expect(parseColorLuminance('rgb(248 250 252 / 1)')).toBeGreaterThan(0.9)
    expect(parseColorLuminance('rgba(0, 0, 0, 0)')).toBeNull()
    expect(parseColorLuminance('transparent')).toBeNull()
    expect(parseColorLuminance(undefined)).toBeNull()
  })
})

describe('detectDocumentTheme', () => {
  it('detects theme from data-theme, data-color-mode, data-bs-theme, and class names', () => {
    expect(detectDocumentTheme({ documentElement: makeEl({ attrs: { 'data-theme': 'dark' } }) })).toBe('dark')
    expect(detectDocumentTheme({ documentElement: makeEl({ attrs: { 'data-color-mode': 'light' } }) })).toBe('light')
    expect(detectDocumentTheme({ documentElement: makeEl({ attrs: { 'data-bs-theme': 'DARK' } }) })).toBe('dark')
    expect(detectDocumentTheme({ documentElement: makeEl({ classes: ['dark'] }) })).toBe('dark')
    expect(
      detectDocumentTheme({
        documentElement: makeEl(),
        body: makeEl({ classes: ['theme-light'] }),
      }),
    ).toBe('light')
  })

  it('detects theme from CSS color-scheme when no explicit attribute or class is set', () => {
    const root = makeEl()
    const body = makeEl()
    const doc: ThemeDocumentLike = { documentElement: root, body }
    const styles: ThemeStyleSource = {
      getComputedStyle: (el) => (el === root ? { colorScheme: 'dark' } : { colorScheme: 'normal' }),
    }
    expect(detectDocumentTheme(doc, styles)).toBe('dark')
  })

  it('ignores ambiguous dual color-scheme and falls back to background luminance', () => {
    const root = makeEl()
    const body = makeEl()
    const doc: ThemeDocumentLike = { documentElement: root, body }
    const darkStyles: ThemeStyleSource = {
      getComputedStyle: (el) =>
        el === body
          ? { colorScheme: 'light dark', backgroundColor: 'rgb(20, 24, 33)' }
          : { colorScheme: 'light dark', backgroundColor: 'rgba(0, 0, 0, 0)' },
    }
    expect(detectDocumentTheme(doc, darkStyles)).toBe('dark')

    const lightStyles: ThemeStyleSource = {
      getComputedStyle: (el) =>
        el === body
          ? { backgroundColor: 'rgba(0, 0, 0, 0)' }
          : { backgroundColor: 'rgb(255, 255, 255)' },
    }
    expect(detectDocumentTheme(doc, lightStyles)).toBe('light')
  })

  it('returns null when the embedding document gives no clear theme signal', () => {
    const root = makeEl()
    const body = makeEl()
    const doc: ThemeDocumentLike = { documentElement: root, body }
    const styles: ThemeStyleSource = {
      getComputedStyle: () => ({ colorScheme: 'normal', backgroundColor: 'rgba(0, 0, 0, 0)' }),
    }
    expect(detectDocumentTheme(doc, styles)).toBeNull()
  })
})

describe('resolveEffectiveTheme', () => {
  it('uses embeddingTheme instead of standalone userTheme when embed is true', () => {
    expect(
      resolveEffectiveTheme({
        embed: true,
        userTheme: 'dark',
        embeddingTheme: 'light',
      }),
    ).toBe('light')

    expect(
      resolveEffectiveTheme({
        embed: true,
        configuredTheme: 'auto',
        userTheme: 'light',
        embeddingTheme: 'dark',
      }),
    ).toBe('dark')
  })

  it('respects explicit configuredTheme and manual toggle in embed mode', () => {
    expect(
      resolveEffectiveTheme({
        embed: true,
        configuredTheme: 'dark',
        userTheme: 'light',
        embeddingTheme: 'light',
      }),
    ).toBe('dark')

    expect(
      resolveEffectiveTheme({
        embed: true,
        configuredTheme: 'dark',
        userTheme: 'light',
        embeddingTheme: 'light',
        manualEmbedTheme: 'light',
      }),
    ).toBe('light')
  })

  it('uses userTheme when not embedded', () => {
    expect(
      resolveEffectiveTheme({
        embed: false,
        userTheme: 'dark',
        embeddingTheme: 'light',
      }),
    ).toBe('dark')
  })
})

describe('isThemeToggleShortcut', () => {
  it('matches unmodified t regardless of letter case', () => {
    expect(isThemeToggleShortcut({ key: 't', metaKey: false, ctrlKey: false, shiftKey: false, altKey: false })).toBe(true)
    expect(isThemeToggleShortcut({ key: 'T', metaKey: false, ctrlKey: false, shiftKey: false, altKey: false })).toBe(true)
  })

  it('ignores modified shortcuts, repeated keydowns, and unrelated keys', () => {
    expect(isThemeToggleShortcut({ key: 't', metaKey: true, ctrlKey: false, shiftKey: false, altKey: false })).toBe(false)
    expect(isThemeToggleShortcut({ key: 't', metaKey: false, ctrlKey: true, shiftKey: false, altKey: false })).toBe(false)
    expect(isThemeToggleShortcut({ key: 't', metaKey: false, ctrlKey: false, shiftKey: true, altKey: false })).toBe(false)
    expect(isThemeToggleShortcut({ key: 't', metaKey: false, ctrlKey: false, shiftKey: false, altKey: true })).toBe(false)
    expect(isThemeToggleShortcut({ key: 't', metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, repeat: true })).toBe(false)
    expect(isThemeToggleShortcut({ key: 'f', metaKey: false, ctrlKey: false, shiftKey: false, altKey: false })).toBe(false)
  })
})
