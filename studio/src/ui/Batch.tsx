import { useRef, useState } from 'react'
import type { Line, Voice } from '../types'
import { post } from './api'
import type { Translate } from './language'
import { Icon } from './Icons'

export interface Plan {
  role: string
  origin: string
  connection?: number
  voice: Voice
  revision: string
  lines: Line[]
}

// Freeze what the creator reviewed. Never rebuild the queue from live polling
// or retry an interrupted paid operation. One request at a time permits stopping.
export function Batch({
  plan,
  t,
  connection,
  revision,
  sync,
  close,
  lock,
}: {
  plan: Plan
  t: Translate
  connection?: number
  revision: string
  sync: () => Promise<void>
  close: () => void
  lock: (b: boolean) => void
}) {
  const stop = useRef(false)
  const [started, setStarted] = useState(false),
    [running, run] = useState(false)
  const [count, done] = useState(0),
    [error, fail] = useState('')
  const changed = !started && (revision !== plan.revision || connection !== plan.connection)
  async function start() {
    if (started || changed) return
    setStarted(true)
    run(true)
    lock(true)
    let version = plan.revision
    try {
      for (const line of plan.lines) {
        if (stop.current) break
        const response = await post<{ revision: string }>('generate', {
          id: line.id,
          revision: version,
          connection: plan.connection,
          voiceId: plan.voice.id,
          label: plan.voice.label,
          text: line.text,
          batchRole: plan.role,
          confirm: true,
        })
        version = response.revision
        done((n) => n + 1)
      }
    } catch (e) {
      fail(String(e))
    } finally {
      await sync()
      lock(false)
      run(false)
    }
  }
  return (
    <>
      <h2>
        {t('batch')} · {plan.role}
      </h2>
      <b>
        {plan.voice.label} · {plan.lines.length} {t(plan.lines.length === 1 ? 'oneLine' : 'lines')}
      </b>
      <small>
        {plan.origin} · {plan.voice.id}
      </small>
      {!started && (
        <>
          <p>{t('batchInfo')}</p>
          <div className="queue">
            {plan.lines.map((l) => (
              <div className="reviewLine" key={l.id}>
                <b>{l.scene || l.id}</b>
                <span>{l.text}</span>
              </div>
            ))}
          </div>
          <p>{t('cost')}</p>
        </>
      )}
      {started && (
        <p role="status">
          {t('batchDone')} · {count} / {plan.lines.length}
        </p>
      )}
      {(error || changed) && <p role="alert">{error || t('batchChanged')}</p>}
      <div className="tools">
        {running ? (
          <button
            className="outline"
            onClick={() => {
              stop.current = true
            }}
          >
            {t('stopAfter')}
          </button>
        ) : (
          <button className="outline" onClick={close}>
            {t('close')}
          </button>
        )}
        {!started && (
          <button className="primary confirmBatch" disabled={changed} onClick={start}>
            <Icon name="sound" />
            {t('generate')} · {plan.lines.length}
          </button>
        )}
      </div>
    </>
  )
}
