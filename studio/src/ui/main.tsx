import { RoundDialog, type RoundSetup } from './RoundDialog'
import { Account } from './Account'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import type { Handoff, Line, StudioState, Take, Voice } from '../types'
import { post, request } from './api'
import { roleOf, voiceFor, batchLines, sampleFor } from '../casting'
import { Casting, VoiceInput, Portrait } from './Casting'
import { Library } from './Sidebar'
import { Batch, type Plan } from './Batch'
import { Recordings } from './Recordings'
import type { Choice } from '../types'
import { Design } from './Design'
import { languages, translate, type Language } from './language'
import { Scene } from './Scene'
import { Icon } from './Icons'
import { groupCues, type Grouping } from './library'
import { ThemeSwitch, useTheme } from './Theme'
import './styles.css'
import './desk.css'

const keyFor = (l: Line) => JSON.stringify([l.id, l.path])
const file = (path: string) => path.split('/').pop()!
const languagesUI = ['EN', '日本語', '中文']
const storageKey = 'aniwaffle.voice-studio.language'
function language() {
  const locale = (localStorage.getItem(storageKey) || navigator.language).split('-')[0] as Language
  return languages.includes(locale) ? locale : 'en'
}

function Modal({ children, close }: { children: ReactNode; close: () => void }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    document.dispatchEvent(new Event('studio:pause'))
    for (const a of document.querySelectorAll('audio')) a.pause()
    ref.current?.showModal()
    return () => ref.current?.close()
  }, [])
  return (
    <dialog
      ref={ref}
      onCancel={(e) => {
        e.preventDefault()
        if (!e.currentTarget.querySelector('[aria-busy=true]')) close()
      }}
    >
      <div className="dialogBox">{children}</div>
    </dialog>
  )
}
interface Edit {
  text?: string
  original?: string
}
function App() {
  const [lang, setLang] = useState(language)
  const scriptLanguages = useMemo(() => new Intl.DisplayNames([lang], { type: 'language' }), [lang])
  const t = translate(lang)
  const theme = useTheme()
  const [state, setState] = useState<StudioState>()
  const [id, setId] = useState('')
  const [grouping, setGrouping] = useState<Grouping>('role')
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<string>('all')
  const [error, setError] = useState('')
  const [syncError, setSyncError] = useState('')
  const [edits, setEdits] = useState(new Map<string, Edit>())
  const [voices, setVoices] = useState<Voice[]>([])
  const [busy, setBusy] = useState(false)
  const [modal, setModal] = useState<
    'design' | 'review' | 'setup' | 'game' | 'override' | 'scenes' | 'batch' | 'round'
  >()
  const [preview, setPreview] = useState<{ url: string; revision: string; count: number }>()
  const [handoff, setHandoff] = useState<Handoff | null>()
  useEffect(
    () => () => {
      if (preview?.url.startsWith('blob:')) URL.revokeObjectURL(preview.url)
    },
    [preview],
  )
  useEffect(() => {
    if (modal !== 'review' || !state || state.demo || !state.choices.length) return
    const control = new AbortController()
    let timer: number
    const poll = async () => {
      try {
        const response = await request('handoff', undefined, control.signal)
        const answer = await response.json()
        if (!control.signal.aborted) setHandoff(answer)
      } catch (e) {
        if (!control.signal.aborted) setError(String(e))
      }
      if (!control.signal.aborted) timer = window.setTimeout(poll, 1800)
    }
    void poll()
    return () => {
      control.abort()
      clearTimeout(timer)
    }
  }, [modal, state?.revision])
  const [mediaVersion, setMediaVersion] = useState(0)
  const [copied, setCopied] = useState(false)
  const [saved, setSaved] = useState('')
  const last = useRef('')
  const seq = useRef(0)
  const picker = useRef<HTMLInputElement>(null)
  const importTarget = useRef<{ id: string; revision: string; text: string } | undefined>(undefined)
  const [over, setOver] = useState(false)
  const sync = async (force = false) => {
    const n = ++seq.current
    try {
      const res = await request('state?' + (force ? 'refresh=1' : 'revision=' + last.current))
      const next: StudioState | undefined = res.status === 204 ? undefined : await res.json()
      if (n !== seq.current) return
      if (next) {
        last.current = next.revision + '&connection=' + (next.connection ?? 0)
        setState(next)
      }
      setSyncError('')
    } catch (e) {
      if (n === seq.current) setSyncError(String(e))
    }
  }
  useEffect(() => {
    void sync()
    const interval = setInterval(() => {
      if (!document.hidden) void sync()
    }, 1600)
    return () => clearInterval(interval)
  }, [])
  useEffect(() => {
    document.documentElement.lang = lang
    localStorage.setItem(storageKey, lang)
  }, [lang])
  useEffect(() => {
    if (!Array.from(edits.values()).some((e) => e.text !== undefined && e.text !== e.original)) return
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault()
      e.returnValue = true
    }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [edits])
  const [view, setView] = useState<'cast' | 'desk'>('desk')
  const [plan, setPlan] = useState<RoundSetup>()
  const [roundView, setRoundView] = useState<{ key: string; open: number }>()
  const [batch, setBatch] = useState<Plan>()
  const [replay, setReplay] = useState<{ id: string; path: string }>()
  const [auto, setAuto] = useState<string>()
  const casting = view === 'cast'
  const selected = new Map(state?.choices.map((choice) => [choice.id, choice]))
  const filtered = (state?.lines ?? []).filter(
    (l) =>
      (casting
        ? !!roleOf(l)
        : filter === 'all' ||
          (filter === 'unselected' ? !selected.has(l.id) || replay?.id === l.id : selected.has(l.id))) &&
      [
        l.id,
        l.path,
        l.role,
        l.scene,
        l.source,
        l.text,
        ...Object.values(l.translations ?? {}),
        ...l.takes.map((t) => t.text),
      ]
        .join(' ')
        .toLowerCase()
        .includes(query.trim().toLowerCase()),
  )
  const groups = groupCues(filtered, casting ? 'role' : grouping)
  const matches = groups.flatMap((g) => g.lines)
  const line = matches.find((l) => l.id === id) ?? matches[0]
  const role = line ? roleOf(line) : ''
  const series = casting ? matches.filter((l) => roleOf(l) === role) : matches
  const index = line ? series.indexOf(line) : -1
  function go(l: Line) {
    setRoundView(undefined)
    setReplay(undefined)
    setId(l.id)
    setError('')
    setAuto(undefined)
  }
  function switchView(next: 'cast' | 'desk', target = line) {
    if (target) go(target)
    setQuery('')
    setFilter('all')
    setView(next)
    if (next === 'desk' && casting) setGrouping('role')
  }
  function move(delta: number) {
    const next = series[index + delta]
    if (next && !busy) go(next)
  }
  useEffect(() => {
    const cue =
      document.querySelector('.castList .cue[aria-current="true"]') ??
      document.querySelector('.castList .actor[aria-current="true"]')
    cue?.scrollIntoView({ block: 'nearest' })
  }, [line?.id, view, grouping])
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (
        modal ||
        busy ||
        e.metaKey ||
        e.ctrlKey ||
        e.altKey ||
        (e.target as HTMLElement).matches('input,textarea,select')
      )
        return
      if (
        e.code === 'Space' &&
        !casting &&
        !e.repeat &&
        !(e.target as HTMLElement).closest('button:not(.cue),a,summary')
      ) {
        const play = document.querySelector<HTMLButtonElement>('.scenePlay:enabled')
        if (play) {
          e.preventDefault()
          play.click()
        }
      }
      if (e.key === '/') {
        e.preventDefault()
        document.querySelector<HTMLButtonElement>('.listHead .icon')?.click()
      }
      if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
        e.preventDefault()
        move(e.key === 'ArrowDown' ? 1 : -1)
      }
      if (e.key === 'Escape') for (const audio of document.querySelectorAll('audio')) audio.pause()
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  })
  const [dismissed, setDismissed] = useState<number>()
  useEffect(() => {
    if (state?.promptLogin && !state.origin && !modal && state.connection !== dismissed) setModal('setup')
  }, [state?.promptLogin, state?.origin, state?.connection, modal, dismissed])
  useEffect(() => {
    if (!state?.origin) {
      setVoices([])
      return
    }
    const control = new AbortController()
    request('voices', { revision: state.revision }, control.signal)
      .then((r) => r.json())
      .then((v) => {
        if (!control.signal.aborted) setVoices(v)
      })
      .catch(() => {}) // Keep the explicit reload action for an unavailable catalog.
    return () => control.abort()
  }, [state?.origin, state?.workspace])
  const catalog = useMemo(() => {
    const all = new Map<string, Voice>()
    for (const l of state?.lines ?? []) {
      for (const take of [...l.takes, ...l.auditions])
        if (take.voiceId) all.set(take.voiceId, { id: take.voiceId, label: take.label })
      if (l.voiceId && !all.has(l.voiceId)) all.set(l.voiceId, { id: l.voiceId, label: l.voiceId })
    }
    for (const m of state?.cast ?? []) if (m.voiceId) all.set(m.voiceId, { id: m.voiceId, label: m.label || m.voiceId })
    for (const m of state?.cast ?? [])
      for (const v of [...(m.used ?? []), ...(m.favorites ?? [])]) if (!all.has(v.id)) all.set(v.id, v)
    for (const v of voices) all.set(v.id, v)
    return [...all.values()]
  }, [state, voices])
  if (!state)
    return (
      <main>
        <p role="alert">{syncError || t('busy')}</p>
      </main>
    )
  const { project, choices, revision, mode, origin, lines } = state
  const identity = line ? keyFor(line) : ''
  const edit = edits.get(identity) ?? {}
  const update = (patch: Edit) => setEdits((old) => new Map(old).set(identity, { ...old.get(identity), ...patch }))
  const choice = line ? selected.get(line.id) : undefined
  const text = edit.text ?? line?.text ?? ''
  const voiceId = line ? voiceFor(state, line) : ''
  const voice = catalog.find((v) => v.id === voiceId)
  const home = state.cast.find((m) => m.role === role)
  const dirty = edit.text !== undefined && edit.text !== line?.text
  const conflict = dirty && edit.original !== undefined && edit.original !== line?.text
  const modified = (l: Line) => {
    const e = edits.get(keyFor(l))
    return e?.text !== undefined && e.text !== l.text
  }
  const pending = role ? batchLines(state, role).filter((l) => !modified(l)) : []
  const sample = line && voiceId && !dirty ? sampleFor(line, voiceId) : undefined
  const reusable = sample && !line.takes.some((tr) => tr.path === sample.path) ? sample : undefined
  const setup = () => setModal('setup')
  const fetchVoices = async () => {
    const result = await post<Voice[]>('voices', { revision })
    if (!result.length) throw new Error(t('noVoices'))
    setVoices(result)
    return result
  }
  const load = () =>
    task(async () => {
      await fetchVoices()
    })
  const design = () => setModal(origin && state.designSupported ? 'design' : 'setup')
  const openRound = () =>
    task(async () => {
      if (!line || !text.trim() || conflict || (dirty && casting)) return
      let expected = revision
      if (dirty) {
        const result = await post<{ revision: string }>('script', { revision, id: line.id, text })
        expected = result.revision
        // The saved text may stop matching the current search. Keep the edited
        // cue active for the voice picker, file import and design preview.
        setId(line.id)
        setQuery('')
        update({ text: undefined, original: undefined })
        setSaved(identity)
        await sync(true)
      }
      setAuto(undefined)
      setPlan({
        mode: casting ? 'voices' : 'takes',
        line: { ...line, text },
        voice,
        revision: expected,
        connection: state.connection,
        origin,
        workspace: state.workspace,
      })
      setModal('round')
    })
  const persistVoice = async (v: Voice | null, preview?: Take, expected = revision) => {
    setAuto(undefined)
    setRoundView(undefined)
    await post('cast', {
      role,
      revision: expected,
      voiceId: v?.id ?? null,
      label: v?.label,
      preview: preview ? { id: line.id, path: preview.path } : undefined,
    })
    if (v) setVoices((old) => [v, ...old.filter((item) => item.id !== v.id)])
    await sync(true)
  }
  const override = async (id: string, expected = revision) => {
    await post('override', { id: line.id, voiceId: id || null, revision: expected })
    await sync(true)
  }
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
  const favorite = (values: Record<string, unknown>) =>
    task(async () => {
      await post('favorite', { ...values, revision })
      await sync(true)
    })
  function reload() {
    setError('')
    setAuto(undefined)
    setMediaVersion((v) => v + 1)
    void sync(true)
  }
  const saveLine = () =>
    task(async () => {
      if (!line || !dirty || conflict) return
      await post('script', { revision, id: line.id, text })
      update({ text: undefined, original: undefined })
      await sync(true)
      setSaved(identity)
    })
  const choose = (
    id: string,
    take: string | null,
    reviewed?: Pick<Choice, 'originalSha256' | 'takeSha256'>,
    advance = false,
  ) =>
    task(async () => {
      setAuto(undefined)
      await post('select', { revision, id, take, ...reviewed })
      if (advance) move(1)
      else {
        if (take) setId(id)
        setReplay(take ? { id, path: take } : undefined)
      }
      await sync(true)
    })
  const onTake = async (take: Take) => {
    setAuto(take.path)
    await sync(true)
  }
  const openImport = () => {
    importTarget.current = { id: line.id, revision, text }
    picker.current?.click()
  }
  const addRecording = (files: FileList | null, target = { id: line.id, revision, text }) =>
    task(async () => {
      if (!line || !files?.length) return
      const file = files[0]!
      if (
        files.length !== 1 ||
        !file.size ||
        file.size > 100 * 1024 * 1024 ||
        !/[.](wav|mp3|flac|m4a|aac|ogg|opus|webm)$/i.test(file.name)
      )
        throw new Error(t('badFile'))
      const data = new FormData()
      data.set('id', target.id)
      data.set('revision', target.revision)
      data.set('text', target.text)
      data.set('file', file)
      const result = await post<{ take: Take }>('import', data)
      await onTake(result.take)
    })
  const generate = (candidate: Voice) =>
    task(async () => {
      if (!line) return
      if (!origin) {
        setup()
        return
      }
      const chosenVoice = candidate
      const script = line.text
      if (
        !confirm(
          [t('cost'), origin, state.workspace, chosenVoice.label + ' · ' + chosenVoice.id, script]
            .filter(Boolean)
            .join('\n'),
        )
      )
        return
      const { take } = await post<{ take: Take }>('generate', {
        revision,
        connection: state.connection,
        id: line.id,
        text: script,
        voiceId: chosenVoice.id,
        label: chosenVoice.label,
        audition: true,
        confirm: true,
      })
      await onTake(take)
    })
  const keep = (sample: Take) =>
    task(async () => {
      if (dirty || sample.text !== line.text) return
      const { take } = await post<{ take: Take }>('keep', { revision, id: line.id, path: sample.path })
      if (casting) switchView('desk', line)
      await onTake(take)
    })
  const close = () => {
    if (modal === 'setup') setDismissed(state.connection)
    setPreview(undefined)
    setModal(undefined)
    setCopied(false)
  }
  const copy = (value: string) => {
    if (!navigator.clipboard) {
      setError(t('copyManual'))
      return
    }
    navigator.clipboard
      .writeText(value)
      .then(() => setCopied(true))
      .catch(() => setError(t('copyManual')))
  }
  const ticket = handoff?.revision === revision ? handoff : null
  const sendRequest = (action: Handoff['action']) =>
    task(async () => {
      const request = await post<Handoff>('handoff', { revision, action })
      setHandoff(request)
      setCopied(false)
      setModal('review')
    })
  const play = () =>
    state.playtest
      ? task(async () => {
          const { url } = await post<{ url: string }>('playtest', { revision })
          setPreview({ url, revision, count: choices.length })
          setModal('game')
        })
      : sendRequest('playtest')
  const playButton = (
    <button
      className="playtest primary"
      disabled={busy || !!syncError || (!state.playtest && ticket?.action === 'playtest' && !ticket.message)}
      onClick={play}
    >
      <Icon name="game" />
      {t(state.playtest ? 'playtest' : 'askPlaytest')}
    </button>
  )
  const instruction = ticket
    ? t('readRequest')
    : choices.some((c) => !c.path)
      ? t('linkCue') + '\nstudio.mjs list --json → data.choices'
      : mode === 'packed'
        ? t('packed') + '\nstudio.mjs list --json → data.choices'
        : t('apply') + '\nstudio.mjs list --json → data.choices'
  function download() {
    const blob = new Blob([JSON.stringify({ version: 1, project, mode, lines: choices }, null, 2)], {
      type: 'application/json',
    })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = 'selection.json'
    a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 1000)
  }
  const step = (
    <div className="step">
      <button className="icon" aria-label={t('prev')} disabled={busy || index <= 0} onClick={() => move(-1)}>
        <Icon name="prev" />
      </button>
      <span>
        {index + 1} / {series.length}
      </span>
      <button
        className="icon"
        aria-label={t('next')}
        disabled={busy || index === series.length - 1}
        onClick={() => move(1)}
      >
        <Icon name="next" />
      </button>
    </div>
  )
  const blocked = busy || !!syncError
  const hasRecording = !!(line?.path || line?.takes.length)
  const editText = (value: string) => {
    setSaved('')
    update(
      value === line.text
        ? { text: undefined, original: undefined }
        : { text: value, original: edit.original ?? line.text },
    )
  }
  const translations = Object.entries(line?.translations ?? {})
  const languageName = (locale: string) => {
    if (locale === 'ja') return '日本語'
    if (locale === 'zh') return '中文'
    if (locale === 'en') return 'English'
    try {
      return scriptLanguages.of(locale.replaceAll('_', '-')) || locale
    } catch {
      return locale
    }
  }
  const originalText = line?.originalText ?? line?.text
  const sceneMessage = t('scenePrompt') + '\n' + t('thisCue') + ' · ' + JSON.stringify(line?.id)
  const linked = lines.filter((l) => l.visual).length
  const position = lines.indexOf(line)
  const stepName = role || line?.role || line?.id
  return (
    <div id="app">
      <header>
        <div className="brand">
          <img className="brandMark" alt="" src={theme.logo} />
          <strong>Aniwaffle</strong>
          <b>Voice Studio</b>
        </div>
        <nav>
          <button
            className="nav"
            disabled={busy}
            data-tab="desk"
            aria-pressed={!casting}
            onClick={() => switchView('desk')}
          >
            <Icon name="sound" />
            {t('studio')}
          </button>
          <button
            className="nav"
            disabled={busy}
            data-tab="cast"
            aria-pressed={casting}
            onClick={() => switchView('cast')}
          >
            <Icon name="cast" />
            {t('casting')}
          </button>
        </nav>
        <div className="tools">
          {!origin && !state.demo && (
            <button className="outline loginEntry" disabled={busy} onClick={setup}>
              <Icon name="cast" />
              {t('connect')}
            </button>
          )}
          <ThemeSwitch t={t} theme={theme} />
          <label className="locale">
            <Icon name="globe" />
            <span>{languagesUI[languages.indexOf(lang)]}</span>
            <Icon name="down" />
            <select aria-label={t('language')} value={lang} onChange={(e) => setLang(e.target.value as Language)}>
              {languages.map((l, i) => (
                <option key={l} value={l}>
                  {languagesUI[i]}
                </option>
              ))}
            </select>
          </label>
          <button className="gameBtn review" disabled={busy} onClick={() => setModal('review')} title={t('review')}>
            <Icon name={state.playtest ? 'game' : 'layers'} />
            {t(state.playtest && choices.length ? 'playtest' : 'review')}
            <b>{choices.length}</b>
          </button>
        </div>
      </header>
      {theme.saveFailed && <div role="alert">{t('themeFailed')}</div>}
      {(error || syncError) && !modal && (
        <div className="warn" role="alert">
          {error || syncError}
          <button className="link" onClick={reload}>
            {t('reload')}
          </button>
        </div>
      )}
      <div className="shell">
        <Library
          key={view}
          {...{ state, line, t, busy, casting, groups, modified, reload, go }}
          grouping={casting ? 'role' : grouping}
          setGrouping={setGrouping}
          filter={filter}
          setFilter={(value) => {
            setReplay(undefined)
            setFilter(value)
          }}
          query={query}
          setQuery={(value) => {
            setReplay(undefined)
            setQuery(value)
          }}
        />
        <main>
          {busy && !modal && (
            <div className="working" role="status">
              {t('busy')}
            </div>
          )}
          {!line ? (
            <section className="emptyState">
              <h2>{t(query || filter !== 'all' ? 'filterEmpty' : casting ? 'casting' : 'empty')}</h2>
              {!query && filter === 'all' && <p>{t(casting ? 'castHelp' : 'emptyHint')}</p>}
              {casting && (
                <button className="primary into" onClick={() => switchView('desk')}>
                  {t('into')}
                </button>
              )}
            </section>
          ) : casting ? (
            <Casting
              key={JSON.stringify([identity, role, home?.voiceId, mediaVersion, state.audioRevision, roundView])}
              compare={openRound}
              roundKey={roundView?.key}
              favorite={(v, enabled) => favorite({ role, voice: v, enabled })}
              {...{ state, line, step, t, load, setup, design, auto, keep, dirty }}
              busy={blocked}
              voices={catalog}
              assign={(v) => task(() => persistVoice(v))}
              audition={generate}
              desk={() => switchView('desk')}
            />
          ) : (
            <article
              className={'desk' + (over ? ' dropping' : '')}
              data-recordings={line.takes.length > 0}
              onDragOver={(e) => {
                e.preventDefault()
                setOver(true)
              }}
              onDragLeave={(e) => {
                if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false)
              }}
              onDrop={(e) => {
                e.preventDefault()
                setOver(false)
                if (!blocked) void addRecording(e.dataTransfer.files)
              }}
            >
              <input
                hidden
                ref={picker}
                type="file"
                accept="audio/*"
                onChange={(e) => {
                  void addRecording(e.target.files, importTarget.current)
                  e.target.value = ''
                }}
              />
              <div className="line deskTop">
                {role && <Portrait member={home} name={role} key={role} />}
                <h1 title={stepName}>{stepName}</h1>
                <span className="sceneName" title={line.scene}>
                  {line.scene || t(line.kind)}
                </span>
                <details
                  key={identity}
                  className="sourceInfo"
                  onBlur={(event) => {
                    if (!event.currentTarget.contains(event.relatedTarget as Node | null))
                      event.currentTarget.open = false
                  }}
                >
                  <summary aria-label={t('lineDetails')} title={t('lineDetails')}>
                    <Icon name="info" />
                  </summary>
                  <div>
                    <b>{t('lineDetails')}</b>
                    <p>{line.source || line.path || line.id}</p>
                    {originalText && originalText !== text && (
                      <p>
                        {t('sourceText')} · {originalText}
                      </p>
                    )}
                  </div>
                </details>
                {step}
              </div>
              <div className="stage">
                <div className="monitor">
                  <Scene
                    key={JSON.stringify([identity, line.visual, mediaVersion, state.audioRevision])}
                    {...{ lines, line, t, choice, sample, replay }}
                    help={() => setModal('scenes')}
                  />
                </div>
                <section className="scriptPane">
                  <div className="scriptHead">
                    <label htmlFor="dialogue">{t('text')}</label>
                    {translations.length > 0 && (
                      <select
                        aria-label={t('sourceScript')}
                        className="scriptLanguage"
                        value={
                          translations.find(([, v]) => v === text)?.[0] ??
                          (text === originalText ? 'original' : 'draft')
                        }
                        disabled={blocked}
                        onChange={(e) =>
                          editText(e.target.value === 'original' ? originalText : line.translations![e.target.value]!)
                        }
                      >
                        {!translations.some(([, v]) => v === originalText) && (
                          <option value="original">{t('sourceText')}</option>
                        )}
                        {translations.map(([locale]) => (
                          <option value={locale} key={locale}>
                            {languageName(locale)}
                          </option>
                        ))}
                        {text !== originalText && !translations.some(([, v]) => v === text) && (
                          <option disabled value="draft">
                            {t('ownText')}
                          </option>
                        )}
                      </select>
                    )}
                  </div>
                  <div className="editorField">
                    <textarea
                      id="dialogue"
                      value={text}
                      disabled={busy}
                      maxLength={5000}
                      rows={3}
                      placeholder={t('enter')}
                      onChange={(e) => editText(e.target.value)}
                      onKeyDown={(e) => {
                        if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                          e.preventDefault()
                          if (!blocked) void saveLine()
                        }
                      }}
                    />
                    {dirty ? (
                      <div className="saveRow">
                        <button className="link" disabled={busy} onClick={() => editText(line.text)}>
                          {t('reset')}
                        </button>
                        <button
                          className="link saveLine"
                          title={t('saveHint')}
                          disabled={blocked || !!conflict || (!line.path && !text.trim())}
                          onClick={saveLine}
                        >
                          <Icon name="save" />
                          {t('saveScript')}
                        </button>
                      </div>
                    ) : (
                      saved === identity && <small>{t('savedLine')}</small>
                    )}
                  </div>
                  {originalText && originalText !== text && !conflict && (
                    <small className="originalText" title={originalText}>
                      {t('sourceText')} · {originalText}
                    </small>
                  )}
                  {conflict && (
                    <p className="warning">
                      {t('updated')} {line.text}
                    </p>
                  )}
                  {!text.trim() && <small>{t('scriptRequired')}</small>}
                  <div className="lineOptions">
                    <button className="link voiceControl" onClick={() => setModal('override')} disabled={blocked}>
                      <Icon name="settings" />
                      <span>
                        {voice
                          ? (line.voiceId ? t('onlyLine') : t('roleDefault')) + ' · ' + voice.label
                          : t('speakerSettings')}
                      </span>
                      <Icon name="down" />
                    </button>
                    {home?.voiceId && pending.length > 0 && (
                      <button
                        className="link batch"
                        disabled={blocked}
                        onClick={() => {
                          if (!origin) {
                            setup()
                            return
                          }
                          setBatch({
                            connection: state.connection,
                            origin: origin + ' · ' + state.workspace,
                            role,
                            revision,
                            voice: { id: home.voiceId!, label: home.label || home.voiceId! },
                            lines: pending,
                          })
                          setModal('batch')
                        }}
                      >
                        <Icon name="layers" />
                        {t('batch')}
                        <small>{pending.length}</small>
                      </button>
                    )}
                  </div>
                  <div className="dubActions">
                    <button
                      className="primary redub"
                      disabled={blocked || !!conflict || !text.trim()}
                      onClick={openRound}
                    >
                      <Icon name="mic" />
                      {t(dirty ? (hasRecording ? 'saveRedub' : 'saveVoice') : hasRecording ? 'redub' : 'addVoice')}
                    </button>
                    <button className="outline import" disabled={blocked} onClick={openImport} title={t('drop')}>
                      <Icon name="upload" />
                      {t('import')}
                    </button>
                  </div>
                  {reusable && (
                    <button className="link keep" disabled={blocked} onClick={() => keep(reusable)}>
                      <Icon name="headphones" />
                      {t('keepSample')} · {reusable.label}
                    </button>
                  )}
                </section>
              </div>
              {line.takes.length ? (
                <Recordings
                  key={JSON.stringify([identity, mediaVersion, state.audioRevision, roundView])}
                  roundKey={roundView?.key}
                  favorite={(take, enabled) => favorite({ id: line.id, take: take.path, enabled })}
                  {...{ line, text, choice, t, auto }}
                  busy={blocked}
                  canAdvance={index < series.length - 1}
                  next={() => move(1)}
                  choose={(take, reviewed, advance) => choose(line.id, take?.path ?? null, reviewed, advance)}
                />
              ) : !line.path ? (
                <section className="context">
                  <div className="sectionHead line">
                    <h2>{t('context')}</h2>
                    <span className="muted">{t('jump')}</span>
                  </div>
                  {lines.slice(Math.max(0, position - 1), position + 2).map((l) => (
                    <button
                      className="contextLine"
                      key={l.id}
                      aria-current={l === line}
                      disabled={busy}
                      onClick={() => switchView('desk', l)}
                    >
                      <small>{String(lines.indexOf(l) + 1).padStart(2, '0')}</small>
                      <b>{l.role || t(l.kind)}</b>
                      <span>{edits.get(keyFor(l))?.text ?? (l.text || l.path)}</span>
                      <Icon name={l === line ? 'sound' : 'next'} />
                    </button>
                  ))}
                </section>
              ) : null}

              {over && (
                <div className="drop">
                  <Icon name="upload" />
                  {t('drop')}
                </div>
              )}
            </article>
          )}
        </main>
      </div>
      <footer>
        <span>{state.demo ? t('offlineDemo') : origin ? origin + ' · ' + state.workspace : t('offline')}</span>
        <span>{t(state.source === 'manifest' ? 'live' : 'auto')}</span>
      </footer>
      {modal === 'scenes' && line && (
        <Modal close={close}>
          <h2>{t('sceneHelp')}</h2>
          <b>
            {t('scopeScene')} · {linked} / {lines.length}
          </b>
          <p>{t('sceneSteps')}</p>
          <textarea readOnly rows={5} value={sceneMessage} onFocus={(e) => e.target.select()} />
          <div className="tools">
            <button className="outline" onClick={close}>
              {t('close')}
            </button>
            <button className="primary" onClick={() => copy(sceneMessage)}>
              {t(copied ? 'copied' : 'copy')}
            </button>
          </div>
        </Modal>
      )}
      {modal === 'override' && line && (
        <Modal close={close}>
          <h2>
            {t('onlyLine')} · {role || line.id}
          </h2>
          <p>{line.text}</p>
          {error && <p role="alert">{error}</p>}
          <select
            className="selectVoice"
            value={line.voiceId}
            aria-label={t('onlyLine')}
            disabled={busy}
            onChange={(e) => {
              const value = e.target.value
              void task(async () => {
                await override(value)
                close()
              })
            }}
          >
            <option value="">
              {role ? t('roleDefault') + ' · ' + (home?.label || home?.voiceId || t('selectVoice')) : t('selectVoice')}
            </option>
            {catalog.map((v) => (
              <option key={v.id} value={v.id}>
                {v.label} · {v.id}
              </option>
            ))}
          </select>
          {role && (
            <button
              className="outline"
              disabled={busy}
              onClick={() => {
                close()
                switchView('cast')
              }}
            >
              <Icon name="cast" />
              {t('casting')} · {role}
            </button>
          )}
          <button className="outline load" disabled={busy} onClick={origin ? load : setup}>
            {t('voices')}
          </button>
          <VoiceInput
            t={t}
            busy={busy}
            apply={(id) =>
              task(async () => {
                await override(id)
                close()
              })
            }
          />
          <button className="link" disabled={busy} onClick={close}>
            {t('close')}
          </button>
        </Modal>
      )}
      {modal === 'round' && plan && (
        <Modal
          close={() => {
            if (!busy) close()
          }}
        >
          <RoundDialog
            {...{ state, t, plan, close, catalog }}
            activeId={line?.id}
            lock={setBusy}
            connect={setup}
            reload={fetchVoices}
            design={design}
            importAudio={() => {
              close()
              openImport()
            }}
            onTake={async (take) => {
              await onTake(take)
              close()
            }}
            finish={async (key) => {
              await sync(true)
              setRoundView((old) => (key ? { key, open: (old?.open ?? 0) + 1 } : undefined))
              close()
            }}
          />
        </Modal>
      )}
      {modal === 'batch' && batch && (
        <Modal
          close={() => {
            if (!busy) close()
          }}
        >
          <Batch
            plan={batch}
            t={t}
            connection={state.connection}
            revision={revision}
            sync={() => sync(true)}
            close={close}
            lock={setBusy}
          />
        </Modal>
      )}
      {modal === 'setup' && (
        <Modal close={close}>
          {origin || state.demo ? (
            <>
              <h2>{t(origin ? 'design' : 'signIn')}</h2>
              <p>{t(origin ? 'noDesignCli' : 'setupNote')}</p>
              <button className="primary" onClick={close}>
                {t('close')}
              </button>
            </>
          ) : (
            <Account
              t={t}
              logo={theme.logo}
              close={close}
              ready={() => {
                close()
                void sync(true)
              }}
            />
          )}
        </Modal>
      )}
      {modal === 'design' && line && (
        <Modal close={close}>
          <Design
            key={JSON.stringify([identity, role])}
            t={t}
            line={line}
            casting={casting}
            revision={revision}
            connection={state.connection}
            workspace={origin + ' · ' + state.workspace}
            text={casting ? line.text : text}
            onTake={async () => {
              await sync(true)
            }}
            onVoice={async (id, name, sample, expected) => {
              const designed = { id, label: name }
              if (casting) {
                await persistVoice(designed, sample, expected)
                close()
              } else if (plan) {
                // A design started from a single take must not recast the character.
                setVoices((old) => [designed, ...old.filter((v) => v.id !== id)])
                setPlan({ ...plan, voice: designed, revision: expected })
                setModal('round')
              }
            }}
            close={close}
          />
        </Modal>
      )}
      {modal === 'game' && preview && (
        <Modal close={close}>
          <div className="row">
            <h2>
              {t('playtest')} · {preview.count}
            </h2>
            <button onClick={close}>{t('restore')}</button>
          </div>
          <iframe
            className="gameFrame"
            title={t('playtest')}
            sandbox="allow-scripts allow-pointer-lock"
            allow="autoplay; fullscreen"
            referrerPolicy="no-referrer"
            src={preview.url}
          />
          <small>{preview.revision === revision ? t('isolated') : t('snapshotChanged')}</small>
        </Modal>
      )}
      {modal === 'review' && (
        <Modal close={close}>
          <h2>
            {t('selected')} · {choices.length}
          </h2>
          {error && <p role="alert">{error}</p>}
          {!choices.length ? (
            <p>{t('none')}</p>
          ) : (
            <>
              <div className="reviewActions">
                {playButton}
                {!state.demo && (
                  <button
                    disabled={busy || !!syncError || (ticket?.action === 'apply-preview' && !ticket.message)}
                    onClick={() => sendRequest('apply-preview')}
                  >
                    {t('askApply')}
                  </button>
                )}
              </div>
              {ticket && (
                <div className="agentAnswer" role="status">
                  <b>{t(ticket.message ? 'agentReply' : ticket.action === 'playtest' ? 'askPlaytest' : 'askApply')}</b>
                  <p>{ticket.message || t('agentPending')}</p>
                  {!ticket.message && (
                    <button onClick={() => copy(instruction)}>{copied ? t('copied') : t('copy')}</button>
                  )}
                </div>
              )}
              {choices.map((c) => {
                const row = lines.find((l) => l.id === c.id && l.path === c.path)
                const tr = row?.takes.find((r) => r.path === c.take)
                return (
                  <div className="decision" key={c.id}>
                    <div>
                      <b>
                        {c.id} · {tr?.label ?? file(c.take)}
                      </b>
                      {(!tr || tr.text !== c.text || row?.text !== c.text) && (
                        <span className="warning"> {t('stale')}</span>
                      )}
                      <p>{c.text}</p>
                      <small>{c.path || t('unvoiced')}</small>
                    </div>
                    <button disabled={busy} className="link" onClick={() => choose(c.id, null)}>
                      {t('clear')}
                    </button>
                  </div>
                )
              })}
              {!state.demo && !ticket && <pre>{instruction}</pre>}
              <div className="tools">
                {!state.demo && !ticket && (
                  <button onClick={() => copy(instruction)}>{copied ? t('copied') : t('copy')}</button>
                )}
                <button onClick={download}>{t('export')}</button>
              </div>
            </>
          )}
          <button className="primary" onClick={close}>
            {t('restore')}
          </button>
        </Modal>
      )}
    </div>
  )
}
createRoot(document.getElementById('root')!).render(<App />)
