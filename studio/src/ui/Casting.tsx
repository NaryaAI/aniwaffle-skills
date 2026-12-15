import { useEffect, useState, type ReactNode } from 'react'
import type { CastMember, Line, Voice, StudioState, Take } from '../types'
import { CompareBar, Star, useCollection, useCompare } from './Compare'
import { roleOf, auditionFor } from '../casting'
import { request } from './api'
import { Icon } from './Icons'
import { Track } from './Track'
import type { Translate } from './language'
import './casting.css'

export function Portrait({ member, name, hero = false }: { member?: CastMember; name: string; hero?: boolean }) {
  const path = member?.portrait
  const [url, setUrl] = useState('')
  useEffect(() => {
    setUrl('')
    if (!path) return
    let src = ''
    const control = new AbortController()
    request('portrait?' + new URLSearchParams({ role: name, path }), undefined, control.signal)
      .then((res) => res.blob())
      .then((blob) => {
        if (control.signal.aborted) return
        src = URL.createObjectURL(blob)
        setUrl(src)
      })
      .catch(() => {})
    return () => {
      control.abort()
      if (src) URL.revokeObjectURL(src)
    }
  }, [name, path])
  const content = url ? (
    <img src={url} alt="" onError={() => setUrl('')} />
  ) : (
    <span className="initial">{Array.from(name)[0] || '?'}</span>
  )
  return hero ? (
    <div className="art" aria-hidden="true">
      <div className="halo" />
      {content}
    </div>
  ) : (
    <span className={'avatar tint' + ((name.codePointAt(0) ?? 0) % 3)} aria-hidden="true">
      {content}
    </span>
  )
}

interface Props {
  state: StudioState
  line: Line
  step: ReactNode
  voices: Voice[]
  t: Translate
  busy: boolean
  load: () => void
  loading: boolean
  loadFailed: boolean
  design: () => void
  assign: (voice: Voice | null) => void
  audition: (voice: Voice) => void
  roundKey?: string
  compare: () => void
  favorite: (voice: Voice, enabled: boolean) => void
  keep: (sample: Take) => void
  dirty: boolean
  desk: () => void
  auto?: string
}

export function VoiceInput({
  t,
  apply,
  busy,
  label,
}: {
  t: Translate
  apply: (id: string) => void
  busy: boolean
  label?: string
}) {
  const [raw, change] = useState('')
  return (
    <form
      className="voiceInput"
      onSubmit={(e) => {
        e.preventDefault()
        if (raw.trim()) apply(raw.trim())
      }}
    >
      <input
        id="voice-id"
        maxLength={256}
        placeholder={t('voiceId')}
        aria-label={t('voiceId')}
        value={raw}
        disabled={busy}
        onChange={(e) => change(e.target.value)}
      />
      <button className="outline" disabled={busy || !raw.trim()}>
        {label ?? t('applyId')}
      </button>
    </form>
  )
}

