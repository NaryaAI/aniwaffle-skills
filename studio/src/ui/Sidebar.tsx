import { soundStatus } from './library'
import { useState } from 'react'
import type { Line, StudioState } from '../types'
import { Icon } from './Icons'
import { Portrait } from './Casting'
import type { Translate } from './language'
import type { CueGroup, Grouping } from './library'

interface Props {
  state: StudioState
  t: Translate
  casting: boolean
  groups: CueGroup[]
  line?: Line
  grouping: Grouping
  setGrouping: (g: Grouping) => void
  filter: string
  setFilter: (f: string) => void
  query: string
  setQuery: (q: string) => void
  go: (l: Line) => void
  modified: (l: Line) => boolean
  reload: () => void
  busy: boolean
}

export function Library({
  state,
  t,
  casting,
  groups,
  line,
  grouping,
  setGrouping,
  filter,
  setFilter,
  query,
  setQuery,
  go,
  modified,
  reload,
  busy,
}: Props) {
  const [searching, search] = useState(false)
  const [closed, collapse] = useState<string>()
  const { project, lines, choices } = state
  const selected = new Set(choices.map((c) => c.id))
  const members = new Map(state.cast.map((m) => [m.role, m]))
  const title = casting ? t('role') : t('library')
  return (
    <aside>
      <div className="project">
        <div className="line">
          <Icon name="folder" />
          <b title={project}>{project}</b>
          <button className="icon reload" disabled={busy} title={t('reload')} aria-label={t('reload')} onClick={reload}>
            <Icon name="reload" />
          </button>
        </div>
        {(choices.length > 0 || lines.some((l) => l.takes.length)) && (
          <>
            <div className="summary">
              <span>{t('progress')}</span>
              <span>
                {choices.length} / {lines.length} {t('lines')}
              </span>
            </div>
            <progress className="progress" aria-label={t('progress')} value={choices.length} max={lines.length || 1} />
          </>
        )}
      </div>
      <div className="listHead line">
        {searching || query ? (
          <input
            type="search"
            disabled={busy}
            className="query"
            autoFocus
            aria-label={t('search')}
            placeholder={t('search')}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        ) : (
          <>
            <span>
              {title}
              {casting && <em>{groups.length}</em>}
            </span>
            {!casting && (
              <select
                className="groupBy"
                disabled={busy}
                aria-label={t('groupBy')}
                value={grouping}
                onChange={(e) => {
                  setGrouping(e.target.value as Grouping)
                  collapse(undefined)
                }}
              >
                <option value="role">{t('byRole')}</option>
                <option value="scene">{t('byScene')}</option>
                <option value="script">{t('byScript')}</option>
              </select>
            )}
          </>
        )}
        <button
          className="icon"
          disabled={busy}
          aria-label={t('search')}
          onClick={() => {
            search(!searching && !query)
            setQuery('')
          }}
        >
          <Icon name={searching || query ? 'close' : 'search'} />
        </button>
      </div>
      {!casting && (choices.length > 0 || filter !== 'all') && (
        <div className="segments filters">
          {(['all', 'unselected', 'selected'] as const).map((f) => (
            <button
              key={f}
              disabled={busy}
              aria-pressed={f === filter}
              onClick={() => {
                setFilter(f)
                collapse(undefined)
              }}
            >
              {t(f)}
            </button>
          ))}
        </div>
      )}
      <div className="castList">
        {!groups.length && <p className="muted">{t('filterEmpty')}</p>}
        {groups.map((group) => {
          const active = !!line && group.lines.includes(line)
          const name = group.name || t(group.fallback)
          const member = grouping === 'role' && group.name ? members.get(group.name) : undefined
          const open =
            !casting && (grouping === 'script' || !!query || filter === 'selected' || (active && closed !== line.id))
          const actors = grouping === 'role' && !!group.name
          return (
            <div className="castGroup" key={group.key}>
              {grouping !== 'script' && (
                <button
                  className="actor"
                  aria-current={active}
                  aria-expanded={casting ? undefined : open}
                  disabled={busy}
                  onClick={() => {
                    if (active && !casting && !query && filter !== 'selected') {
                      collapse(open ? line.id : undefined)
                      return
                    }
                    collapse(undefined)
                    go(group.lines[0])
                  }}
                >
                  {actors ? (
                    <Portrait member={member} name={name} />
                  ) : (
                    <Icon name={grouping === 'scene' ? 'film' : 'sound'} />
                  )}
                  <span className="actorTitle">
                    <b title={name}>{name}</b>
                    {actors && (
                      <span className={member?.voiceId ? '' : 'empty'}>
                        {(member?.voiceId || group.lines.some((l) => l.path)) && <Icon name="sound" />}
                        {casting
                          ? member?.voiceId
                            ? member.label || member.voiceId
                            : t('noDefault')
                          : t(soundStatus(group.lines))}
                      </span>
                    )}
                  </span>
                  <span className="actorCount">
                    {casting
                      ? group.lines.length + ' ' + t(group.lines.length === 1 ? 'oneLine' : 'lines')
                      : group.lines.length}
                  </span>
                </button>
              )}
              {open && (
                <div className="cues">
                  {group.lines.map((l, i) => (
                    <button
                      key={l.id}
                      disabled={busy}
                      className="cue"
                      aria-current={l === line}
                      title={[l.role, l.scene, l.text, l.path || l.source].filter(Boolean).join(' · ')}
                      onClick={() => go(l)}
                    >
                      <small>{String(i + 1).padStart(2, '0')}</small>
                      <span>
                        {grouping !== 'role' && l.role ? l.role + ' · ' : ''}
                        {l.text || l.path || l.id}
                      </span>
                      {modified(l) && <i className="dot" title={t('changed')} />}
                      {selected.has(l.id) ? <Icon name="check" /> : l.takes.length > 0 ? <Icon name="sound" /> : null}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )
        })}
      </div>
      {state.origin && (
        <div className="sessionLabel" title={state.workspace}>
          <i />
          {state.workspaceName || t('connected')}
        </div>
      )}
    </aside>
  )
}
