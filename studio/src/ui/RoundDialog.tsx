import { useRef, useState } from 'react'
import type { Line, StudioState, Voice, Round } from '../types'
import { auditionFor, speeds } from '../casting'
import { post } from './api'
import type { Translate } from './language'
import { Icon } from './Icons'

export interface RoundSetup {
  mode: Round['mode']
  line: Line
  voice?: Voice
  voices: Voice[]
  revision: string
  connection?: number
  origin: string | null
  workspace?: string
}
export function RoundDialog({
  plan,
  state,
  t,
  close,
  lock,
  finish,
  connect,
  changeVoice,
}: {
  plan: RoundSetup
  state: StudioState
  t: Translate
  close: () => void
  lock: (v: boolean) => void
  finish: (key?: string) => Promise<void>
  connect: () => void
  changeVoice: () => void
}) {
  const [requestId] = useState(() => crypto.randomUUID())
  const [query, search] = useState('')
  const { line, mode, voice } = plan
  const casting = mode === 'voices'
  const needsVoice = !casting && (!voice || voice.id.startsWith('local:'))
  const latest = line.rounds?.filter((r) => r.mode === 'takes').at(-1)
  const options = plan.voices.filter((v) => !!auditionFor(line, v.id) || (!!plan.origin && !v.id.startsWith('local:')))
  const [selected, set] = useState(() => options.slice(0, 3))
  const [count, resize] = useState(3)
  const [vary, change] = useState(true)
  const [running, run] = useState(false),
    [stopping, stop] = useState(false)
  const [error, fail] = useState('')
  const started = useRef(false)
  const reused = casting ? selected.filter((v) => auditionFor(line, v.id)).length : 0
  const total = casting ? selected.length : count
  const paid = total - reused
  const changed = !started.current && (plan.revision !== state.revision || plan.connection !== state.connection)
  const previous = new Set(line.rounds?.map((r) => r.key))
  const current = state.lines
    .find((l) => l.id === line.id)
    ?.rounds?.find((r) => r.mode === mode && !previous.has(r.key))
  const visible = options.filter((v) => (v.label + ' ' + v.id).toLowerCase().includes(query.trim().toLowerCase()))
  async function submit() {
    if (started.current || changed || total < 3 || total > 5) return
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
        ...(casting ? { voices: selected } : { count, vary }),
      })
      await finish(result.round.paths.length ? result.round.key : undefined)
    } catch (e) {
      fail(String(e))
    } finally {
      run(false)
      lock(false)
    }
  }
  if (needsVoice)
    return (
      <section className="roundDialog">
        <h2>{t('moreTakes')}</h2>
        <div className="roundScript">
          <b>
            {line.role || line.id} · {voice?.label}
          </b>
          {line.text}
        </div>
        <p>{t('needWorkspaceVoice')}</p>
        <div className="tools">
          <button className="outline" onClick={close}>
            {t('close')}
          </button>
          {latest && (
            <button className="outline reviewRound" onClick={() => finish(latest.key)}>
              {t('roundGroup')} · {latest.paths.length}
            </button>
          )}
          <button className="primary" onClick={plan.origin ? changeVoice : connect}>
            {t(plan.origin ? 'changeVoice' : 'signIn')}
          </button>
        </div>
      </section>
    )
  return (
    <section className="roundDialog" aria-busy={running}>
      <div>
        <h2>{t(casting ? 'tryVoices' : 'moreTakes')}</h2>
        <small>{plan.origin ? plan.origin + ' · ' + plan.workspace : t('offline')}</small>
      </div>
      <div className="roundScript">
        <b>{line.role || line.id}</b>
        {line.text}
      </div>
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
          <>
            <b>
              {voice?.label} · {voice?.id}
            </b>
            <div className="row">
              <strong>{t('takeCount')}</strong>
              <div className="tools">
                {[3, 4, 5].map((n) => (
                  <button className="takeCount" key={n} aria-pressed={n === count} onClick={() => resize(n)}>
                    {n}
                  </button>
                ))}
              </div>
            </div>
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
          </>
        ))}
      <div className="roundCost">
        <b>
          {t('newSample')} · {paid}　{t('reuse')} · {reused}
        </b>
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
          {error || t('batchChanged')} {error && t('roundFailed')}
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
            {!started.current &&
              (!plan.origin && (!casting || options.length < 3) ? (
                <button className="primary" onClick={connect}>
                  {t('signIn')}
                </button>
              ) : (
                <button className="primary confirmRound" disabled={changed || total < 3 || total > 5} onClick={submit}>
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
