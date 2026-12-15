import type { Project } from './types'

// Only import loose speech when the asset names supply a positive signal.
// For opaque IDs the agent must use the script or actual playback references.
const other =
  /(?:^|[^a-z])(?:ui|menu|sfx|fx|se|bgs|bgm|music|mus|ost|soundtrack|effects?|soundeffects?|ambience|ambient|amb|foley|jingles?|loops?|audioeffects?)(?:$|[^a-z])|音效|音乐|音楽|効果音|环境音|環境音/i
const speech =
  /(?:^|[^a-z])(?:vo|vox|voices?|voiceovers?|dialogues?|dialogs?|dlg|speech|spoken|narration|narrator|talk|lines?|dubbing|dialogueaudio|voiceacting)(?:$|[^a-z])|台词|台詞|配音|对白|對白|ボイス|セリフ|音声/i
const splitWords = (path: string) => path.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/([A-Z])([A-Z][a-z])/g, '$1 $2')
export function isOtherAudio(path: unknown) {
  return typeof path === 'string' && (other.test(path) || other.test(splitWords(path)))
}
export function likelyDialogue(path: string) {
  return !isOtherAudio(path) && (speech.test(path) || speech.test(splitWords(path)))
}

// Keep the revision tied to the whole manifest. Excluded entries must survive
// edits and still protect shared audio when the creator applies a selection.
export function dialogueOnly(project: Project): Project {
  const lines = project.lines.filter((l) => l.kind === 'voice')
  const ids = new Set(lines.map((l) => l.id))
  const roles = new Set(lines.map((l) => l.role.trim()))
  return {
    ...project,
    lines,
    choices: project.choices.filter((c) => ids.has(c.id)),
    cast: project.cast.filter((m) => roles.has(m.role)),
  }
}
