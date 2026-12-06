import { useCallback, useEffect, useState } from 'react'

export type Theme = 'light' | 'dark'

const KEY = 'skyroute-theme'

const current = (): Theme => (document.documentElement.classList.contains('dark') ? 'dark' : 'light')

/** Light/dark theme stored in localStorage; the initial value is applied in index.html. */
export function useTheme() {
  const [theme, setTheme] = useState<Theme>(current)

  // Follow the OS setting until the user picks a theme explicitly.
  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: dark)')
    const onChange = (e: MediaQueryListEvent) => {
      if (localStorage.getItem(KEY)) return
      document.documentElement.classList.toggle('dark', e.matches)
      setTheme(e.matches ? 'dark' : 'light')
    }
    media.addEventListener('change', onChange)
    return () => media.removeEventListener('change', onChange)
  }, [])

  const toggle = useCallback(() => {
    const next: Theme = current() === 'dark' ? 'light' : 'dark'
    const root = document.documentElement
    root.classList.add('theme-transition')
    root.classList.toggle('dark', next === 'dark')
    window.setTimeout(() => root.classList.remove('theme-transition'), 320)
    localStorage.setItem(KEY, next)
    setTheme(next)
  }, [])

  return { theme, toggle }
}
