import { useEffect, useRef, useState } from 'react'
import type { Line } from '../types'
import type { Translate } from './language'
import { request } from './api'
import { Icon } from './Icons'

export function Scene({ lines, line, t }: { lines: Line[]; line: Line; t: Translate }) {
  const [media, setMedia] = useState<{ url: string; video: boolean }>()
  const [failed, setFailed] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  const visual = line.visual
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
  const i = lines.indexOf(line)
  return (
    <div className="screen" ref={ref}>
      {visual && !failed ? (
        <>
          {media?.video ? (
            <video controls muted playsInline loop autoPlay src={media.url} onError={() => setFailed(true)} />
          ) : media ? (
            <img src={media.url} alt={line.scene || t(visual.kind)} onError={() => setFailed(true)} />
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
          <small>{failed ? t('missingMedia') : t('noFrame')}</small>
          {lines.slice(Math.max(0, i - 1), i + 2).map((c) => (
            <p key={c.id} className={c === line ? 'now' : ''}>
              <b>{c.role || c.id}</b> {c.text || c.path}
            </p>
          ))}
        </div>
      )}
    </div>
  )
}
