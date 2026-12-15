import { CompareBar, Star, useCollection, useCompare } from './Compare'
import { useEffect, useState, useRef } from 'react'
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
  roundKey?: string
  favorite: (take: Take, enabled: boolean) => void
  choose: Choose
}
export function Recordings({ line, text, choice, t, busy, auto, canAdvance, next, choose, roundKey, favorite }: Props) {
  const { root, pair, error, stop, listenAll, against, hashes, ready, played } = useCompare()
  const [last, heard] = useState<string>()
  const versions = line.takes.slice().reverse()
  const chosen = versions.find((v) => v.path === choice?.take && choice.path === line.path)
  const starred = new Set(line.favorites)
  const used = new Set(line.used)
  const rounds = (line.rounds ?? []).filter((r) => r.mode === 'takes')
  const simple = versions.length <= 3 && !rounds.length
  const collection = useCollection(rounds, !simple && !!(chosen || starred.size || used.size) && !auto, roundKey)
  const { round, group, stars, limit, more } = collection
  const filtered = (
    round ? round.paths.map((path) => line.takes.find((t) => t.path === path)).filter((t): t is Take => !!t) : versions
  ).filter(
    (t) =>
      t !== chosen && (!stars || starred.has(t.path)) && (group !== 'saved' || starred.has(t.path) || used.has(t.path)),
  )
  const shown = filtered.slice(0, limit)
  const visible = chosen ? [chosen, ...shown] : shown
  const newest = !line.path && !chosen ? versions[0] : undefined
  const intended = visible.find((t) => t.path === last) ?? visible[0]
  const advanceOnly = chosen && (!last || chosen === intended)
  const previous = useRef(choice?.take)
  useEffect(() => {
    if (auto || simple) collection.select('all')
  }, [auto, simple])
  useEffect(() => {
    if (choice?.take && choice.take !== previous.current && !simple) collection.select('saved')
    previous.current = choice?.take
  }, [choice?.take])

  const original = line.path ? hashes.get(line.path) : null
  function reviewed(take: Take) {
    const hash = hashes.get(take.path)
    if (hash && (line.path === null || original)) return { originalSha256: original ?? null, takeSha256: hash }
  }
  const swap = against(
    chosen?.path ?? line.path ?? undefined,
    shown.map((t) => t.path),
  )
  const prior = chosen && reviewed(chosen)
  const stale =
    choice &&
    (!chosen || (prior && (prior.originalSha256 !== choice.originalSha256 || prior.takeSha256 !== choice.takeSha256)))
  const paths = round
    ? round.paths.filter((path) => visible.some((t) => t.path === path) && (!stars || starred.has(path)))
    : [
        ...(line.path && !stars ? [line.path] : []),
        ...visible.filter((t) => !stars || starred.has(t.path)).map((t) => t.path),
      ]
  function changeView() {
    stop()
    for (const a of root.current?.querySelectorAll('audio') ?? []) a.pause()
    heard(undefined)
  }
  const number = (take: Take) => String(versions.length - versions.indexOf(take)).padStart(2, '0')
  return (
    <section className="performances" ref={root}>
      <div className="sectionHead line">
        <h2>
          {t('recordings')}
          <em>{line.takes.length + Number(!!line.path)}</em>
        </h2>
        <div className="tools">
          {simple && swap && (
            <button className="link against" onClick={swap.play}>
              <Icon name="swap" />
              {t(swap.reference ? (chosen ? 'hearChosen' : 'swapAudio') : 'hearOther')}
            </button>
          )}
          {paths.length > 1 && (
            <button
              className="link compare"
              disabled={!pair && !paths.every((path) => hashes.get(path))}
              onClick={() => listenAll(paths)}
            >
              <Icon name="headphones" />
              {t(pair ? 'stop' : 'listenAll')} · {paths.length}
            </button>
          )}
        </div>
      </div>
      {!simple && (
        <CompareBar original={!chosen && !!line.path} t={t} against={swap} collection={collection} stop={changeView} />
      )}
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
                <span>{t('originalKept')}</span>
              </div>
            </Track>
          </div>
        )}
        {[...visible, ...(newest && !visible.includes(newest) ? [newest] : [])].map((take) => (
          <div className="takeGroup" hidden={!visible.includes(take)} key={take.path}>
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
                autoplay={auto === take.path && !played.current.has(auto)}
              >
                <div className="trackName" title={take.label + ' · ' + take.path}>
                  <b>
                    {t('takeNo')} {number(take)}
                  </b>
                  <span>
                    {take !== chosen && used.has(take.path) && t('usedBefore') + ' · '}
                    {take.label}
                    {take.speed ? ' · ' + take.speed.toFixed(2) + '×' : ''}
                  </span>
                </div>
              </Track>
              <Star
                t={t}
                label={t('takeNo') + ' ' + number(take)}
                on={starred.has(take.path)}
                disabled={busy}
                toggle={() => favorite(take, !starred.has(take.path))}
              />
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
                  t(used.has(take.path) ? 'restoreTake' : 'choose')
                )}
              </button>
            </div>
            {take.text !== text && (
              <span className="prior" title={t('otherText')}>
                {take.text}
              </span>
            )}
          </div>
        ))}
      </div>

      {!shown.length && versions.length > Number(!!chosen) && <p className="muted">{t('savedEmpty')}</p>}
      {filtered.length > limit && (
        <button
          className="link"
          onClick={() => {
            stop()
            more(limit + 6)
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
