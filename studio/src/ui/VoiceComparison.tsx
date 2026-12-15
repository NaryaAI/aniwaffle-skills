import { useRef, useState } from 'react'
import type { Line, StudioState, Voice, Round } from '../types'
import { auditionFor } from '../casting'
import { post } from './api'
import type { Translate } from './language'
import { Icon } from './Icons'

export interface RoundSetup {
  mode: 'voices'
  line: Line
  revision: string
  connection?: number
  origin: string | null
  workspace?: string
}
export function VoiceComparison({
  plan,
  activeId,
  catalog,
  state,
  t,
  close,
  lock,
  finish,
}: {
  plan: RoundSetup
  activeId?: string
  catalog: Voice[]
  state: StudioState
  t: Translate
  close: () => void
  lock: (v: boolean) => void
  finish: (key?: string) => Promise<void>
}) {
  const [requestId] = useState(() => crypto.randomUUID())
  const [query, search] = useState('')
  const { line, mode } = plan

  const options = catalog.filter((v) => !!auditionFor(line, v.id) || !!v.source)
  const [selected, set] = useState<Voice[]>([])
  const [running, run] = useState(false),
    [stopping, stop] = useState(false)
  const [error, fail] = useState('')
  const started = useRef(false)
  const reused = selected.filter((v) => auditionFor(line, v.id)).length
  const total = selected.length
  const paid = total - reused
  const valid = total >= 3 && total <= 5
  const changed =
    !started.current &&
    (activeId !== line.id || plan.revision !== state.revision || plan.connection !== state.connection)
  const previous = new Set(line.rounds?.map((r) => r.key))
  const current = state.lines
    .find((l) => l.id === line.id)
    ?.rounds?.find((r) => r.mode === mode && !previous.has(r.key))
  const visible = options.filter((v) => (v.label + ' ' + v.id).toLowerCase().includes(query.trim().toLowerCase()))
  async function submit() {
    if (started.current || changed || !valid) return
    started.current = true
    run(true)
    lock(true)
    try {
      const result = await post<{ round: Round }>('round', {
        mode,
        requestId,
        id: line.id,
        revision: plan.revision,
        connection: plan.connection,
        confirm: true,
        voices: selected,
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
        <h2>{t('tryVoices')}</h2>
      </div>{' '}
      <div className="roundScript">
        <b>{line.role || line.id}</b>
        {line.text}
      </div>
      {!started.current && (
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
                    <b>{v.label}</b> · {t(v.source ?? 'archivedVoice')}
                  </span>
                  <small>{t(auditionFor(line, v.id) ? 'reuse' : 'newSample')}</small>
                </label>
              )
            })}
          </div>
          {query && <small>{selected.map((v) => v.label + ' (' + v.id + ')').join(' · ')}</small>}
          {options.length < 3 && <p>{t('needVoices')}</p>}
        </>
      )}
      <div className="roundCost">
        <b>{t('newSample') + ' · ' + paid + '　' + t('reuse') + ' · ' + reused}</b>
        {plan.origin && <small title={plan.origin}>{plan.workspace || plan.origin}</small>}
        <small>{paid ? Array.from(line.text).length * paid + ' ' + t('estimate') : t('noCharge')}</small>
      </div>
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
        ) : (
          <>
            <button className="outline" onClick={() => (error ? finish(current?.key) : close())}>
              {t('close')}
            </button>
            {!started.current && (
              <button className="primary confirmRound" disabled={changed || !valid} onClick={submit}>
                <Icon name="headphones" />
                {paid ? t('beginRound') : t('compareRound')} · {total}
              </button>
            )}
          </>
        )}
      </div>
    </section>
  )
}
