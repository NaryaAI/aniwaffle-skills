import { useEffect, useRef, useState } from 'react'
import type { Round } from '../types'
import type { Translate } from './language'
import { Icon } from './Icons'

export function Star({
  on,
  t,
  label,
  disabled,
  toggle,
}: {
  on: boolean
  t: Translate
  label: string
  disabled: boolean
  toggle: () => void
}) {
  const hint = t(on ? 'unfavorite' : 'favorite')
  return (
    <button
      className="star"
      aria-label={hint + ' ' + label}
      title={hint}
      disabled={disabled}
      aria-pressed={on}
      onClick={(e) => {
        e.stopPropagation()
        toggle()
      }}
    >
      <Icon name="star" />
    </button>
  )
}

export function useCollection(rounds: Round[], curated: boolean, initialKey?: string) {
  const [group, view] = useState(
    initialKey && rounds.some((r) => r.key === initialKey)
      ? initialKey
      : curated
        ? 'saved'
        : (rounds.at(-1)?.key ?? 'all'),
  )
  const [stars, only] = useState(false)
  const [limit, more] = useState(6)
  const round = rounds.find((r) => r.key === group)
  function select(next: string) {
    view(next)
    only(false)
    more(6)
  }
  return { group, round, rounds, stars, select, limit, more, only }
}
export function CompareBar({
  t,
  collection,
  casting = false,
  original = false,
  against,
  stop,
}: {
  t: Translate
  collection: ReturnType<typeof useCollection>
  casting?: boolean
  original?: boolean
  against?: { reference: boolean; play: () => void }
  stop: () => void
}) {
  const { rounds, round, group, stars, select, only } = collection
  const latest = rounds.at(-1)
  function show(key: string) {
    stop()
    select(key)
  }
  return (
    <div className="compareBar">
      <button aria-pressed={group === 'saved'} onClick={() => show('saved')}>
        {t('savedGroup')}
      </button>
      {latest && (
        <button className="latest" aria-pressed={round === latest} onClick={() => show(latest.key)}>
          {t('roundGroup')}
          <small>
            {latest.paths.length} / {latest.requested}
          </small>
        </button>
      )}
      <button className="allVersions" aria-pressed={group === 'all'} onClick={() => show('all')}>
        {t(casting ? 'allVoices' : 'allGroup')}
      </button>
      {rounds.length > 1 && (
        <label className="oldRounds">
          <Icon name="time" />
          {round && round !== latest ? '#' + (rounds.indexOf(round) + 1) : ''}
          <select aria-label={t('moreRound')} value={round?.key ?? ''} onChange={(e) => show(e.target.value)}>
            <option value="" disabled>
              {t('moreRound')}
            </option>
            {rounds
              .slice()
              .reverse()
              .map((r, i) => (
                <option key={r.key} value={r.key}>
                  {t('roundNo')} {rounds.length - i} · {r.paths.length}/{r.requested}
                </option>
              ))}
          </select>
        </label>
      )}
      {against && (
        <button className="against" onClick={against.play}>
          <Icon name="swap" />
          {t(against.reference ? (casting ? 'hearDefault' : original ? 'swapAudio' : 'hearChosen') : 'hearOther')}
        </button>
      )}
      <button
        className="onlyStars"
        aria-label={t('favoriteOnly')}
        title={t('favoriteOnly')}
        aria-pressed={stars}
        onClick={() => {
          stop()
          only(!stars)
        }}
      >
        <Icon name="star" />
        <span>{t('favoriteOnly')}</span>
      </button>
    </div>
  )
}

// Keep one immutable queue while playing so starring a recording doesn't
// restart it or switch the comparison order.
export function useCompare() {
  const root = useRef<HTMLElement>(null)
  const controller = useRef<AbortController | undefined>(undefined)
  const current = useRef<HTMLAudioElement | undefined>(undefined)
  const [recent, mark] = useState<string[]>([])
  const [ready, update] = useState(new Map<string, string>())
  const played = useRef(new Set<string>())
  const loaded = (path: string) => (hash: string) =>
    update((old) => (old.get(path) === hash ? old : new Map(old).set(path, hash)))
  function against(reference: string | undefined, alternatives: string[]) {
    if (!reference || !ready.get(reference)) return
    const other = recent.find((p) => p !== reference && alternatives.includes(p))
    if (!other || !ready.get(other)) return
    const path = recent[0] === reference ? other : reference
    return {
      reference: path === reference,
      play: () => {
        stop()
        const target = Array.from(root.current?.querySelectorAll('audio') ?? []).find((a) => a.dataset.clip === path)
        if (!target) return
        target.currentTime = 0
        void target.play().catch(() => bad(true))
      },
    }
  }
  const [pair, pairing] = useState(false)
  const [error, bad] = useState(false)
  function stop() {
    if (!controller.current) return
    controller.current.abort()
    controller.current = undefined
    current.current?.pause()
    current.current = undefined
    pairing(false)
  }
  useEffect(() => {
    const started = (e: Event) => {
      const a = e.target
      if (!(a instanceof HTMLAudioElement)) return
      if (current.current && a !== current.current) stop()
      const path = a.dataset.clip
      if (path && root.current?.contains(a)) {
        played.current.add(path)
        mark((old) => [path, ...old.filter((p) => p !== path)].slice(0, 2))
        bad(false)
      }
    }
    document.addEventListener('play', started, true)
    const cancel = (e: KeyboardEvent) => {
      if (e.key === 'Escape') stop()
    }
    document.addEventListener('keydown', cancel)
    document.addEventListener('studio:pause', stop)
    return () => {
      controller.current?.abort()
      document.removeEventListener('play', started, true)
      document.removeEventListener('keydown', cancel)
      document.removeEventListener('studio:pause', stop)
    }
  }, [])
  useEffect(() => {
    if (current.current && !current.current.isConnected) stop()
  })
  function listenAll(paths: string[]) {
    if (controller.current) {
      stop()
      return
    }
    const tracks = Array.from(root.current!.querySelectorAll('audio[data-clip]'))
    const audio = paths.map(
      (p) => tracks.find((a) => a instanceof HTMLAudioElement && a.dataset.clip === p) as HTMLAudioElement | undefined,
    )
    const { signal } = (controller.current = new AbortController())
    pairing(true)
    bad(false)
    function play(i: number) {
      if (signal.aborted) return
      if (i === audio.length) {
        stop()
        return
      }
      const item = audio[i]
      const fail = () => {
        if (!signal.aborted) {
          bad(true)
          stop()
        }
      }
      if (!item?.isConnected || item.error || !item.src) {
        fail()
        return
      }
      current.current = item
      item.addEventListener('ended', () => play(i + 1), { once: true, signal })
      item.addEventListener('error', fail, { once: true, signal })
      item.currentTime = 0
      item.play().catch(fail)
    }
    play(0)
  }
  return { root, pair, stop, listenAll, error, against, hashes: ready, ready: loaded, played }
}
