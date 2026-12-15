import { useEffect, useRef, useState, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import type { Handoff, Line, StudioState, Take, Voice } from '../types'
import { post, request } from './api'
import { Track } from './Track'
import { Design } from './Design'
import { languages, translate, type Language } from './language'
import { Scene } from './Scene'
import { Icon } from './Icons'
import { groupCues, type Grouping } from './library'
import { ThemeSwitch, useTheme } from './Theme'
import './styles.css'

const file = (path: string) => path.split('/').pop()!
const label = (line: Line) => line.role || (line.path ? file(line.path) : line.id)
const languagesUI = ['EN', '日本語', '中文']
const storageKey = 'aniwaffle.voice-studio.language'
function language() {
  const locale = (localStorage.getItem(storageKey) || navigator.language).split('-')[0] as Language
  return languages.includes(locale) ? locale : 'en'
}

function Modal({ children, close }: { children: ReactNode; close: () => void }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    for (const a of document.querySelectorAll('audio')) a.pause()
    ref.current?.showModal()
    return () => ref.current?.close()
  }, [])
  return (
    <dialog
      ref={ref}
      onCancel={(e) => {
        e.preventDefault()
        close()
      }}
    >
      {children}
    </dialog>
  )
}
interface Edit {
  text?: string
  original?: string
  voiceId?: string
  take?: string
}
function App() {
  const [lang, setLang] = useState(language)
  const t = translate(lang)
  const theme = useTheme()
  const [state, setState] = useState<StudioState>()
  const [id, setId] = useState('')
  const [grouping, setGrouping] = useState<Grouping>('role')
  const [closed, setClosed] = useState(new Set<string>())
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<'all' | 'voice' | 'selected'>('all')
  const [error, setError] = useState('')
  const [syncError, setSyncError] = useState('')
  const [edits, setEdits] = useState(new Map<string, Edit>())
  const [voices, setVoices] = useState<Voice[]>([])
  const [busy, setBusy] = useState(false)
  const [modal, setModal] = useState<'design' | 'review' | 'setup' | 'game'>()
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
  const [originalSha256, setOriginalSha256] = useState('')
  const [takeSha256, setTakeSha256] = useState('')
  const [mediaVersion, setMediaVersion] = useState(0)
  const [copied, setCopied] = useState(false)
  const [saved, setSaved] = useState('')
  const [paired, setPaired] = useState(false)
  const chain = useRef<AbortController | null>(null)
  const last = useRef('')
  const seq = useRef(0)
  const picker = useRef<HTMLInputElement>(null)
  const [over, setOver] = useState(false)
  const search = useRef<HTMLInputElement>(null)
  const sync = async (force = false) => {
    const n = ++seq.current
    try {
      const res = await request('state?' + (force ? 'refresh=1' : 'revision=' + last.current))
      const next: StudioState | undefined = res.status === 204 ? undefined : await res.json()
      if (n !== seq.current) return
      if (next) {
        last.current = next.revision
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
  const selected = new Map(state?.choices.map((choice) => [choice.id, choice]))
  const filtered = (state?.lines ?? []).filter(
    (l) =>
      (filter === 'all' || (filter === 'voice' ? l.kind === 'voice' : selected.has(l.id))) &&
      [l.id, l.path, l.role, l.scene, l.source, l.text, ...l.takes.map((take) => take.text)]
        .join(' ')
        .toLowerCase()
        .includes(query.trim().toLowerCase()),
  )
  const groups = groupCues(filtered, grouping)
  const matches = groups.flatMap((g) => g.lines)
  const line = matches.find((l) => l.id === id) ?? matches[0]
  const index = line ? matches.indexOf(line) : -1
  function move(delta: number) {
    const next = matches[index + delta]
    if (next) {
      const group = groups.find((g) => g.lines.includes(next))
      if (group && closed.has(group.key))
        setClosed((previous) => {
          const open = new Set(previous)
          open.delete(group.key)
          return open
        })
      setId(next.id)
      setError('')
    }
  }
  useEffect(() => {
    document.querySelector('.rows [aria-current="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [line?.id, grouping])
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (modal || e.metaKey || e.altKey || e.ctrlKey || (e.target as HTMLElement).matches('input,textarea,select'))
        return
      if (e.key === '/') {
        e.preventDefault()
        search.current?.focus()
      }
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault()
        move(e.key === 'ArrowDown' ? 1 : -1)
      }
      if (e.key === 'Escape') {
        cancelPair()
        for (const audio of document.querySelectorAll('audio')) audio.pause()
      }
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  })
  function cancelPair() {
    if (!chain.current) return
    chain.current.abort()
    chain.current = null
    for (const audio of document.querySelectorAll<HTMLAudioElement>('article audio')) audio.pause()
    setPaired(false)
  }
  useEffect(() => {
    cancelPair()
  }, [line?.id, modal, edits, mediaVersion, state?.audioRevision])
  function playBoth() {
    if (chain.current) {
      cancelPair()
      return
    }
    const [a, b] = document.querySelectorAll<HTMLAudioElement>('article audio')
    if (!a || !b) return
    const controller = new AbortController()
    const options = { signal: controller.signal, once: true }
    chain.current = controller
    setPaired(true)
    function play(audio: HTMLAudioElement) {
      audio.currentTime = 0
      audio.play().catch(() => {
        if (!options.signal.aborted) {
          cancelPair()
          setError(t('badAudio'))
        }
      })
    }
    a.addEventListener('ended', () => play(b), options)
    b.addEventListener('ended', cancelPair, options)
    play(a)
  }
  if (!state)
    return (
      <main>
        <p role="alert">{syncError || t('busy')}</p>
      </main>
    )
  const { project, choices, revision, mode, origin, lines } = state
  const identity = line ? JSON.stringify([line.id, line.path]) : ''
  const edit = edits.get(identity) ?? {}
  const update = (patch: Edit) =>
    setEdits((previous) => new Map(previous).set(identity, { ...previous.get(identity), ...patch }))
  const choice = line ? selected.get(line.id) : undefined
  const take = line?.takes.find((r) => r.path === (edit.take ?? choice?.take)) ?? line?.takes.at(-1)
  const chosen = take && choice?.take === take.path && choice.path === line?.path
  const changed =
    chosen &&
    (!line?.path || originalSha256) &&
    takeSha256 &&
    (choice.originalSha256 !== (line?.path ? originalSha256 : null) || choice.takeSha256 !== takeSha256)
  const text = edit.text ?? line?.text ?? ''
  const voiceId = edit.voiceId ?? (line?.voiceId || take?.voiceId || '')
  const knownVoice = voices.find((v) => v.id === voiceId)
  const dirty = edit.text !== undefined && edit.text !== line?.text
  const conflict = dirty && edit.original !== undefined && edit.original !== line?.text
  const shortId = (n: number) => String(n).padStart(2, '0')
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
  function reload() {
    setError('')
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
  const choose = (id: string, take: string | null) =>
    task(async () => {
      await post('select', { revision, id, take, originalSha256: line?.path ? originalSha256 : null, takeSha256 })
      await sync(true)
    })
  const onTake = async (take: Take) => {
    update({ take: take.path })
    await sync(true)
  }
  const addRecording = (files: FileList | null) =>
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
      data.set('id', line.id)
      data.set('revision', revision)
      data.set('text', text)
      data.set('file', file)
      const result = await post<{ take: Take }>('import', data)
      await onTake(result.take)
    })
  const generate = () =>
    task(async () => {
      if (!line || !confirm(t('cost') + '\n' + origin + ' · ' + voiceId + ' · ' + text.length)) return
      const result = await post<{ take: Take }>('generate', { revision, id: line.id, text, voiceId, confirm: true })
      await onTake(result.take)
    })
  const close = () => {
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
      ? t('linkCue') + '\n.aniwaffle/selection.json'
      : mode === 'packed'
        ? t('packed') + '\n.aniwaffle/selection.json'
        : t('apply') + '\n.aniwaffle/selection.json'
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
  return (
    <>
      <header>
        <div className="brand">
          <img className="brandMark" width="36" height="36" alt="" src={theme.logo} />
          <strong>Aniwaffle</strong> <span>Voice Studio</span>
        </div>
        <div className="project" title={project}>
          <Icon name="folder" />
          <span>{project}</span>
        </div>
        <button
          className={'connection ' + (origin ? 'online' : '')}
          title={origin ? t('connected') : t('connect')}
          disabled={!!origin}
          onClick={() => setModal('setup')}
        >
          <i />
          <Icon name="plug" />
          <span>{origin ? t('connected') : t('connect')}</span>
        </button>
        <ThemeSwitch t={t} theme={theme} />
        <nav aria-label={t('language')}>
          {languages.map((l, i) => (
            <button key={l} aria-pressed={lang === l} onClick={() => setLang(l)}>
              {languagesUI[i]}
            </button>
          ))}
        </nav>
        <button className="review" onClick={() => setModal('review')}>
          <Icon name="layers" />
          {t('review')} <b>{choices.length}</b>
        </button>
      </header>
      {theme.saveFailed && <div role="alert">{t('themeFailed')}</div>}
      {(syncError || error) && (
        <div className="error" role="alert">
          {syncError || error}
          <button onClick={reload}>{t('reload')}</button>
        </div>
      )}
      <main>
        <aside>
          <div className="row">
            <h2>
              <Icon name="list" />
              {t('library')} <small>{lines.length}</small>
            </h2>
            <select
              className="groupBy"
              value={grouping}
              aria-label={t('groupBy')}
              onChange={(e) => {
                setGrouping(e.currentTarget.value as Grouping)
                setClosed(new Set())
              }}
            >
              <option value="role">{t('byRole')}</option>
              <option value="scene">{t('byScene')}</option>
              <option value="script">{t('byScript')}</option>
            </select>
            <button className="icon" title={t('reload')} aria-label={t('reload')} onClick={reload}>
              <Icon name="reload" />
            </button>
          </div>
          <div className="searchBox">
            <Icon name="search" />
            <input
              type="search"
              ref={search}
              value={query}
              placeholder={t('search')}
              aria-label={t('search')}
              onChange={(e) => {
                setQuery(e.target.value)
                setClosed(new Set())
              }}
            />
          </div>
          <div className="tabs">
            {(['all', 'voice', 'selected'] as const).map((k) => (
              <button
                key={k}
                aria-pressed={filter === k}
                onClick={() => {
                  setFilter(k)
                  setClosed(new Set())
                }}
              >
                {t(k)}
              </button>
            ))}
          </div>
          <div className="rows">
            {!matches.length && <p className="nothing">{t('filterEmpty')}</p>}
            {groups.map((g) => (
              <div className="cueGroup" key={g.key}>
                {grouping !== 'script' && (
                  <button
                    className="groupHeading"
                    aria-expanded={!closed.has(g.key)}
                    onClick={() =>
                      setClosed((previous) => {
                        const next = new Set(previous)
                        if (!next.delete(g.key)) next.add(g.key)
                        return next
                      })
                    }
                  >
                    <Icon name="next" />
                    <span>{g.name || t(g.fallback)}</span>
                    <small>{g.lines.length}</small>
                  </button>
                )}
                {!closed.has(g.key) &&
                  g.lines.map((l, i) => (
                    <button
                      className="cue"
                      key={l.id}
                      title={l.path || l.source}
                      aria-current={l === line}
                      onClick={() => {
                        setId(l.id)
                        setError('')
                      }}
                    >
                      <span className="number">{String(g.offset + i + 1).padStart(2, '0')}</span>
                      <span className="caption">
                        <span>
                          <b>{grouping === 'role' && l.role ? l.scene || t(l.kind) : label(l)}</b>
                          {grouping === 'script' && <small>{l.scene || t(l.kind)}</small>}
                        </span>
                        <span>{l.text || l.path}</span>
                      </span>
                      {edits.get(JSON.stringify([l.id, l.path]))?.text !== undefined && (
                        <i className="dot" title={t('changed')} />
                      )}
                      {selected.has(l.id) && (
                        <span className="tick" title={t('selected')}>
                          <Icon name="check" />
                        </span>
                      )}
                    </button>
                  ))}
              </div>
            ))}
          </div>
          <footer>
            <span className="indicator" />
            {t(state.source === 'manifest' ? 'live' : 'auto')}
          </footer>
        </aside>
        {line ? (
          <article>
            <div className="row strip">
              <div className="title">
                <span className="takeNum">{shortId(index + 1)}</span>
                <h1>{label(line)}</h1>
                <span>{line.scene || t(line.kind)}</span>
              </div>
              <div className="step">
                <button className="icon" aria-label={t('prev')} disabled={!index} onClick={() => move(-1)}>
                  <Icon name="prev" />
                </button>
                <span>
                  {shortId(index + 1)} / {shortId(matches.length)}
                </span>
                <button
                  className="icon"
                  aria-label={t('next')}
                  disabled={index === matches.length - 1}
                  onClick={() => move(1)}
                >
                  <Icon name="next" />
                </button>
              </div>
            </div>
            <div className="work">
              <div className="monitor">
                <Scene key={JSON.stringify([line.id, line.visual, mediaVersion])} line={line} lines={lines} t={t} />
                <div className="path" title={[line.path, line.source].filter(Boolean).join(' · ')}>
                  <Icon name="film" />
                  <span>{line.source || line.path || line.id}</span>
                </div>
              </div>
              <div className="inspector">
                <div className="row scriptHeader">
                  <label htmlFor="dialogue">{t('edit')}</label>
                  {dirty && (
                    <button
                      className="link"
                      disabled={busy}
                      onClick={() => update({ text: undefined, original: undefined })}
                    >
                      {t('reset')}
                    </button>
                  )}
                  {!dirty && saved === identity && <small className="ok">{t('savedLine')}</small>}
                </div>
                <div className="textBox">
                  <textarea
                    id="dialogue"
                    value={text}
                    disabled={busy}
                    maxLength={5000}
                    placeholder={t('enter')}
                    onChange={(e) => {
                      setSaved('')
                      update(
                        e.target.value === line.text
                          ? { text: undefined, original: undefined }
                          : { text: e.target.value, original: edit.original ?? line.text },
                      )
                    }}
                    onKeyDown={(e) => {
                      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                        e.preventDefault()
                        void saveLine()
                      }
                    }}
                  />
                  <div className="row">
                    <small>{text.length} / 5000</small>
                    <button
                      className="saveLine"
                      title={t('saveHint')}
                      disabled={busy || !dirty || !!conflict || !!syncError || (!line.path && !text.trim())}
                      onClick={saveLine}
                    >
                      <Icon name="save" />
                      {t('saveLine')}
                    </button>
                  </div>
                </div>
                {conflict && (
                  <p className="warning">
                    {t('updated')} {line.text}
                  </p>
                )}
                <div className="row voiceHeader">
                  <label htmlFor="voice-id">{t('actor')}</label>
                  <button
                    className="link"
                    disabled={busy}
                    onClick={() => setModal(origin && state.designSupported ? 'design' : 'setup')}
                  >
                    <Icon name="spark" />
                    {t('design')}
                  </button>
                </div>
                <div className="voicePick">
                  <Icon name="mic" />
                  {knownVoice ? (
                    <select
                      id="voice-id"
                      aria-label={t('actor')}
                      value={voiceId}
                      title={voiceId}
                      onChange={(e) => update({ voiceId: e.target.value })}
                    >
                      {voices.map((v) => (
                        <option key={v.id} value={v.id}>
                          {v.label}
                        </option>
                      ))}
                      <option value="">{t('voiceId')}…</option>
                    </select>
                  ) : (
                    <input
                      id="voice-id"
                      aria-label={t('voiceId')}
                      placeholder={t('voiceId')}
                      value={voiceId}
                      list="voices"
                      onChange={(e) => update({ voiceId: e.target.value })}
                    />
                  )}
                  <datalist id="voices">
                    {voices.map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.label}
                      </option>
                    ))}
                  </datalist>
                  <button
                    disabled={busy}
                    onClick={() =>
                      !origin
                        ? setModal('setup')
                        : task(async () => {
                            const rows = await post<Voice[]>('voices', { revision })
                            setVoices(rows)
                            if (!rows.length) setError(t('noVoices'))
                            else if (!voiceId) update({ voiceId: rows[0]!.id })
                          })
                    }
                  >
                    {t('voices')}
                    {voices.length ? ' · ' + voices.length : ''}
                  </button>
                </div>
                <button
                  className="primary synth"
                  disabled={busy || !text.trim() || !!syncError}
                  onClick={() => {
                    if (!origin) {
                      setModal('setup')
                      return
                    }
                    if (!voiceId.trim()) {
                      document.getElementById('voice-id')?.focus()
                      setError(t('voiceRequired'))
                      return
                    }
                    void generate()
                  }}
                >
                  <Icon name="sound" />
                  {busy ? t('busy') : take || line.path ? t('regenerate') : t('generate')}
                </button>
              </div>
            </div>
            <div className="row mixHeader">
              <h2>{t('compare')}</h2>
              <div className="tools">
                {line.path && take && (
                  <button className="pair" disabled={!(originalSha256 && takeSha256)} onClick={playBoth}>
                    <Icon name="headphones" />
                    {paired ? t('stop') : t('pair')}
                  </button>
                )}
                <button className="import" disabled={busy} onClick={() => picker.current?.click()} title={t('drop')}>
                  <Icon name="upload" />
                  {t('import')}
                </button>
              </div>
            </div>
            {line.path ? (
              <section className="clip">
                <div className="row">
                  <strong>
                    <b>A</b>
                    {t('original')}
                  </strong>
                  <small>{file(line.path)}</small>
                </div>
                <Track
                  key={identity + state.audioRevision + mediaVersion}
                  track="a"
                  id={line.id}
                  path={line.path}
                  t={t}
                  onInteract={cancelPair}
                  onReady={setOriginalSha256}
                />
              </section>
            ) : (
              <section className="clip unvoiced">
                <strong>
                  <b>A</b>
                  {t('unvoiced')}
                </strong>
                <span>{line.source}</span>
              </section>
            )}
            <section
              className={'clip b' + (over ? ' over' : '')}
              onDragOver={(e) => {
                e.preventDefault()
                if (!busy) setOver(true)
              }}
              onDragLeave={(e) => {
                if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver(false)
              }}
              onDrop={(e) => {
                e.preventDefault()
                setOver(false)
                if (!busy) void addRecording(e.dataTransfer.files)
              }}
            >
              <div className="row version">
                <strong>
                  <b>B</b>
                  {t('take')}
                </strong>
                <input
                  type="file"
                  ref={picker}
                  hidden
                  accept=".wav,.mp3,.ogg,.flac,.m4a,.aac,.opus,.webm"
                  onChange={(e) => {
                    void addRecording(e.currentTarget.files)
                    e.currentTarget.value = ''
                  }}
                />
                {take && (
                  <select aria-label={t('take')} value={take.path} onChange={(e) => update({ take: e.target.value })}>
                    {line.takes.map((r, i) => (
                      <option value={r.path} key={r.path}>
                        {i + 1} · {r.label}
                        {choice?.take === r.path ? ' ✓' : ''}
                      </option>
                    ))}
                  </select>
                )}
              </div>
              {take ? (
                <>
                  <Track
                    key={identity + take.path + state.audioRevision + mediaVersion}
                    track="b"
                    id={line.id}
                    path={take.path}
                    t={t}
                    onInteract={cancelPair}
                    onReady={setTakeSha256}
                  />
                  {take.text !== text && (
                    <p className="alt">
                      {t('otherText')} · {take.text}
                    </p>
                  )}
                </>
              ) : (
                <button className="drop" disabled={busy} onClick={() => picker.current?.click()}>
                  {t('drop')}
                </button>
              )}
            </section>
            <div className="row action">
              <small className={changed ? 'warning' : ''}>
                {changed ? t('stale') : take && take.text !== text ? t('outdated') : t('note')}
              </small>
              <div className="takeActions">
                {!!choices.length && playButton}
                {take && (
                  <button
                    className={chosen ? 'selected' : 'primary'}
                    disabled={busy || (!chosen && !((!line.path || originalSha256) && takeSha256)) || !!syncError}
                    onClick={() => choose(line.id, chosen ? null : take.path)}
                  >
                    {chosen ? '✓ ' + t('clear') : t('choose')}
                  </button>
                )}
              </div>
            </div>
          </article>
        ) : (
          <article className="empty">
            <h2>{t('empty')}</h2>
            {!lines.length && <p>{t('emptyHint')}</p>}
          </article>
        )}
      </main>
      <footer>
        <span>{origin ? origin + (state.workspace ? ' · ' + state.workspace : '') : t('offline')}</span>
        <span>
          {matches.length} / {lines.length} · {t('library')}
        </span>
      </footer>
      {modal === 'setup' && (
        <Modal close={close}>
          <h2>{origin ? t('design') : t('connect')}</h2>
          {origin ? (
            <p>{t('noDesignCli')}</p>
          ) : (
            <>
              <p>{t('setupNote')}</p>
              <p>{t('setup')}</p>
              <pre>
                {
                  'npm install -g @aniwaffle/cli\naniwaffle login\naniwaffle organizations list\naniwaffle organizations use -f organizationId=WORKSPACE_ID'
                }
              </pre>
              <pre>{t('agentSetup')}</pre>
              <button onClick={() => copy(t('agentSetup'))}>{copied ? t('copied') : t('copy')}</button>
              {error && <p role="alert">{error}</p>}
            </>
          )}
          <button className="primary" onClick={close}>
            {t('close')}
          </button>
        </Modal>
      )}
      {modal === 'design' && line && (
        <Modal close={close}>
          <Design
            key={identity}
            t={t}
            line={line}
            revision={revision}
            text={text}
            onTake={onTake}
            onVoice={(id, name) => {
              update({ voiceId: id })
              setVoices((old) => [...old.filter((v) => v.id !== id), { id, label: name }])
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
    </>
  )
}
createRoot(document.getElementById('root')!).render(<App />)
