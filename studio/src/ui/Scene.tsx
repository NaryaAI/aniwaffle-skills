import { useEffect, useRef, useState } from 'react'
import type { Choice, Line, Take } from '../types'
import type { Translate } from './language'
import { request } from './api'
import { Icon } from './Icons'
import { Track } from './Track'

interface Props {
  help: () => void
  lines: Line[]
  line: Line
  t: Translate
  choice?: Choice
  sample?: Take
  replay?: { id: string; path: string }
}

export function Scene({ help, lines, line, choice, sample, replay, t }: Props) {
  const [media, setMedia] = useState<{ url: string; video: boolean }>()
  const [failed, setFailed] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  const video = useRef<HTMLVideoElement>(null)
  const visual = line.visual
  const chosen = choice?.path === line.path ? line.takes.find((take) => take.path === choice.take) : undefined
  const current = chosen ?? (line.path ? undefined : line.takes.at(-1))
  const audition = !current && !line.path ? sample : undefined
  const target = current?.path ?? line.path ?? audition?.path
  const originalOnly = !!line.path && !line.takes.length
  const [playing, setPlaying] = useState('')
  const [paused, setPaused] = useState(true)
  const [waiting, setWaiting] = useState(false)
  const [bad, setBad] = useState(false)
  const [silentMotion, setSilentMotion] = useState(false)
  const playingTrack = useRef<HTMLAudioElement | null>(null)
  const otherTake = playing && playing !== target ? line.takes.find((take) => take.path === playing) : undefined
  const label =
    playing && playing === line.path
      ? t('original')
      : otherTake
        ? t('takeNo') + ' ' + (line.takes.indexOf(otherTake) + 1) + ' · ' + otherTake.label
        : chosen
          ? t('chosen') + ' · ' + chosen.label
          : line.path
            ? t('original')
            : current
              ? t('newest') + ' · ' + current.label
              : audition
                ? t('sample') + ' · ' + audition.label
                : t('pictureOnly')
  useEffect(() => {
    if (!visual) return
    const control = new AbortController()
    let url = ''
    request('visual?' + new URLSearchParams({ id: line.id, path: visual.path }), undefined, control.signal)
      .then((res) => res.blob())
      .then((blob) => {
        if (control.signal.aborted) return
        url = URL.createObjectURL(blob)
        setMedia({ url, video: blob.type.startsWith('video/') })
      })
      .catch(() => {
        if (!control.signal.aborted) setFailed(true)
      })
    return () => {
      control.abort()
      if (url) URL.revokeObjectURL(url)
    }
  }, [line.id, visual?.path])

  // The waveform, keyboard playback and scene all use the same audio element.
  // Its playhead is authoritative. Hold the final frame for a longer reading.
  function align(audio: HTMLAudioElement, exact = false) {
    const clip = video.current
    if (!clip || !clip.readyState || !Number.isFinite(clip.duration)) return
    const time = Math.min(audio.currentTime, clip.duration)
    if (exact || Math.abs(clip.currentTime - time) > 0.12) clip.currentTime = time
    if (audio.paused || audio.ended || time >= clip.duration) clip.pause()
    else if (clip.paused) void clip.play().catch(() => {})
  }
  const audioFor = (path: string) =>
    Array.from(ref.current?.closest('article')?.querySelectorAll('audio[data-clip]') ?? []).find(
      (a): a is HTMLAudioElement => a instanceof HTMLAudioElement && a.dataset.clip === path,
    )
  function resetPlayback() {
    playingTrack.current?.pause()
    playingTrack.current = null
    setPaused(true)
    setPlaying('')
    video.current?.pause()
  }
  useEffect(() => {
    const desk = ref.current!.closest('article')!
    function follow(event: Event) {
      const audio = event.target
      if (!(audio instanceof HTMLAudioElement) || !audio.dataset.clip) return
      if (
        event.type === 'play' ||
        (event.type === 'seeking' &&
          audio.paused &&
          !audio.ended &&
          (!playingTrack.current || playingTrack.current.paused))
      ) {
        setPaused(audio.paused)
        playingTrack.current = audio
        setPlaying(audio.dataset.clip)
        setBad(false)
      }
      if (playingTrack.current !== audio) return
      if (event.type === 'pause' || event.type === 'ended' || event.type === 'error') {
        video.current?.pause()
        setPaused(true)
        // A paused comparison keeps its own playhead, even when another
        // recording is selected for the game. Replay returns to that choice.
        if (event.type !== 'pause' || audio.ended) {
          setPlaying('')
          playingTrack.current = null
        }
      } else align(audio, event.type === 'seeking' || event.type === 'play')
    }
    // Filtering or unstarring can unmount the audition without changing the
    // selected take. The desk cannot observe a detached element's pause event.
    const removed = new MutationObserver(() => {
      if (playingTrack.current && !playingTrack.current.isConnected) resetPlayback()
    })
    removed.observe(desk, { childList: true, subtree: true })
    const events = ['play', 'pause', 'ended', 'seeking', 'timeupdate', 'error']
    for (const name of events) desk.addEventListener(name, follow, true)
    return () => {
      removed.disconnect()
      for (const name of events) desk.removeEventListener(name, follow, true)
      playingTrack.current?.pause()
    }
  }, [])
  useEffect(() => {
    setBad(false)
    if (playingTrack.current && (playingTrack.current.dataset.clip !== target || !playingTrack.current.isConnected)) {
      resetPlayback()
    }
    if (!target) return
    const a = audioFor(target)
    if (!a) return
    const update = () => {
      setWaiting(!a.error && a.readyState < 2)
      setBad(!!a.error)
    }
    update()
    a.addEventListener('loadeddata', update)
    a.addEventListener('error', update)
    return () => {
      a.removeEventListener('loadeddata', update)
      a.removeEventListener('error', update)
    }
  }, [target, audition?.path, originalOnly])
  useEffect(() => {
    const clip = video.current
    if (!clip) return
    if (!target) void clip.play().catch(() => {})
    else if (playingTrack.current) align(playingTrack.current, true)
    else {
      clip.pause()
      clip.currentTime = 0
    }
  }, [target, media])
  function play(restart = false) {
    const clip = video.current
    if (!target) {
      if (!clip) return
      if (restart) clip.currentTime = 0
      if (!restart && !clip.paused) clip.pause()
      else void clip.play().catch(() => {})
      return
    }
    const audio = !restart && playingTrack.current?.isConnected ? playingTrack.current : audioFor(target)
    if (!audio) return
    const pause = !restart && !audio.paused
    document.dispatchEvent(new Event('studio:pause'))
    if (pause) {
      audio.pause()
      return
    }
    if (restart || audio.ended) audio.currentTime = 0
    void audio.play().catch((e) => {
      if (e.name !== 'AbortError') setBad(true)
    })
  }
  const previous = useRef(replay)
  useEffect(() => {
    if (!replay) previous.current = undefined
    else if (replay !== previous.current && replay.id === line.id && replay.path === target) {
      previous.current = replay
      play(true)
    }
  }, [replay, target])
  const i = lines.indexOf(line)
  const active = target ? !!playing && !paused : silentMotion
  const playable = target ? !!playing || (!bad && !waiting) : !!media?.video
  return (
    <div className="screen" ref={ref}>
      {visual && !failed ? (
        <>
          {media?.video ? (
            <video
              ref={video}
              muted
              playsInline
              preload="auto"
              loop={!target}
              src={media.url}
              onLoadedMetadata={() => {
                if (playingTrack.current) align(playingTrack.current, true)
              }}
              onPlay={() => setSilentMotion(true)}
              onPause={() => setSilentMotion(false)}
              onClick={() => {
                if (playable) play()
              }}
              onError={() => setFailed(true)}
            />
          ) : media ? (
            <img
              src={media.url}
              alt={line.scene || t(visual.kind)}
              onClick={() => {
                if (playable) play()
              }}
              onError={() => setFailed(true)}
            />
          ) : (
            <span>{t('busy')}</span>
          )}
          <div className="slate" title={visual.path}>
            <Icon name="film" />
            {t(visual.kind)}
          </div>
          <button
            className="expand"
            aria-label={t('expand')}
            onClick={() =>
              document.fullscreenElement ? document.exitFullscreen() : ref.current?.requestFullscreen?.()
            }
          >
            <Icon name="maximize" />
          </button>
        </>
      ) : (
        <div className="script">
          <div className="missingScene">
            <Icon name="film" />
            <span>{failed ? t('missingMedia') : t('missingScene')}</span>
            <button className="fixScene" onClick={help}>
              {t('sceneHelp')}
              <Icon name="next" />
            </button>
          </div>
          {lines.slice(Math.max(0, i - 1), i + 2).map((c) => (
            <p key={c.id} className={c === line ? 'now' : ''}>
              <b>{c.role || c.id}</b> {c.text || c.path}
            </p>
          ))}
        </div>
      )}
      {audition && (
        <div hidden>
          <Track key={audition.path} id={line.id} path={audition.path} track="b" t={t} />
        </div>
      )}
      {originalOnly && line.path ? (
        <div className="original sourceTransport">
          <Track scene id={line.id} path={line.path} track="a" t={t} title={t('original')}>
            <b>{t('original')}</b>
          </Track>
          <button
            className="sceneReplay"
            onClick={() => play(true)}
            disabled={!playable}
            title={t('replayScene')}
            aria-label={t('replayScene')}
          >
            <Icon name="reload" />
          </button>
        </div>
      ) : (
        (target || visual) && (
          <div className="sceneBar">
            <button className="scenePlay" disabled={!playable} onClick={() => play()} aria-pressed={active}>
              <Icon name={active ? 'pause' : 'play'} />
              {t(active ? 'pause' : target ? 'previewScene' : 'watchScene')}
            </button>
            <span title={label}>{bad ? t('badAudio') : label}</span>
            <button
              className="sceneReplay"
              disabled={!playable}
              onClick={() => play(true)}
              title={t('replayScene')}
              aria-label={t('replayScene')}
            >
              <Icon name="reload" />
            </button>
          </div>
        )
      )}
    </div>
  )
}
