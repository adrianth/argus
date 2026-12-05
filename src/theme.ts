import { createContext, useContext, useEffect, useState } from 'react'

export type ThemeMode = 'light' | 'dark'
export type ResolvedTheme = ThemeMode

const STORAGE_KEY = 'argus.theme'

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

function prefersDark() {
  return window.matchMedia('(prefers-color-scheme: dark)').matches
}

/** Resolved light/dark theme currently in effect, for components that need it outside the toolbar (e.g. Mermaid). */
export const ThemeContext = createContext<ResolvedTheme>('light')
export const useResolvedTheme = () => useContext(ThemeContext)

/** Owns the user's theme preference, persists it, and reflects it onto <html data-theme>. */
export function useThemeMode(): [ThemeMode, (mode: ThemeMode) => void] {
  const [mode, setMode] = useState<ThemeMode>(loadThemeMode)

  useEffect(() => {
    document.documentElement.dataset.theme = mode
  }, [mode])

  const update = (next: ThemeMode) => {
    saveThemeMode(next)
    setMode(next)
  }

  return [mode, update]
}
