import { soundStatus } from './library'
import { useEffect, useState, type ReactNode } from 'react'
import type { CastMember, Line, Voice, StudioState, Take } from '../types'
import { CompareBar, Star, useCollection, useCompare } from './Compare'
import { roleOf, auditionFor } from '../casting'
import { request } from './api'
import { Icon } from './Icons'
import { Track } from './Track'
import type { Translate } from './language'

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
  setup: () => void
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

export function VoiceInput({ t, apply, busy }: { t: Translate; apply: (id: string) => void; busy: boolean }) {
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
        {t('applyId')}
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
  setup,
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
  const [candidate, setCandidate] = useState('')
  const [query, setQuery] = useState('')
  const [manual, showManual] = useState(false)
  const { root, pair, stop, listenAll, error, against, hashes, ready, played } = useCompare()
  const favorites = new Set(member?.favorites?.map((v) => v.id))
  const prior = new Set(member?.used?.map((v) => v.id))
  const collection = useCollection(
    (line.rounds ?? []).filter((r) => r.mode === 'voices'),
    !!(member?.voiceId || prior.size || favorites.size),
    roundKey,
  )
  const { round, group, stars, limit, more } = collection
  const clips = new Map([...line.takes, ...line.auditions].map((t) => [t.path, t]))
  const roundItems = new Map<string, Take>()
  for (const path of round?.paths ?? []) {
    const clip = clips.get(path)
    if (clip?.voiceId) roundItems.set(clip.voiceId, clip)
  }
  const sampleOf = (v: Voice) => roundItems.get(v.id) ?? auditionFor(line, v.id)
  const byId = new Map(voices.map((v) => [v.id, v]))
  const current = member?.voiceId ? byId.get(member.voiceId) : undefined
  const matching = (
    round ? [...roundItems.keys()].map((id) => byId.get(id)).filter((v): v is Voice => !!v) : voices
  ).filter(
    (v) =>
      v !== current &&
      (!stars || favorites.has(v.id)) &&
      (group !== 'saved' || favorites.has(v.id) || prior.has(v.id)) &&
      (v.id + ' ' + v.label).toLowerCase().includes(query.toLowerCase().trim()),
  )
  const visible = matching.slice(0, limit)
  if (current) visible.unshift(current)
  const active = visible.find((v) => v.id === candidate) ?? visible[0]
  const assigned = active && active.id === member?.voiceId
  const paths = (
    round
      ? [...roundItems.keys()].map((id) => visible.find((v) => v.id === id)).filter((v): v is Voice => !!v)
      : visible
  )
    .filter((v) => !stars || favorites.has(v.id))
    .map((v) => sampleOf(v)?.path)
    .filter((p): p is string => !!p)
  function changeView() {
    stop()
    root.current?.querySelectorAll('audio').forEach((a) => a.pause())
    setCandidate('')
    setQuery('')
  }
  return (
    <div className="casting">
      <section className={'hero tone' + ((role.codePointAt(0) ?? 0) % 3)}>
        <Portrait key={role} member={member} name={role} hero />
        <div className="heroInner">
          <div className="line heroName">
            <h1>{role}</h1>
            <span className={'status' + (member?.voiceId ? ' ready' : '')}>
              {member?.voiceId && <Icon name="sound" />}
              {member?.voiceId ? member.label || member.voiceId : t(soundStatus([line]))}
            </span>
          </div>
          <div className="line promptHead">
            <b>{t('auditionLine')}</b>
            {step}
          </div>
          <p className="quote">{line.text || line.scene || line.id}</p>
        </div>
      </section>
      <section className="audition" ref={root}>
        <div className="sectionHead line">
          <h2>{t('voiceOptions')}</h2>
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
            <button className="link load" disabled={busy} onClick={state.origin ? load : setup}>
              <Icon name="reload" />
              {t('voices')}
            </button>
            <button className="outline sculpt" disabled={busy} onClick={design}>
              <Icon name="spark" />
              {t('design')}
            </button>
            <button className="primary voiceRound" disabled={busy || dirty || !line.text.trim()} onClick={compare}>
              <Icon name="layers" />
              {t('tryVoices')}
            </button>
          </div>
        </div>
        {dirty && <small>{t('saveRound')}</small>}
        {error && <p role="alert">{t('badAudio')}</p>}
        <CompareBar
          casting
          t={t}
          against={against(current && sampleOf(current)?.path, paths)}
          collection={collection}
          stop={changeView}
        />
        {!round && voices.length > 6 && (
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
          {!visible.length && (
            <p className="callout">{t(query ? 'filterEmpty' : voices.length ? 'savedEmpty' : 'noSamples')}</p>
          )}
          {visible.map((v, i) => {
            const sample = sampleOf(v)
            const meta = (
              <div className="trackName" title={v.label + ' · ' + v.id}>
                <b>
                  {v.label}
                  {v.id === member?.voiceId && <small className="bound">{t('assigned')}</small>}
                </b>
                <span>
                  {v !== current && prior.has(v.id)
                    ? t('usedBefore')
                    : v.id.startsWith('local:')
                      ? t('localOnly')
                      : v.label === v.id
                        ? t('actor')
                        : v.id}
                </span>
              </div>
            )
            return (
              <div
                className={'record candidate' + (active?.id === v.id ? ' focused' : '')}
                key={v.id}
                data-tone={i % 3}
                onClick={(e) => {
                  if (!(e.target as HTMLElement).closest('button,input,a')) setCandidate(v.id)
                }}
              >
                {sample ? (
                  <Track
                    key={sample.path}
                    id={line.id}
                    path={sample.path}
                    track="b"
                    title={v.label}
                    t={t}
                    onInteract={stop}
                    onStart={() => setCandidate(v.id)}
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
                    <button
                      className="link auditionButton"
                      onClick={() => {
                        setCandidate(v.id)
                        state.origin ? audition(v) : setup()
                      }}
                      disabled={busy || !line.text.trim() || v.id.startsWith('local:')}
                    >
                      {v.id.startsWith('local:') ? t('noSample') : t('preview')}
                    </button>
                  </>
                )}
                <Star
                  disabled={busy}
                  t={t}
                  label={v.label}
                  on={favorites.has(v.id)}
                  toggle={() => favorite(v, !favorites.has(v.id))}
                />
                <button
                  className="radio"
                  aria-pressed={active?.id === v.id}
                  aria-label={t('choose') + ' ' + v.label}
                  onClick={() => setCandidate(v.id)}
                >
                  {active?.id === v.id && <Icon name="check" />}
                </button>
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
          <button className="link" aria-expanded={manual} disabled={busy} onClick={() => showManual(!manual)}>
            <Icon name="plus" />
            {t('enterId')}
          </button>
          {member?.voiceId && (
            <button
              className="link"
              disabled={busy}
              onClick={() => {
                setCandidate('')
                assign(null)
              }}
            >
              {t('clearVoice')}
            </button>
          )}
        </div>
        {manual && (
          <VoiceInput
            busy={busy}
            t={t}
            apply={(id) => {
              setCandidate(id)
              setQuery('')
              showManual(false)
              assign({ id, label: voices.find((v) => v.id === id)?.label ?? id })
            }}
          />
        )}
        <div className="commit">
          <span className="muted">{t(assigned ? 'assignedHint' : 'keepOld')}</span>
          {assigned || !active ? (
            <button className="primary into" disabled={busy} onClick={desk}>
              {t('into')}
              <Icon name="next" />
            </button>
          ) : (
            <button
              className="primary assign"
              disabled={busy}
              onClick={() => {
                stop()
                assign(active)
              }}
            >
              <Icon name="check" />
              {t('assign')}
            </button>
          )}
        </div>
      </section>
    </div>
  )
}
