import { useLayoutEffect, useRef, useState } from 'react'
import { isTheme, themes, type Theme } from '../theme'
import { post } from './api'
import { Icon } from './Icons'
import type { Translate } from './language'
import lightLogo from './brand/aniwaffle-mark.png'
import darkLogo from './brand/narya-bunny-dark.svg'

const systemDark = window.matchMedia('(prefers-color-scheme: dark)')
const initial = document.documentElement.dataset.theme

export function useTheme() {
  const [preference, setPreference] = useState<Theme>(isTheme(initial) ? initial : 'system')
  const [dark, setDark] = useState(systemDark.matches)
  const [saveFailed, setSaveFailed] = useState(false)
  const saving = useRef(Promise.resolve())
  const resolved = preference === 'system' ? (dark ? 'dark' : 'light') : preference
  const logo = resolved === 'dark' ? darkLogo : lightLogo

  useLayoutEffect(() => {
    const update = () => setDark(systemDark.matches)
    systemDark.addEventListener('change', update)
    return () => systemDark.removeEventListener('change', update)
  }, [])
  useLayoutEffect(() => {
    document.documentElement.dataset.theme = resolved
    const icon = document.querySelector<HTMLLinkElement>('link[rel="icon"]')
    if (icon) icon.href = logo
  }, [resolved, logo])

  // Switching appearance shouldn't interrupt playback or require a project save.
  function select(next: Theme) {
    setPreference(next)
    // Keep quick successive clicks in order, even on a slow filesystem.
    saving.current = saving.current.then(async () => {
      try {
        await post('theme', { theme: next })
        setSaveFailed(false)
      } catch {
        setSaveFailed(true)
      }
    })
  }
  return { preference, logo, select, saveFailed }
}

export function ThemeSwitch({ t, theme }: { t: Translate; theme: ReturnType<typeof useTheme> }) {
  return (
    <div className="themes" role="group" aria-label={t('theme')}>
      {themes.map((mode) => (
        <button
          key={mode}
          title={t(mode)}
          aria-label={t(mode)}
          aria-pressed={theme.preference === mode}
          onClick={() => theme.select(mode)}
        >
          <Icon name={mode} />
        </button>
      ))}
    </div>
  )
}
