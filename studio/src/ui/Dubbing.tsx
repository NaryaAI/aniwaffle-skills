import { useRef, useState } from 'react'
import type { Line, StudioState, Take, Voice, Round } from '../types'
import type { Translate } from './language'
import { post } from './api'
import { Icon } from './Icons'

interface Props {
  state: StudioState
  line: Line
  t: Translate
  catalog: Voice[]
  voice?: Voice
  text: string
  dirty: boolean
  disabled: boolean
  loading: boolean
  loadFailed: boolean
  reload: () => void
  design?: () => void
  chooseVoice: (id: string) => void
  lock: (active: boolean) => void
  save: () => Promise<string>
  finish: (key?: string, take?: Take) => Promise<void>
}

// The user can see the picture and edit right up to confirmation. A change
// to the script, workspace, or chosen voice invalidates the price summary.
export function Dubbing({
  state,
  line,
  t,
  catalog,
  voice,
  text,
  dirty,
  disabled,
  loading,
  loadFailed,
  reload,
  design,
  chooseVoice,
  lock,
  save,
  finish,
}: Props) {
  const [count, resize] = useState(3)
  const [vary, setVary] = useState(true)
  const [review, setReview] = useState('')
  const [running, setRunning] = useState('')
  const [stopping, setStopping] = useState(false)
  const [error, setError] = useState('')
  const submitted = useRef(false)
  const role = state.cast.find((m) => m.role === line.role.trim())
  const available = catalog.filter((v) => !!v.source && !v.id.startsWith('local:'))
  const current = voice && available.find((v) => v.id === voice.id)
  const approval = JSON.stringify([state.connection, state.revision, line.id, text, current?.id, count])
  const confirming = review === approval
  const round = line.rounds?.filter((r) => r.mode === 'takes').at(-1)
  const previous = useRef<string | undefined>(undefined)
  const completed = round && round.key !== previous.current ? round.paths.length : 0
  const canMake = !!current && !!text.trim() && !disabled && !running
  async function generate() {
    if (!canMake || !current || submitted.current) return
    if (!confirming) {
      setError('')
      setReview(approval)
      return
    }
    submitted.current = true
    const requestId = crypto.randomUUID()
    previous.current = round?.key
    setRunning(requestId)
    setReview('')
    lock(true)
    try {
      const revision = dirty ? await save() : state.revision
      const common = { id: line.id, revision, connection: state.connection, confirm: true }
      if (count === 1) {
        const result = await post<{ take: Take }>('generate', {
          ...common,
          voiceId: current.id,
          label: current.label,
          text,
        })
        await finish(undefined, result.take)
      } else {
        const { round } = await post<{ round: Round }>('round', {
          ...common,
          requestId,
          mode: 'takes',
          count,
          vary,
          voice: current,
        })
        await finish(round.paths.length ? round.key : undefined)
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
      await finish()
    } finally {
      setRunning('')
      setStopping(false)
      lock(false)
      submitted.current = false
    }
  }
  const [search, setSearch] = useState<string>()
  const names = new Set(role?.favorites?.map((v) => v.id))
  const choices = available.filter(
    (v) =>
      v.id === current?.id || !search || (v.label + ' ' + v.id).toLowerCase().includes(search.trim().toLowerCase()),
  )
  const label = count + ' ' + t(count === 1 ? 'version' : 'versionsUnit')
  return (
    <div className="console" aria-busy={!!running}>
      <div className="line">
        <label htmlFor="lineVoice">{t('newVoice')}</label>
        {design && (
          <button className="link designVoice" disabled={disabled} onClick={design}>
            <Icon name="spark" />
            {t('design')}
          </button>
        )}
      </div>
      {available.length > 8 && search !== undefined && (
        <input
          className="query"
          autoFocus
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder={t('filterVoices')}
          aria-label={t('filterVoices')}
          onKeyDown={(e) => {
            if (e.key === 'Escape') setSearch(undefined)
          }}
        />
      )}
      <div className="voiceSelector">
        <Icon name="sound" />
        <select
          disabled={disabled || (!available.length && !line.voiceId)}
          value={line.voiceId || ''}
          id="lineVoice"
          onChange={(e) => {
            setSearch(undefined)
            chooseVoice(e.target.value)
          }}
        >
          <option value="">
            {role?.voiceId
              ? (role.label || role.voiceId) +
                ' · ' +
                t(!loading && !available.some((v) => v.id === role.voiceId) ? 'unavailableVoice' : 'roleDefault')
              : loading
                ? t('loadingVoices')
                : loadFailed
                  ? t('voiceLoadFailed')
                  : available.length
                    ? t('selectVoice')
                    : t('noVoices')}
          </option>
          {line.voiceId && !current && (
            <option disabled value={line.voiceId}>
              {loading ? t('loadingVoices') : t('unavailableVoice')}
            </option>
          )}
          {(['builtin', 'workspace'] as const).map((source) => {
            const group = choices
              .filter((v) => v.source === source)
              .sort((a, b) => Number(names.has(b.id)) - Number(names.has(a.id)))
            return group.length ? (
              <optgroup key={source} label={t(source)}>
                {group.map((v) => (
                  <option key={v.id} value={v.id}>
                    {names.has(v.id) ? '★ ' : ''}
                    {v.label}
                  </option>
                ))}
              </optgroup>
            ) : null
          })}
        </select>
        {available.length > 8 && (
          <button
            className="icon"
            disabled={disabled}
            onClick={() => setSearch(search === undefined ? '' : undefined)}
            aria-label={t('filterVoices')}
            title={t('filterVoices')}
          >
            <Icon name={search === undefined ? 'search' : 'close'} />
          </button>
        )}
        {!loading && (loadFailed || !available.length) && (
          <button className="icon" onClick={reload} disabled={disabled} aria-label={t('voices')}>
            <Icon name="reload" />
          </button>
        )}
      </div>
      <div className="line quantity">
        <span>{t('count')}</span>
        <div className="segments" role="group" aria-label={t('takeCount')}>
          {[1, 2, 3, 4, 5].map((n) => (
            <button
              disabled={disabled}
              key={n}
              className="takeCount"
              aria-pressed={n === count}
              onClick={() => {
                resize(n)
                setReview('')
              }}
            >
              {n}
            </button>
          ))}
        </div>
      </div>
      {running ? (
        <div className="renderProgress" role="status">
          <progress max={count} value={completed} />
          <span>
            {completed} / {count}
          </span>
          {count > 1 && (
            <button
              className="link stopRound"
              disabled={stopping}
              onClick={async () => {
                setStopping(true)
                try {
                  await post('stop-round', { requestId: running })
                } catch {
                  setStopping(false)
                  setError(t('roundFailed'))
                }
              }}
            >
              {t(stopping ? 'finishing' : 'stopRound')}
            </button>
          )}
        </div>
      ) : (
        <>
          {confirming && (
            <div className="costCheck">
              {count > 1 && (
                <label>
                  <input
                    type="checkbox"
                    checked={vary}
                    onChange={(e) => {
                      setVary(e.target.checked)
                    }}
                  />
                  {t('varyPace')} · 0.9–1.1×
                </label>
              )}
              <small>
                {state.workspaceName || state.workspace} · {Array.from(text).length * count} {t('estimate')}{' '}
                {dirty && t('saveGeneration')}
              </small>
            </div>
          )}
          <div className="dubActions">
            {confirming && (
              <button className="outline" onClick={() => setReview('')}>
                {t('cancel')}
              </button>
            )}
            <button
              className={'primary ' + (confirming ? 'confirmRound' : 'redub')}
              disabled={!canMake}
              onClick={generate}
            >
              <Icon name={confirming ? 'check' : 'sound'} />
              {t(confirming ? 'confirmMake' : dirty ? 'saveAndMake' : 'make')} {label}
            </button>
          </div>
          {error && (
            <details className="renderError" role="alert">
              <summary>{t('recordingFailed')}</summary>
              {error}
            </details>
          )}
        </>
      )}
    </div>
  )
}