// A paid preview can outlive the design dialog. Keep drafts and earlier
// readings accessible even when they do not match a current candidate.
function AuditionHistory({ line, t, keep, busy, dirty }: Pick<Props, 'line' | 't' | 'keep' | 'busy' | 'dirty'>) {
  const [open, toggle] = useState(false)
  const [limit, setLimit] = useState(6)
  const shown = new Set<string>()
  const recorded = new Set(line.takes.map((t) => t.path))
  const earlier = line.auditions
    .slice()
    .reverse()
    .filter((sample) => {
      if (sample.voiceId && sample.text === line.text && !shown.has(sample.voiceId)) {
        shown.add(sample.voiceId)
        return false
      }
      return !recorded.has(sample.path)
    })
  if (!earlier.length) return null
  return (
    <section className="history">
      <button className="link" aria-expanded={open} onClick={() => toggle(!open)}>
        <Icon name={open ? 'down' : 'next'} />
        {t('priorSamples')} · {earlier.length}
      </button>
      {open && (
        <div className="takes">
          {earlier.slice(0, limit).map((sample) => (
            <div key={sample.path}>
              <div className="record" data-tone="1">
                <Track id={line.id} path={sample.path} t={t} track="b" title={sample.label}>
                  <div className="trackName" title={sample.label}>
                    <b>{sample.label}</b>
                  </div>
                </Track>
                {!dirty && sample.text === line.text && (
                  <button className="use" disabled={busy} onClick={() => keep(sample)}>
                    {t('keepSample')}
                  </button>
                )}
              </div>
              <span className="prior">{sample.text}</span>
            </div>
          ))}
          {earlier.length > limit && (
            <button className="link" onClick={() => setLimit(limit + 6)}>
              {t('showMore')}
            </button>
          )}
        </div>
      )}
    </section>
  )
}
export function Casting({
  state,
  line,
  t,
  step,
  voices,
  busy,
  load,
  design,
  loading,
  loadFailed,
  assign,
  audition,
  roundKey,
  compare,
  favorite,
  keep,
  dirty,
  desk,
  auto,
}: Props) {
  const role = roleOf(line)
  const member = state.cast.find((c) => c.role === role)
  const [query, setQuery] = useState('')
  const { root, pair, stop, listenAll, error, against, hashes, ready, played } = useCompare()
  const favorites = new Set(member?.favorites?.map((v) => v.id))
  const prior = new Set(member?.used?.map((v) => v.id))
  const collection = useCollection(
    (line.rounds ?? []).filter((r) => r.mode === 'voices'),
    !!(prior.size || favorites.size),
    roundKey,
  )
  const { rounds, round, group, stars, limit, more } = collection
  const clips = new Map([...line.takes, ...line.auditions].map((t) => [t.path, t]))
  const roundItems = new Map<string, Take>()
  for (const path of round?.paths ?? []) {
    const clip = clips.get(path)
    if (clip?.voiceId) roundItems.set(clip.voiceId, clip)
  }
  const sampleOf = (v: Voice) => roundItems.get(v.id) ?? auditionFor(line, v.id)
  const byId = new Map(voices.map((v) => [v.id, v]))
  const labelCount = new Map<string, number>()
  for (const v of voices) labelCount.set(v.label, (labelCount.get(v.label) ?? 0) + 1)
  const current = member?.voiceId ? byId.get(member.voiceId) : undefined
  const canCompare = voices.filter((v) => !v.id.startsWith('local:') || auditionFor(line, v.id)).length >= 3
  const search = query.toLowerCase().trim()
  const matches = (v: Voice) => (!stars || favorites.has(v.id)) && (v.id + ' ' + v.label).toLowerCase().includes(search)
  const matching = (
    round ? [...roundItems.keys()].map((id) => byId.get(id)).filter((v): v is Voice => !!v) : voices
  ).filter((v) => v !== current && matches(v) && (group !== 'saved' || favorites.has(v.id) || prior.has(v.id)))
  const visible = matching.slice(0, limit)
  if (current && matches(current)) visible.unshift(current)
  const paths = (
    round
      ? [...roundItems.keys()].map((id) => visible.find((v) => v.id === id)).filter((v): v is Voice => !!v)
      : visible
  )
    .map((v) => sampleOf(v)?.path)
    .filter((p): p is string => !!p)
  const swap = against(current && visible.includes(current) ? sampleOf(current)?.path : undefined, paths)
  function changeView() {
    stop()
    root.current?.querySelectorAll('audio').forEach((a) => a.pause())
    setQuery('')
  }
  return (
    <div className="casting">
      <section className={'hero tone' + ((role.codePointAt(0) ?? 0) % 3)}>
        <Portrait key={role} member={member} name={role} hero />
        <div className="heroInner">
          <div className="line heroName">
            <h1>{role}</h1>
            <span className={'status' + (current ? ' ready' : '')} role="status">
              {current && <Icon name="sound" />}
              <span>{current?.label || t('noDefault')}</span>
            </span>
          </div>
          <div className="line promptHead">
            <b>{t('auditionLine')}</b>
            {step}
          </div>
          {line.text.trim() ? (
            <p className="quote">{line.text}</p>
          ) : (
            <button className="link" disabled={busy} onClick={desk}>
              {t('noTranslation')}
              <Icon name="next" />
            </button>
          )}
        </div>
      </section>
      <section className="audition" ref={root}>
        <div className="sectionHead line">
          <h2>{t('voiceOptions')}</h2>
          {!loadFailed && (
            <button
              className="icon load"
              title={t('voices')}
              aria-label={t('voices')}
              disabled={busy || loading}
              onClick={load}
            >
              <Icon name="reload" />
            </button>
          )}
          <div className="tools">
            {paths.length > 1 && (
              <button
                className="link compare"
                disabled={!pair && !paths.every((p) => hashes.get(p))}
                onClick={() => listenAll(paths)}
              >
                <Icon name="headphones" />
                {t(pair ? 'stop' : 'listenAll')} · {paths.length}
              </button>
            )}
            {canCompare && (
              <button className="outline voiceRound" disabled={busy || dirty || !line.text.trim()} onClick={compare}>
                <Icon name="layers" />
                {t('tryVoices')}
              </button>
            )}
            {state.designSupported && (
              <button className="primary sculpt" disabled={busy || dirty} onClick={design}>
                <Icon name="spark" />
                {t('design')}
              </button>
            )}
          </div>
        </div>
        {dirty && <small>{t('saveRound')}</small>}
        {loading && <p role="status">{t('loadingVoices')}</p>}
        {!loading && loadFailed && (
          <p role="alert" className="line">
            {t('voiceLoadFailed')}
            <button className="link" disabled={busy} onClick={load}>
              {t('voices')}
            </button>
          </p>
        )}
        {error && <p role="alert">{t('badAudio')}</p>}
        {(rounds.length > 0 || !!prior.size || !!favorites.size || stars || group === 'saved' || swap) && (
          <CompareBar casting t={t} against={swap} collection={collection} stop={changeView} />
        )}
        {!round && (query || voices.length > 6) && (
          <input
            type="search"
            className="query voiceFilter"
            value={query}
            aria-label={t('filterVoices')}
            placeholder={t('filterVoices')}
            onChange={(e) => {
              stop()
              setQuery(e.target.value)
              more(6)
            }}
          />
        )}
        <div className="takes">
          {!visible.length && !loading && !loadFailed && (
            <p className="callout">{t(query ? 'noMatch' : voices.length ? 'savedEmpty' : 'noVoices')}</p>
          )}
          {visible.map((v, i) => {
            const sample = sampleOf(v)
            const assigned = current === v
            const local = v.id.startsWith('local:')
            const hint =
              labelCount.get(v.label)! > 1
                ? v.id
                : !assigned && prior.has(v.id)
                  ? t('usedBefore')
                  : local
                    ? t('localOnly')
                    : ''
            const meta = (
              <div className="trackName" title={v.label}>
                <b>{v.label}</b>
                {hint && <span title={hint}>{hint}</span>}
              </div>
            )
            return (
              <div className={'record candidate' + (assigned ? ' focused' : '')} key={v.id} data-tone={i % 3}>
                {sample ? (
                  <Track
                    key={sample.path}
                    id={line.id}
                    path={sample.path}
                    track="b"
                    title={v.label}
                    t={t}
                    onInteract={stop}
                    onReady={ready(sample.path)}
                    autoplay={auto === sample.path && !played.current.has(auto)}
                  >
                    {meta}
                  </Track>
                ) : (
                  <>
                    <span className="roundPlay">
                      <Icon name="sound" />
                    </span>
                    {meta}
                    {local ? (
                      <small className="muted auditionButton">{t('noSample')}</small>
                    ) : (
                      <button
                        className="link auditionButton"
                        aria-label={t('preview') + ' · ' + v.label}
                        disabled={busy || dirty || !line.text.trim()}
                        onClick={() => audition(v)}
                      >
                        {t('preview')}
                      </button>
                    )}
                  </>
                )}
                <Star
                  disabled={busy}
                  t={t}
                  label={v.label}
                  on={favorites.has(v.id)}
                  toggle={() => favorite(v, !favorites.has(v.id))}
                />
                {assigned ? (
                  <span className="bound">
                    <Icon name="check" />
                    {t('assigned')}
                  </span>
                ) : (
                  <button
                    className="use assign"
                    aria-label={t('assign') + ' · ' + v.label}
                    disabled={busy}
                    onClick={() => {
                      stop()
                      assign(v)
                    }}
                  >
                    {t('assign')}
                  </button>
                )}
              </div>
            )
          })}
        </div>
        {round && [...roundItems.values()].some((t) => t.text !== line.text) && (
          <p className="prior">
            {t('otherText')} · {[...roundItems.values()][0]?.text}
          </p>
        )}
        <AuditionHistory key={line.id} {...{ line, t, keep, busy, dirty }} />
        <div className="minorActions">
          {matching.length > limit && (
            <button className="link" onClick={() => more(limit + 6)}>
              {t('showMore')}
            </button>
          )}
          <details className="manualVoice">
            <summary>{t('advanced')}</summary>
            <div className="row">
              <label htmlFor="voice-id">{t('enterId')}</label>
              {current && (
                <button className="link" disabled={busy} onClick={() => assign(null)}>
                  {t('clearVoice')}
                </button>
              )}
            </div>
            <VoiceInput
              busy={busy}
              t={t}
              label={t('assign')}
              apply={(id) => assign(byId.get(id) ?? { id, label: id })}
            />
          </details>
        </div>
        <div className="commit">
          <span className="muted">{t('keepOld')}</span>
          <button className="outline into" disabled={busy} onClick={desk}>
            {t('into')}
            <Icon name="next" />
          </button>
        </div>
      </section>
    </div>
  )
}
