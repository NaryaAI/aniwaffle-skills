import { useEffect, useRef, useState, useId, type ReactNode } from 'react'
import type { Translate } from './language'
import { request } from './api'

interface Props {
  children?: ReactNode
  onStart?: () => void
  title?: string
  autoplay?: boolean
  track: 'a' | 'b'
  id: string
  path: string
  onInteract?: () => void
  onReady?: (hash: string) => void
  t: Translate
}
const time = (n: number) => Math.floor(n / 60) + ':' + (n % 60).toFixed(1).padStart(4, '0')

async function waveform(blob: Blob) {
  const ctx = new OfflineAudioContext(1, 1, 12000)
  const audio = await ctx.decodeAudioData(await blob.arrayBuffer())
  const data = audio.getChannelData(0)
  const width = Math.ceil(data.length / 128)
  const bars = Array.from({ length: 128 }, (_, i) => {
    let peak = 0
    for (let j = i * width; j < Math.min((i + 1) * width, data.length); j++) peak = Math.max(peak, Math.abs(data[j]!))
    return peak
  })
  const max = Math.max(0.001, ...bars)
  return bars
    .map((peak, i) => {
      const h = 1 + 17 * Math.pow(peak / max, 0.72)
      return 'M' + (i * 4 + 2) + ' ' + (20 - h).toFixed(1) + 'v' + (2 * h).toFixed(1)
    })
    .join('')
}

export function Track({ track, id, path, t, onReady, onInteract, children, onStart, title, autoplay }: Props) {
  const ref = useRef<HTMLAudioElement>(null)
  const clip = useId()
  const ready = useRef(onReady)
  ready.current = onReady
  const playOnce = useRef(autoplay)
  const audioHash = useRef('')
  const [src, setSrc] = useState('')
  const [wave, setWave] = useState('')
  const [playing, setPlaying] = useState(false)
  const [failed, setFailed] = useState(false)
  const [position, setPosition] = useState(0)
  const [duration, setDuration] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    const params = new URLSearchParams({ id })
    if (track === 'b') params.set('take', path)
    let url = ''
    const audio = ref.current!
    ready.current?.('')
    request('audio?' + params, undefined, controller.signal)
      .then((r) => {
        audioHash.current = r.headers.get('X-Audio-SHA256') ?? ''
        return r.blob()
      })
      .then((blob) => {
        if (controller.signal.aborted) return
        url = URL.createObjectURL(blob)
        setSrc(url)
        if (blob.size <= 12 * 1024 * 1024)
          waveform(blob)
            .then((w) => {
              if (!controller.signal.aborted) setWave(w)
            })
            .catch(() => {})
      })
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true)
      })
    return () => {
      controller.abort()
      audio.pause()
      if (url) URL.revokeObjectURL(url)
    }
  }, [id, path, track])
  const error = () => {
    setFailed(true)
    ready.current?.('')
  }
  return (
    <div className="transport">
      <audio
        ref={ref}
        src={src || undefined}
        preload="auto"
        onCanPlay={(e) => {
          ready.current?.(audioHash.current)
          if (playOnce.current) {
            playOnce.current = false
            void e.currentTarget.play().catch(() => {})
          }
        }}
        onError={error}
        onPlay={(e) => {
          onStart?.()
          for (const audio of document.querySelectorAll('audio')) if (audio !== e.currentTarget) audio.pause()
          const video = e.currentTarget.closest('article')?.querySelector('video')
          if (video?.readyState) {
            video.currentTime = 0
            void video.play().catch(() => {})
          }
          setPlaying(true)
        }}
        onPause={() => setPlaying(false)}
        onTimeUpdate={(e) => setPosition(e.currentTarget.currentTime)}
        onDurationChange={(e) => setDuration(Number.isFinite(e.currentTarget.duration) ? e.currentTarget.duration : 0)}
      />
      <button
        className="play"
        data-play={track}
        disabled={!src || failed}
        aria-label={t(playing ? 'pause' : 'listen') + ' ' + (title || track.toUpperCase())}
        onClick={() => {
          onInteract?.()
          if (playing) ref.current?.pause()
          else ref.current?.play().catch(error)
        }}
      >
        <svg width="18" height="18" viewBox="0 0 18 18">
          <path fill="currentColor" d={playing ? 'M4 3h4v12H4zm6 0h4v12h-4z' : 'M5 2l11 7-11 7z'} />
        </svg>
      </button>
      {children}
      {failed ? (
        <span role="alert">{t('badAudio')}</span>
      ) : (
        <div className="wave">
          <svg viewBox="0 0 512 40" preserveAspectRatio="none">
            <defs>
              <clipPath id={clip}>
                <rect width={duration ? (512 * position) / duration : 0} height="40" />
              </clipPath>
            </defs>
            <path
              d={wave || 'M0 20H512'}
              stroke="currentColor"
              opacity=".42"
              strokeWidth="2.45"
              strokeLinecap="round"
            />
            <path
              d={wave}
              stroke="currentColor"
              strokeWidth="2.45"
              strokeLinecap="round"
              clipPath={'url(#' + clip + ')'}
            />
            {duration > 0 && position > 0 && (
              <path d={'M' + (512 * position) / duration + ' 0v40'} stroke="var(--ink)" strokeWidth="1.4" />
            )}
          </svg>
          <input
            type="range"
            min="0"
            max={duration || 1}
            step=".01"
            value={position}
            aria-label={(title || track.toUpperCase()) + ' · ' + time(position)}
            onChange={(e) => {
              if (ref.current && duration) ref.current.currentTime = Number(e.target.value)
            }}
          />
        </div>
      )}
      <time>{time(playing ? position : duration)}</time>
      {src && (
        <a href={src} download={path.split('/').pop()} title={t('download')} aria-label={t('download')}>
          <svg width="18" height="18" viewBox="0 0 24 24">
            <path stroke="currentColor" strokeWidth="1.8" fill="none" d="M12 3v13m-5-5 5 5 5-5M4 16v5h16v-5" />
          </svg>
        </a>
      )}
    </div>
  )
}
