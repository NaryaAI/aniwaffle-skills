import { useState, useEffect } from 'react'
import { roleOf } from '../casting'
import type { Translate } from './language'
import type { DesignStatus, Line, Take } from '../types'
import { Track } from './Track'
import { post } from './api'

interface Options {
  line: Line
  casting: boolean
  text: string
  revision: string
  connection?: number
  workspace: string
  t: Translate
  onTake: (take: Take) => Promise<void>
  onVoice: (id: string, name: string, sample: Take, expected: string) => Promise<void>
  close: () => void
}
export function Design({ casting, line, text, revision, connection, workspace, t, onTake, onVoice, close }: Options) {
  // A project refresh must not silently retarget a design that is still being saved.
  const [reviewed] = useState({ connection, workspace })
  const [expected, advance] = useState(revision)
  const role = roleOf(line)
  const [name, setName] = useState(line.role)
  const [language, setLanguage] = useState(/[ぁ-んァ-ン一-龠]/.test(text) ? 'ja' : 'en')
  const [sample, setSample] = useState(text.slice(0, 80))
  const [description, setDescription] = useState('')
  const [supported, setSupported] = useState<string[]>()
  const [draft, setDraft] = useState<DesignStatus>()
  const [take, setTake] = useState<Take>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const call = <T,>(action: string, fields = {}) =>
    post<T>('design', { action, revision: expected, connection: reviewed.connection, ...fields })
  useEffect(() => {
    call<{ available: boolean; languages: string[] }>('capabilities')
      .then((data) => {
        const languages: string[] = data.available ? data.languages.filter((l) => l === 'ja' || l === 'en') : []
        setSupported(languages)
        if (languages.length && !languages.includes(language)) setLanguage(languages[0]!)
      })
      .catch((e) => setError(e.message))
  }, [])
  const task = async (fn: () => Promise<void>) => {
    setBusy(true)
    setError('')
    try {
      await fn()
    } catch (e) {
      setError(String(e))
    } finally {
      setBusy(false)
    }
  }
  function reset() {
    setDraft(undefined)
    setTake(undefined)
  }
  const preview = () =>
    task(async () => {
      if (!confirm([t('cost'), reviewed.workspace, sample].join('\n'))) return
      const d = draft ?? (await call<DesignStatus>('design', { description, language }))
      setDraft(d)
      const result = await post<{ take: Take; revision: string }>('generate', {
        revision: expected,
        connection: reviewed.connection,
        id: line.id,
        draftId: d.draftId,
        audition: casting,
        text: sample,
        confirm: true,
      })
      advance(result.revision)
      setTake(result.take)
      await onTake(result.take)
    })
  const saved = draft && draft.state !== 'draft'
  return (
    <>
      <h2 aria-busy={busy}>
        {t('design')} · {role || line.id}
      </h2>
      <small>{reviewed.workspace}</small>
      <p>{t('designHelp')}</p>
      {error && <p role="alert">{error}</p>}
      {supported === undefined ? (
        !error && t('busy')
      ) : !supported.length ? (
        <p>{t('noDesign')}</p>
      ) : (
        <>
          <div className="row">
            <label htmlFor="description">{t('brief')}</label>
            <select
              disabled={busy || saved}
              value={language}
              onChange={(e) => {
                reset()
                setLanguage(e.target.value)
              }}
            >
              {supported.map((l) => (
                <option key={l} value={l}>
                  {l === 'ja' ? '日本語' : 'English'}
                </option>
              ))}
            </select>
          </div>
          <textarea
            id="description"
            value={description}
            disabled={busy || saved}
            maxLength={1024}
            onChange={(e) => {
              reset()
              setDescription(e.target.value)
            }}
          />
          <label htmlFor="sample">
            {t('audition')} · {sample.length} / 80
          </label>
          <textarea
            id="sample"
            value={sample}
            disabled={busy || saved}
            maxLength={80}
            onChange={(e) => {
              setTake(undefined)
              setSample(e.target.value)
            }}
          />
          {!saved && (
            <button className="primary" disabled={!sample.trim() || !description.trim() || busy} onClick={preview}>
              {busy ? t('busy') : t('preview')}
            </button>
          )}
          {take && draft && (
            <>
              <section className="clip b">
                <Track key={take.path} id={line.id} path={take.path} track="b" t={t} />
              </section>
              <label>
                {t('name')}
                <input
                  value={name}
                  maxLength={120}
                  disabled={busy || saved}
                  onChange={(e) => setName(e.target.value)}
                />
              </label>
              {draft.state === 'draft' && (
                <button
                  className="primary"
                  disabled={!name.trim() || busy}
                  onClick={() => task(async () => setDraft(await call('save', { draftId: draft.draftId, name })))}
                >
                  {t('save')}
                </button>
              )}
              {draft.state === 'cloning' && (
                <button
                  disabled={busy}
                  onClick={() => task(async () => setDraft(await call('status', { draftId: draft.draftId })))}
                >
                  {t('pending')}
                </button>
              )}
              {draft.state === 'ready' && draft.voiceId && (
                <button
                  className="primary"
                  disabled={busy}
                  onClick={() =>
                    task(async () => {
                      await onVoice(draft.voiceId!, name, take, expected)
                    })
                  }
                >
                  {t(casting ? 'ready' : 'useOnce')}
                </button>
              )}
              {['failed', 'deleted'].includes(draft.state) && <p role="alert">{t('failed')}</p>}
            </>
          )}
        </>
      )}
      <button disabled={busy} onClick={close}>
        {t('close')}
      </button>
    </>
  )
}
