import { Star, useCompare } from './Compare'
import { useEffect, useState } from 'react'
import type { Choice, Line, Take } from '../types'
import type { Translate } from './language'
import { Icon } from './Icons'
import { Track } from './Track'

type Choose = (take: Take | null, reviewed?: Pick<Choice, 'originalSha256' | 'takeSha256'>) => void
interface Props {
  line: Line
  text: string
  choice?: Choice
  t: Translate
  busy: boolean
  auto?: string
  openImport: () => void
  roundKey?: string
  favorite: (take: Take, enabled: boolean) => void
  choose: Choose
}
export function Recordings({ line, text, choice, t, busy, auto, choose, roundKey, favorite, openImport }: Props) {
  const { root, pair, error, stop, listenAll, against, hashes, ready, played } = useCompare()

  const versions = line.takes.slice().reverse()
  const chosen = versions.find((v) => v.path === choice?.take && choice.path === line.path)
  const starred = new Set(line.favorites)
  const used = new Set(line.used)
  const rounds = (line.rounds ?? []).filter((r) => r.mode === 'takes')
  const [filter, show] = useState<'all' | 'starred' | 'recent'>(roundKey && rounds.length > 1 ? 'recent' : 'all')
  const [limit, more] = useState(6)
  useEffect(() => {
    if (auto) {
      show('all')
      more(6)
    }
  }, [auto])
  const recent = rounds.at(-1)
  const group =
    filter === 'recent' && recent
      ? recent.paths.map((path) => versions.find((v) => v.path === path)).filter((v): v is Take => !!v)
      : filter === 'starred'
        ? versions.filter((v) => starred.has(v.path))
        : versions
  // Keep rows stationary during selection. A pinned out-of-filter take is
  // mounted for the scene transport without leaking into the audition queue.
  const visible = group.slice(0, limit)
  const fallback = chosen ?? (!line.path ? versions[0] : undefined)
  const mounted = fallback && !visible.includes(fallback) ? [...visible, fallback] : visible
  const original = line.path ? hashes.get(line.path) : null
  function reviewed(take: Take) {
    const hash = hashes.get(take.path)
    if (hash && (line.path === null || original)) return { originalSha256: original ?? null, takeSha256: hash }
  }
  const swap = against(
    chosen?.path ?? line.path ?? undefined,
    visible.filter((t) => t !== chosen).map((t) => t.path),
  )
  const prior = chosen && reviewed(chosen)
  const stale =
    choice &&
    (!chosen || (prior && (prior.originalSha256 !== choice.originalSha256 || prior.takeSha256 !== choice.takeSha256)))
  const paths = visible.map((t) => t.path)
  function changeView(next: typeof filter) {
    stop()
    for (const a of root.current?.querySelectorAll('audio') ?? []) a.pause()
    show(next)
    more(6)
  }
  const number = (take: Take) => String(versions.length - versions.indexOf(take)).padStart(2, '0')
  return (
    <section className="performances" ref={root}>
      {versions.length > 0 && (
        <div className="takeTools">
          <div className="line">
            <button className="allVersions" aria-pressed={filter === 'all'} onClick={() => changeView('all')}>
              {t('past')} <em>{versions.length}</em>
            </button>
            {recent && recent.paths.length < versions.length && (
              <button className="latest" aria-pressed={filter === 'recent'} onClick={() => changeView('recent')}>
                {t('currentRound')}
              </button>
            )}
            <button className="onlyStars" aria-pressed={filter === 'starred'} onClick={() => changeView('starred')}>
              <Icon name="star" />
              {t('starred')}
              {starred.size > 0 && <em>{starred.size}</em>}
            </button>
          </div>
          {swap && (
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
              {t(pair ? 'stop' : 'listenAll')}
            </button>
          )}
          <button className="link import" title={t('drop')} disabled={busy} onClick={openImport}>
            <Icon name="upload" />
            {t('importTrack')}
          </button>
        </div>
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
              </div>
            </Track>
            {chosen ? (
              <button
                className="link revert"
                disabled={busy}
                onClick={() => {
                  stop()
                  choose(null)
                }}
              >
                {t('revert')}
              </button>
            ) : (
              <span className="activeSource">
                <Icon name="check" />
                {t('currentVersion')}
              </span>
            )}
          </div>
        )}
        {mounted.map((take) => (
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

                autoplay={auto === take.path && !played.current.has(auto)}
              >
                <div className="trackName" title={take.label + ' · ' + take.path}>
                  <b>
                    {t('takeNo')} {number(take)}
                  </b>
                  <span>
                    {take !== chosen && used.has(take.path) && t('usedBefore') + ' · '}
                    {take.label}
                    {take.speed && take.speed !== 1 ? ' · ' + take.speed.toFixed(2) + '×' : ''}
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
                disabled={busy || (take !== chosen && !reviewed(take)) || (take === chosen && !!line.path)}
                aria-pressed={take === chosen}
                title={t(take === chosen ? (line.path ? 'chosen' : 'clear') : 'choose')}
                onClick={() => {
                  stop()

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
                {t('recordedText')} · {take.text}
              </span>
            )}
          </div>
        ))}
      </div>

      {!visible.length && filter === 'starred' && <p className="muted">{t('emptyStars')}</p>}
      {group.length > limit && (
        <button className="link moreVersions" onClick={() => more(limit + 6)}>
          {t('showMore')}
        </button>
      )}
    </section>
  )
}
