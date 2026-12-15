import { useRef, useState } from 'react'
import type { Line, StudioState, Voice, Round, Take } from '../types'
import { auditionFor, speeds } from '../casting'
import { post } from './api'
import type { Translate } from './language'
import { VoiceInput } from './Casting'
import { Icon } from './Icons'
import { Track } from './Track'

export interface RoundSetup {
  mode: Round['mode']
  line: Line
  voice?: Voice
  revision: string
  connection?: number
  origin: string | null
  workspace?: string
}
export function RoundDialog({
  plan,
  activeId,
  catalog,
  state,
  t,
  close,
  lock,
  finish,
  connect,
  onTake,
  reload,
  importAudio,
  design,
}: {
  plan: RoundSetup
  activeId?: string
  catalog: Voice[]
  state: StudioState
  t: Translate
  close: () => void
  lock: (v: boolean) => void
  finish: (key?: string) => Promise<void>
  connect: () => void
  onTake: (take: Take) => Promise<void>
  reload: () => Promise<Voice[]>
  importAudio: () => void
  design: () => void
}) {
  const [requestId] = useState(() => crypto.randomUUID())
  const [query, search] = useState('')
  const { line, mode } = plan
  const casting = mode === 'voices'
  const [manualVoices, setManualVoices] = useState<Voice[]>([])
  const options = [...manualVoices.filter((v) => !catalog.some((row) => row.id === v.id)), ...catalog].filter(
    (v) => (casting && !!auditionFor(line, v.id)) || (!!plan.origin && !v.id.startsWith('local:')),
  )
  const [selected, set] = useState(() => options.slice(0, 3))
  const [voice, pick] = useState<Voice | undefined>(() =>
    plan.voice && !plan.voice.id.startsWith('local:') ? plan.voice : undefined,
  )
  const [manual, enterID] = useState(false)
  const [refreshing, loading] = useState(false)
  const [catalogError, refreshError] = useState('')
  const [count, resize] = useState(1)
  const [vary, change] = useState(true)
  const [running, run] = useState(false),
    [stopping, stop] = useState(false)
  const [error, fail] = useState('')
  const started = useRef(false)
  const reused = casting ? selected.filter((v) => auditionFor(line, v.id)).length : 0
  const total = casting ? selected.length : count
  const paid = total - reused
  const single = !casting && count === 1
  const needsLogin = !plan.origin && (!casting || options.length < 3)
  const available = line.auditions.filter(
    (a) => a.text === line.text && !line.takes.some((take) => take.path === a.path),
  )
  const title = casting ? 'tryVoices' : line.path || line.takes.length ? 'redub' : 'addVoice'
  const valid = casting ? total >= 3 && total <= 5 : !!voice && !!plan.origin
  const favorites = state.cast.find((m) => m.role === line.role.trim())?.favorites ?? []
  const rank = (v: Voice) => (v.id === plan.voice?.id ? 0 : favorites.some((f) => f.id === v.id) ? 1 : 2)
  const changed =
    !started.current &&
    (activeId !== line.id || plan.revision !== state.revision || plan.connection !== state.connection)
  const previous = new Set(line.rounds?.map((r) => r.key))
  const current = state.lines
    .find((l) => l.id === line.id)
    ?.rounds?.find((r) => r.mode === mode && !previous.has(r.key))
  const visible = options.filter((v) => (v.label + ' ' + v.id).toLowerCase().includes(query.trim().toLowerCase()))
  async function refresh() {
    loading(true)
    refreshError('')
    try {
      await reload()
    } catch (e) {
      refreshError(String(e))
    } finally {
      loading(false)
    }
  }
  async function reuse(sample: Take) {
    if (started.current || changed) return
    started.current = true
    lock(true)
    run(true)
    try {
      const result = await post<{ take: Take }>('keep', { id: line.id, revision: plan.revision, path: sample.path })
      await onTake(result.take)
    } catch (e) {
      fail(String(e))
    } finally {
      run(false)
      lock(false)
    }
  }
  async function submit() {
    if (started.current || changed || !valid || refreshing) return
    started.current = true
    run(true)
    lock(true)
    try {
      if (single && voice) {
        const { take } = await post<{ take: Take }>('generate', {
          id: line.id,
          revision: plan.revision,
          connection: plan.connection,
          text: line.text,
          voiceId: voice.id,
          label: voice.label,
          confirm: true,
        })
        await onTake(take)
        return
      }
      const result = await post<{ round: Round }>('round', {
        mode,
        requestId,
        id: line.id,
        revision: plan.revision,
        connection: plan.connection,
        confirm: true,
        ...(casting ? { voices: selected } : { voice, count, vary }),
      })
      await finish(result.round.paths.length ? result.round.key : undefined)
    } catch (e) {
      fail(String(e))
    } finally {
      run(false)
      lock(false)
    }
  }
  return (
    <section className="roundDialog" aria-busy={running}>
      <div className="roundHeading">
        <h2>{t(title)}</h2>
        {!casting && <small>{t('once')}</small>}
      </div>
      <div className="roundScript">
        <b>{line.role || line.id}</b>
        {line.text}
      </div>
      {!casting && !plan.origin && !started.current && (
        <>
          {available.length > 0 && (
            <>
              <strong>{t('localSamples')}</strong>
              <div className="queue">
                {available.map((a) => (
                  <div className="clip localSample" key={a.path}>
                    <Track id={line.id} path={a.path} track="b" t={t} title={a.label}>
                      <b title={a.label}>{a.label}</b>
                    </Track>
                    <button className="outline reuseSample" disabled={changed} onClick={() => reuse(a)}>
                      {t('addTake')}
                    </button>
                  </div>
                ))}
              </div>
            </>
          )}
          <p>{t('setupNote')}</p>
          <button className="outline" disabled={changed} onClick={importAudio}>
            <Icon name="upload" />
            {t('import')}
          </button>
        </>
      )}
      {!started.current &&
        (casting ? (
          <>
            <div className="row">
              <strong>{t('pickVoices')}</strong>
              <span>{total} / 5</span>
            </div>
            {options.length > 6 && (
              <input
                type="search"
                aria-label={t('filterVoices')}
                placeholder={t('filterVoices')}
                value={query}
                onChange={(e) => search(e.target.value)}
              />
            )}
            <div className="queue">
              {visible.map((v) => {
                const on = selected.some((row) => row.id === v.id)
                return (
                  <label className="roundOption" key={v.id}>
                    <input
                      type="checkbox"
                      checked={on}
                      disabled={!on && total >= 5}
                      onChange={() => set(on ? selected.filter((row) => row.id !== v.id) : [...selected, v])}
                    />
                    <span>
                      <b>{v.label}</b>
                      {v.id !== v.label && <small>{v.id}</small>}
                    </span>
                    <small>{t(auditionFor(line, v.id) ? 'reuse' : 'newSample')}</small>
                  </label>
                )
              })}
            </div>
            {query && <small>{selected.map((v) => v.label + ' (' + v.id + ')').join(' · ')}</small>}
            {options.length < 3 && <p>{t('needVoices')}</p>}
          </>
        ) : (
          plan.origin && (
            <>
              <div className="pickHeader">
                <strong>{t('dubVoice')}</strong>
                {state.designSupported && (
                  <button className="link" disabled={changed} onClick={design}>
                    <Icon name="spark" />
                    {t('design')}
                  </button>
                )}
                <button
                  className="icon"
                  onClick={refresh}
                  title={t('voices')}
                  disabled={refreshing}
                  aria-label={t('voices')}
                >
                  <Icon name="reload" />
                </button>
              </div>
              {options.length > 5 && (
                <input
                  type="search"
                  value={query}
                  onChange={(e) => search(e.target.value)}
                  placeholder={t('filterVoices')}
                  aria-label={t('filterVoices')}
                />
              )}
              <div className="voiceChoices" role="radiogroup" aria-label={t('dubVoice')}>
                {visible
                  .sort((a, b) => rank(a) - rank(b))
                  .map((v) => (
                    <label key={v.id} className="voicePick" title={v.id}>
                      <input
                        type="radio"
                        name="dub-voice"
                        value={v.id}
                        checked={v.id === voice?.id}
                        onChange={() => pick(v)}
                      />
                      <span>{v.label}</span>
                      {favorites.some((f) => f.id === v.id) && <Icon name="star" />}
                      {v.id === plan.voice?.id &&
                        (line.voiceId === v.id ||
                          state.cast.some((m) => m.role === line.role && m.voiceId === v.id)) && (
                          <small>{t(line.voiceId ? 'onlyLine' : 'roleDefault')}</small>
                        )}
                    </label>
                  ))}
                {!visible.length && <small>{t(query ? 'noMatch' : 'noVoices')}</small>}
              </div>
              {catalogError && <small role="alert">{catalogError}</small>}
              <button className="link manualID" onClick={() => enterID(!manual)} aria-expanded={manual}>
                {t('enterId')}
              </button>
              {manual && (
                <VoiceInput
                  t={t}
                  busy={refreshing}
                  apply={(id) => {
                    if (id.startsWith('local:')) {
                      refreshError(t('localHint'))
                      return
                    }
                    const found = options.find((v) => v.id === id)
                    const row = found ?? { id, label: id }
                    if (!found) setManualVoices((old) => [row, ...old])
                    pick(row)
                    search('')
                    enterID(false)
                    refreshError('')
                  }}
                />
              )}
              <div className="row countRow">
                <strong>{t('takeCount')}</strong>
                <div className="tools">
                  {[1, 3, 4, 5].map((n) => (
                    <button className="takeCount" key={n} aria-pressed={n === count} onClick={() => resize(n)}>
                      {n}
                    </button>
                  ))}
                </div>
              </div>
              {!single && (
                <label className="roundOption">
                  <input type="checkbox" checked={vary} onChange={(e) => change(e.target.checked)} />
                  <span>
                    <b>{t('varyPace')}</b>
                    <small>
                      {speeds(count, vary)
                        .map((n) => n.toFixed(2) + '×')
                        .join(' · ')}
                    </small>
                  </span>
                </label>
              )}
            </>
          )
        ))}
      {!needsLogin && (
        <div className="roundCost">
          <b>
            {casting
              ? t('newSample') + ' · ' + paid + '　' + t('reuse') + ' · ' + reused
              : voice
                ? voice.label + ' × ' + count
                : t('selectVoice')}
          </b>
          {plan.origin && <small title={plan.origin}>{plan.workspace || plan.origin}</small>}
          <small>{paid ? Array.from(line.text).length * paid + ' ' + t('estimate') : t('noCharge')}</small>
        </div>
      )}
      {running && (
        <div role="status">
          <progress max={total} value={current?.paths.length ?? 0} />
          {t('batchDone')} · {current?.paths.length ?? 0} / {total}
        </div>
      )}
      {(error || changed) && (
        <p role="alert">
          {error || t('batchChanged')} {error && plan.origin && t('roundFailed')}
        </p>
      )}
      <div className="tools">
        {running ? (
          single ? (
            <span role="status">{t('busy')}</span>
          ) : (
            <button
              className="outline stopRound"
              disabled={stopping}
              onClick={async () => {
                stop(true)
                try {
                  await post('stop-round', { requestId })
                } catch (e) {
                  fail(String(e))
                  stop(false)
                }
              }}
            >
              {t(stopping ? 'finishing' : 'stopRound')}
            </button>
          )
        ) : (
          <>
            <button className="outline" onClick={() => (error ? finish(current?.key) : close())}>
              {t('close')}
            </button>
            {!started.current &&
              (needsLogin ? (
                <button className="primary" onClick={connect}>
                  {t('signIn')}
                </button>
              ) : (
                <button className="primary confirmRound" disabled={changed || !valid || refreshing} onClick={submit}>
                  <Icon name="headphones" />
                  {paid ? t('beginRound') : t('compareRound')} · {total}
                </button>
              ))}
          </>
        )}
      </div>
    </section>
  )
}
