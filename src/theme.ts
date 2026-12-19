import { createContext, useCallback, useContext, useEffect, useState } from 'react'
import type { EmbedThemeOption } from './messageLoader'

export type ThemeMode = 'light' | 'dark'
export type ResolvedTheme = ThemeMode

const STORAGE_KEY = 'argus.theme'
const THEME_ATTRS = ['data-theme', 'data-color-mode', 'data-bs-theme'] as const
const DARK_CLASSES = ['dark', 'theme-dark', 'dark-theme'] as const
const LIGHT_CLASSES = ['light', 'theme-light', 'light-theme'] as const

export interface ThemeElementLike {
  getAttribute(name: string): string | null
  classList?: { contains(token: string): boolean }
  className?: string
}

export interface ThemeDocumentLike {
  documentElement: ThemeElementLike | null
  body?: ThemeElementLike | null
}

export interface ThemeStyleSource {
  getComputedStyle(el: unknown): { colorScheme?: string; backgroundColor?: string }
}

function loadThemeMode(): ThemeMode {
  try {
    const stored = localStorage.getItem(STORAGE_KEY)
    if (stored === 'light' || stored === 'dark') return stored
  } catch {
    // Storage may be unavailable; fall back to the OS preference.
  }
  return prefersDark() ? 'dark' : 'light'
}

function saveThemeMode(mode: ThemeMode) {
  try {
    localStorage.setItem(STORAGE_KEY, mode)
  } catch {
    // Storage may be unavailable; the choice just won't persist.
  }
}

function prefersDark(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false
  return window.matchMedia('(prefers-color-scheme: dark)').matches
}

function parseThemeToken(raw: string | null | undefined): ThemeMode | null {
  const normalized = raw?.trim().toLowerCase()
  if (normalized === 'dark') return 'dark'
  if (normalized === 'light') return 'light'
  return null
}

function hasClassToken(el: ThemeElementLike, token: string): boolean {
  if (el.classList) return el.classList.contains(token)
  if (typeof el.className === 'string') {
    return el.className.split(/\s+/).includes(token)
  }
  return false
}

function detectElementAttrOrClassTheme(el: ThemeElementLike | null | undefined): ThemeMode | null {
  if (!el) return null
  for (const attr of THEME_ATTRS) {
    const parsed = parseThemeToken(el.getAttribute(attr))
    if (parsed) return parsed
  }
  const hasDark = DARK_CLASSES.some((c) => hasClassToken(el, c))
  const hasLight = LIGHT_CLASSES.some((c) => hasClassToken(el, c))
  if (hasDark && !hasLight) return 'dark'
  if (hasLight && !hasDark) return 'light'
  return null
}

