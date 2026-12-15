import type { Line, Project } from './types'

// Voice IDs on lines are deliberate overrides, including any in older manifests.
// A previous interpretation or uploaded file never changes the casting decision.
export function roleOf(line: Line) {
  return line.kind === 'voice' ? line.role.trim() : ''
}

export function voiceFor(project: Project, line: Line) {
  return line.voiceId || project.cast.find((entry) => entry.role === roleOf(line))?.voiceId || ''
}

export function sampleFor(line: Line, voiceId: string) {
  if (!voiceId) return
  return line.auditions
    .slice()
    .reverse()
    .find((t) => t.voiceId === voiceId && t.text === line.text)
}

// A batch may fill an empty cue only. Never spend credits a second time on a
// matching audition, or overwrite an existing performance or translation.
export function batchLines(project: Project, role: string) {
  const voiceId = project.cast.find((entry) => entry.role === role)?.voiceId
  if (!role || !voiceId || voiceId.startsWith('local:')) return []
  const selected = new Set(project.choices.map((choice) => choice.id))
  return project.lines.filter(
    (line) =>
      roleOf(line) === role &&
      !line.voiceId &&
      line.text.trim() &&
      !line.path &&
      !line.takes.length &&
      !selected.has(line.id) &&
      !sampleFor(line, voiceId) &&
      (line.originalText === undefined || line.originalText === line.text),
  )
}
