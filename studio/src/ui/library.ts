import { roleOf } from '../casting'
import type { Line } from '../types'

export type Grouping = 'role' | 'scene' | 'script'
export interface CueGroup {
  key: string
  name: string
  fallback: 'noRole' | 'noScene' | Line['kind']
  lines: Line[]
  offset: number
}

// Preserve first appearance of each group and the script order within it.
// The project's array stays in narrative order for the surrounding dialogue.
export function groupCues(lines: Line[], by: Grouping) {
  const buckets = new Map<string, CueGroup>()
  for (const line of lines) {
    const name = by === 'script' ? '' : by === 'role' ? roleOf(line) : line.scene.trim()
    const fallback = by === 'scene' ? 'noScene' : line.kind === 'voice' ? 'noRole' : line.kind
    const key = by === 'script' ? by : JSON.stringify([by, name || null, name ? '' : fallback])
    let group = buckets.get(key)
    if (!group) {
      group = { key, name, fallback, lines: [], offset: 0 }
      buckets.set(key, group)
    }
    group.lines.push(line)
  }
  const groups = [...buckets.values()]
  let offset = 0
  for (const group of groups) {
    group.offset = offset
    offset += group.lines.length
  }
  return groups
}

// A source performance and a synthesis voice are independent facts.
export function soundStatus(lines: Line[]) {
  if (lines.some((l) => l.path)) return 'sourceAudio'
  if (lines.some((l) => l.takes.length)) return 'importedAudio'
  return 'noAudio'
}
