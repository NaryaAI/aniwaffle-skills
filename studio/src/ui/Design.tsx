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
  locale?: string
  revision: string
  connection?: number
  workspace: string
  t: Translate
  onTake: (take: Take) => Promise<void>
  onVoice: (id: string, name: string, sample: Take, expected: string) => Promise<void>
}

const baseLanguage = (locale: string) => locale.toLowerCase().split(/[-_]/)[0]!
const languageName = (language: string) => (language === 'ja' ? '日本語' : 'English')

// Keep each preview in its own language. Han characters alone cannot distinguish
// Chinese from Japanese, so only infer Japanese from kana without a script locale.
function previewLines(line: Line, text: string, locale?: string) {
  const translations = Object.entries(line.translations ?? {})
  const declared = locale || translations.find(([, value]) => value === text)?.[0]
  const language = declared
    ? baseLanguage(declared)
    : /[ぁ-んァ-ン]/.test(text)
      ? 'ja'
      : /[a-z]/i.test(text) && !/\p{Script=Han}/u.test(text)
        ? 'en'
        : ''
  const samples: Record<string, string> = {}
  for (const [key, value] of translations) samples[baseLanguage(key)] = value.slice(0, 80)
  if (language) samples[language] = text.slice(0, 80)
  return { language, samples }
}

export function Design({ casting, line, text, locale, revision, connection, workspace, t, onTake, onVoice }: Options) {
  // A project refresh must not silently retarget a design that is still being saved.
  const [reviewed] = useState(() => ({ connection, workspace, ...previewLines(line, text, locale) }))
  const [expected, advance] = useState(revision)
  const role = roleOf(line)
  const [customName, setName] = useState<string>()
  const [language, setLanguage] = useState(reviewed.language)
  const name = customName ?? (role && locale && language ? role + ' · ' + languageName(language) : role).slice(0, 120)
  const [samples, setSamples] = useState(reviewed.samples)
  const sample = samples[language] ?? ''
  const [description, setDescription] = useState('')
  const [supported, setSupported] = useState<string[]>()
  const [draft, setDraft] = useState<DesignStatus>()
  const [take, setTake] = useState<Take>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const call = <T,>(action: string, fields = {}) =>
    post<T>('design', { action, revision: expected, connection: reviewed.connection, ...fields })
  useEffect(() => {
    call<{ available: boolean; languages: string[] }>('capabilities')
      .then((data) => {
        const languages = data.available ? data.languages.filter((l) => l === 'ja' || l === 'en') : []
        setSupported(languages)
        if (!languages.some((l) => l === reviewed.language)) setLanguage('')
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
  const check = () => task(async () => setDraft(await call('status', { draftId: draft!.draftId })))
  useEffect(() => {
    if (draft?.state !== 'cloning' || busy || error) return
    const timer = setTimeout(check, 2500)
    return () => clearTimeout(timer)
  }, [draft, busy, error])

  function reset() {
    setDraft(undefined)
    setTake(undefined)
    setError('')
  }
  const preview = () =>
    task(async () => {
      setConfirming(false)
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
  const failed = draft?.state === 'failed' || draft?.state === 'deleted'
  const locked = busy || saved || confirming
  return (
    <section className="voiceDesign" aria-busy={busy}>
      <div className="row">
        <h2>
          {t('design')} · {role || line.id}
        </h2>
        <small>{reviewed.workspace}</small>
      </div>
      {supported === undefined ? (
        !error && <p role="status">{t('busy')}</p>
      ) : !supported.length ? (
        <p>{t('noDesign')}</p>
      ) : (
        <>
          <p>{t('designHelp')}</p>
          <div className="row">
            <label htmlFor="design-language">{t('designLanguage')}</label>
            <select
              id="design-language"
              disabled={locked}
              value={language}
              onChange={(e) => {
                reset()
                setLanguage(e.target.value)
              }}
            >
              {!language && (
                <option value="" disabled>
                  —
                </option>
              )}
              {supported.map((l) => (
                <option key={l} value={l}>
                  {languageName(l)}
                </option>
              ))}
            </select>
          </div>
          {(!language || language !== reviewed.language) && <small>{t('designLanguageHint')}</small>}
          <label htmlFor="description">{t('brief')}</label>
          <textarea
            id="description"
            placeholder={t('designExample')}
            value={description}
            disabled={locked}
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
            lang={language}
            disabled={locked || !language}
            maxLength={80}
            placeholder={t('enter')}
            onChange={(e) => {
              setTake(undefined)
              setSamples({ ...samples, [language]: e.target.value })
            }}
          />
          {take && draft && (
            <>
              <section className="clip b">
                <Track key={take.path} id={line.id} path={take.path} track="b" title={t('audition')} t={t} />
              </section>
              <label htmlFor="design-name">{t('name')}</label>
              <input
                id="design-name"
                value={name}
                maxLength={120}
                disabled={locked}
                onChange={(e) => setName(e.target.value)}
              />
              {failed && <p role="alert">{t('failed')}</p>}
            </>
          )}
        </>
      )}
      {error && <p role="alert">{error}</p>}
      <div className="tools designActions">
        {confirming ? (
          <>
            <p className="designCost" role="status">
              <b>
                {reviewed.workspace} · {languageName(language)} · {Array.from(sample).length} / 80
              </b>
              {t('cost')}
            </p>
            <button className="outline designCancel" onClick={() => setConfirming(false)}>
              {t('cancel')}
            </button>
            <button className="primary designConfirm" onClick={preview}>
              {t('beginRound')}
            </button>
          </>
        ) : (
          <>
            {!!supported?.length && !saved && (
              <button
                className={(take ? 'outline' : 'primary') + ' designPreview'}
                disabled={!language || !sample.trim() || !description.trim() || busy}
                onClick={() => {
                  setError('')
                  setConfirming(true)
                }}
              >
                {t(busy && !take ? 'busy' : take ? 'regenerate' : 'preview')}
              </button>
            )}
            {take && draft?.state === 'draft' && (
              <button
                className="primary designSave"
                disabled={!name.trim() || busy}
                onClick={() => task(async () => setDraft(await call('save', { draftId: draft.draftId, name })))}
              >
                {t('save')}
              </button>
            )}
            {draft?.state === 'cloning' && (
              <button className="designCheck" disabled={busy} onClick={check}>
                {t(busy ? 'designPreparing' : 'pending')}
              </button>
            )}
            {take && draft?.state === 'ready' && draft.voiceId && (
              <button
                className="primary designAssign"
                disabled={busy}
                onClick={() => task(() => onVoice(draft.voiceId!, name, take, expected))}
              >
                {t(casting ? 'ready' : 'useOnce')}
              </button>
            )}
            {failed && (
              <button className="primary" onClick={reset}>
                {t('design')}
              </button>
            )}
          </>
        )}
      </div>
    </section>
  )
}