/** Parses an `rgb(...)` / `rgba(...)` CSS color into relative luminance `[0, 1]`, or `null` if transparent/unparseable. */
export function parseColorLuminance(color: string | undefined): number | null {
  if (!color) return null
  const match = color
    .trim()
    .match(/^rgba?\(\s*([\d.]+)\s*[,\s]\s*([\d.]+)\s*[,\s]\s*([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/i)
  if (!match) return null
  const r = Number(match[1])
  const g = Number(match[2])
  const b = Number(match[3])
  let alpha = 1
  if (match[4] !== undefined) {
    alpha = match[4].endsWith('%') ? Number(match[4].slice(0, -1)) / 100 : Number(match[4])
  }
  if (!Number.isFinite(r) || !Number.isFinite(g) || !Number.isFinite(b) || !Number.isFinite(alpha) || alpha <= 0) {
    return null
  }
  return (0.299 * r + 0.587 * g + 0.114 * b) / 255
}

/**
 * Inspects a DOM document (such as a same-origin embedding parent document) for its active light/dark theme.
 * Checks explicit theme attributes/classes, CSS `color-scheme`, and computed background luminance.
 */
export function detectDocumentTheme(doc: ThemeDocumentLike, styleSource?: ThemeStyleSource): ThemeMode | null {
  const rootTheme = detectElementAttrOrClassTheme(doc.documentElement)
  if (rootTheme) return rootTheme

  const bodyTheme = detectElementAttrOrClassTheme(doc.body)
  if (bodyTheme) return bodyTheme

  if (styleSource) {
    for (const el of [doc.documentElement, doc.body]) {
      if (!el) continue
      try {
        const scheme = styleSource.getComputedStyle(el).colorScheme?.trim().toLowerCase()
        if (scheme) {
          const tokens = scheme.split(/\s+/)
          const hasDark = tokens.includes('dark')
          const hasLight = tokens.includes('light')
          if (hasDark && !hasLight) return 'dark'
          if (hasLight && !hasDark) return 'light'
        }
      } catch {
        // Ignore computed style failures on detached/inaccessible elements.
      }
    }

    for (const el of [doc.body, doc.documentElement]) {
      if (!el) continue
      try {
        const lum = parseColorLuminance(styleSource.getComputedStyle(el).backgroundColor)
        if (lum !== null) return lum < 0.5 ? 'dark' : 'light'
      } catch {
        // Ignore computed style failures.
      }
    }
  }

  return null
}

/** Detects the theme of the embedding document when running in an iframe, falling back to `prefers-color-scheme`. */
export function detectEmbeddingTheme(): ThemeMode {
  if (typeof window !== 'undefined' && window.parent && window.parent !== window) {
    try {
      const parentDoc = window.parent.document
      if (parentDoc) {
        const detected = detectDocumentTheme(parentDoc, window.parent)
        if (detected) return detected
      }
    } catch {
      // Cross-origin embedding document: fall back to prefers-color-scheme.
    }
  }
  return prefersDark() ? 'dark' : 'light'
}

export function resolveEffectiveTheme(params: {
  embed: boolean
  configuredTheme?: EmbedThemeOption
  userTheme: ThemeMode
  embeddingTheme: ThemeMode
  manualEmbedTheme?: ThemeMode | null
}): ThemeMode {
  if (params.embed) {
    if (params.manualEmbedTheme) return params.manualEmbedTheme
    if (params.configuredTheme === 'light' || params.configuredTheme === 'dark') {
      return params.configuredTheme
    }
    return params.embeddingTheme
  }
  if (params.configuredTheme === 'light' || params.configuredTheme === 'dark') {
    return params.configuredTheme
  }
  return params.userTheme
}

/** Matches an unmodified `t` key press (ignoring key repeat and modifier combos like Cmd/Ctrl+T). */
export function isThemeToggleShortcut(e: {
  key: string
  metaKey: boolean
  ctrlKey: boolean
  shiftKey: boolean
  altKey: boolean
  repeat?: boolean
}): boolean {
  if (e.repeat || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return false
  return e.key.toLowerCase() === 't'
}

/** Resolved light/dark theme currently in effect, for components that need it outside the toolbar (e.g. Mermaid). */
export const ThemeContext = createContext<ResolvedTheme>('light')
export const useResolvedTheme = () => useContext(ThemeContext)

/** Owns the active theme, syncing standalone preference to localStorage and matching the embedding document when `embed` is true. */
export function useThemeMode(options?: {
  embed?: boolean
  configuredTheme?: EmbedThemeOption
}): [ThemeMode, (mode: ThemeMode) => void] {
  const embed = options?.embed ?? false
  const configuredTheme = options?.configuredTheme
  const [userTheme, setUserTheme] = useState<ThemeMode>(loadThemeMode)
  const [embeddingTheme, setEmbeddingTheme] = useState<ThemeMode>(detectEmbeddingTheme)
  const [manualEmbedTheme, setManualEmbedTheme] = useState<ThemeMode | null>(null)

  useEffect(() => {
    setManualEmbedTheme(null)
  }, [embed, configuredTheme])

  useEffect(() => {
    if (!embed || configuredTheme === 'light' || configuredTheme === 'dark') return

    const refresh = () => setEmbeddingTheme(detectEmbeddingTheme())
    refresh()

    const cleanups: Array<() => void> = []

    if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
      const media = window.matchMedia('(prefers-color-scheme: dark)')
      media.addEventListener?.('change', refresh)
      cleanups.push(() => media.removeEventListener?.('change', refresh))
    }

    if (typeof window !== 'undefined' && window.parent && window.parent !== window && typeof MutationObserver !== 'undefined') {
      try {
        const parentDoc = window.parent.document
        if (parentDoc) {
          const observer = new MutationObserver(refresh)
          const attrOpts: MutationObserverInit = {
            attributes: true,
            attributeFilter: ['data-theme', 'data-color-mode', 'data-bs-theme', 'class', 'style'],
          }
          if (parentDoc.documentElement) observer.observe(parentDoc.documentElement, attrOpts)
          if (parentDoc.body) observer.observe(parentDoc.body, attrOpts)
          cleanups.push(() => observer.disconnect())
        }
      } catch {
        // Cross-origin embedding document: rely on prefers-color-scheme listener.
      }
    }

    return () => {
      for (const cleanup of cleanups) cleanup()
    }
  }, [embed, configuredTheme])

  const mode = resolveEffectiveTheme({
    embed,
    configuredTheme,
    userTheme,
    embeddingTheme,
    manualEmbedTheme,
  })

  useEffect(() => {
    document.documentElement.dataset.theme = mode
  }, [mode])

  const update = useCallback(
    (next: ThemeMode) => {
      if (embed) {
        setManualEmbedTheme(next)
      } else {
        saveThemeMode(next)
        setUserTheme(next)
      }
    },
    [embed],
  )

  return [mode, update]
}
