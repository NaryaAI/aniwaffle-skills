import { useEffect, useRef, useState } from 'react'
import type { Choice, Line, Take } from '../types'
import type { Translate } from './language'
import { Icon } from './Icons'
import { Track } from './Track'

type Choose = (take: Take | null, reviewed?: Pick<Choice, 'originalSha256' | 'takeSha256'>, advance?: boolean) => void
interface Props {
  line: Line
  text: string
  choice?: Choice
  t: Translate
  busy: boolean
  auto?: string
  canAdvance: boolean
  next: () => void
  choose: Choose
}
export function Recordings({ line, text, choice, t, busy, auto, canAdvance, next, choose }: Props) {
  const root = useRef<HTMLElement>(null)
  const [hashes, setHashes] = useState(new Map<string, string>())
  const [limit, setLimit] = useState(6)
  const [last, heard] = useState<string>()
  const [pair, pairing] = useState(false)
  const [error, bad] = useState(false)
  const controller = useRef<AbortController | undefined>(undefined)
  const versions = line.takes.slice().reverse()
  const visible = versions.slice(0, limit)
  const chosen = versions.find((v) => v.path === choice?.take && choice.path === line.path)
  if (chosen && !visible.includes(chosen)) visible.push(chosen)
  const intended = visible.find((t) => t.path === last) ?? visible[0]
  const advanceOnly = chosen && (!last || chosen === intended)
  const ready = (path: string) => (hash: string) =>
    setHashes((old) => (old.get(path) === hash ? old : new Map(old).set(path, hash)))
  const original = line.path ? hashes.get(line.path) : null
  function reviewed(take: Take) {
    const hash = hashes.get(take.path)
    if (hash && (line.path === null || original)) return { originalSha256: original ?? null, takeSha256: hash }
  }
  const prior = chosen && reviewed(chosen)
  const stale =
    choice &&
    (!chosen || (prior && (prior.originalSha256 !== choice.originalSha256 || prior.takeSha256 !== choice.takeSha256)))
  function stop() {
    if (!controller.current) return
    controller.current.abort()
    controller.current = undefined
    for (const a of root.current?.querySelectorAll('audio') ?? []) a.pause()
    pairing(false)
  }
  // No outstanding end handler may start playback after switching cues or opening a dialog.
  useEffect(() => {
    const cancel = (e: KeyboardEvent) => {
      if (e.key === 'Escape') stop()
    }
    document.addEventListener('keydown', cancel)
    document.addEventListener('studio:pause', stop)
    return () => {
      controller.current?.abort()
      document.removeEventListener('studio:pause', stop)
      document.removeEventListener('keydown', cancel)
    }
  }, [])
  useEffect(() => {
    if (busy) stop()
  }, [busy])
  function listenAll() {
    if (controller.current) {
      stop()
      return
    }
    const audio = Array.from(root.current!.querySelectorAll('audio'))
    const { signal } = (controller.current = new AbortController())
    pairing(true)
    bad(false)
    function play(i: number) {
      if (signal.aborted) return
      const item = audio[i]
      if (!item) {
        stop()
        return
      }
      const fail = () => {
        if (!signal.aborted) {
          bad(true)
          stop()
        }
      }
      item.addEventListener('ended', () => play(i + 1), { once: true, signal })
      item.addEventListener('error', fail, { once: true, signal })
      item.currentTime = 0
      item.play().catch(fail)
    }
    play(0)
  }
  const paths = [...(line.path ? [line.path] : []), ...visible.map((v) => v.path)]
  const number = (take: Take) => String(versions.length - versions.indexOf(take)).padStart(2, '0')
  return (
    <section className="performances" ref={root}>
      <div className="sectionHead line">
        <h2>
          {t('recordings')}
          <em>{line.takes.length + Number(!!line.path)}</em>
        </h2>
        {paths.length > 1 && (
          <button
            className="link compare"
            disabled={!pair && !paths.every((path) => hashes.get(path))}
            onClick={listenAll}
          >
            <Icon name="headphones" />
            {t(pair ? 'stop' : 'listenAll')} · {paths.length}
          </button>
        )}
      </div>
      {(error || stale) && <p className="warning">{t(error ? 'badAudio' : 'stale')}</p>}
      <div className="takes">
        {line.path && (
          <div className="record original" data-tone="2">
            <Track
              id={line.id}
              track="a"
              path={line.path}
              t={t}
              title={t('original')}
              onInteract={stop}
              onReady={ready(line.path)}
            >
              <div className="trackName" title={line.path}>
                <b>{t('original')}</b>
                <span>{line.path.split('/').pop()}</span>
              </div>
            </Track>
          </div>
        )}
        {visible.map((take) => (
          <div className="takeGroup" key={take.path}>
            <div className={'record take' + (take === chosen ? ' focused' : '')} data-tone={take.voiceId ? 0 : 1}>
              <Track
                id={line.id}
                path={take.path}
                t={t}
                track="b"
                title={t('takeNo') + ' ' + number(take)}
                onInteract={stop}
                onReady={ready(take.path)}
                onStart={() => heard(take.path)}
                autoplay={auto === take.path}
              >
                <div className="trackName" title={take.label + ' · ' + take.path}>
                  <b>
                    {t('takeNo')} {number(take)}
                  </b>
                  <span>{take.label}</span>
                </div>
              </Track>
              <button
                className="use"
                disabled={busy || (take !== chosen && !reviewed(take))}
                aria-pressed={take === chosen}
                title={t(take === chosen ? 'clear' : 'choose')}
                onClick={() => {
                  stop()
                  heard(undefined)
                  choose(take === chosen ? null : take, reviewed(take))
                }}
              >
                {take === chosen ? (
                  <>
                    <Icon name="check" />
                    {t('chosen')}
                  </>
                ) : (
                  t('choose')
                )}
              </button>
            </div>
            {take.text !== text && (
              <span className="prior">
                {t('otherText')} · {take.text}
              </span>
            )}
          </div>
        ))}
      </div>
      {versions.length > limit && (
        <button
          className="link"
          onClick={() => {
            stop()
            setLimit(limit + 6)
          }}
        >
          {t('showMore')}
        </button>
      )}
      {intended && (
        <div className="commit">
          <span className="muted">{t('reviewNote')}</span>
          {canAdvance && (
            <button
              className="primary advance"
              disabled={busy || (!advanceOnly && !reviewed(intended))}
              onClick={() => {
                stop()
                if (advanceOnly) next()
                else choose(intended, reviewed(intended), true)
              }}
            >
              {advanceOnly ? t('next') : t('useNext') + ' · ' + number(intended)}
              <Icon name="next" />
            </button>
          )}
        </div>
      )}
    </section>
  )
}
