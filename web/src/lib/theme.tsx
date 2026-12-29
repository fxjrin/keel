import { type ReactNode, createContext, useCallback, useContext, useState } from 'react'

export type Theme = 'light' | 'dark'

export const THEME_STORAGE_KEY = 'keel-theme'

interface ThemeContextValue {
  theme: Theme
  toggle: () => void
}

const ThemeContext = createContext<ThemeContextValue>({ theme: 'light', toggle: () => {} })

const initialTheme = (): Theme =>
  document.documentElement.classList.contains('dark') ? 'dark' : 'light'

// The class changes before React re-renders, so effects that read theme colors see the new ones.
function applyTheme(theme: Theme): void {
  document.documentElement.classList.toggle('dark', theme === 'dark')
  try {
    localStorage.setItem(THEME_STORAGE_KEY, theme)
  } catch {
    // Storage can be blocked (private mode, site data off); the theme then lasts for this visit.
  }
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [theme, setTheme] = useState<Theme>(initialTheme)
  const toggle = useCallback(() => {
    const next: Theme = theme === 'dark' ? 'light' : 'dark'
    applyTheme(next)
    setTheme(next)
  }, [theme])

  return <ThemeContext value={{ theme, toggle }}>{children}</ThemeContext>
}

export const useTheme = (): ThemeContextValue => useContext(ThemeContext)
