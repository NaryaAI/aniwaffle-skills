import { dialogueOnly } from './dialogue'
import { randomUUID } from 'node:crypto'
import { extname } from 'node:path'
import { stat, writeFile } from 'node:fs/promises'
import type { Project } from './types'
import { check, history, indexes, list, record, revision, sha, str, type StudioProject } from './project'

interface Change {
  path: string
  take: string
  before: string
  after: string
}

function target(path: string) {
  check(
    !path.toLowerCase().startsWith('.aniwaffle/'),
    'Apply to game files only. Use the project adapter for packed audio.',
  )
  return path
}

// Treat spelling variants conservatively on case-insensitive macOS volumes.
const mediaKey = (path: string) => path.normalize('NFC').toLowerCase()
async function referenceGuard(store: StudioProject, project: Project) {
  const originals = new Map<string, number>()
  const linked = new Set<string>()
  for (const path of await store.inactiveRecordingPaths(project)) linked.add(mediaKey(path))
  for (const line of project.lines) {
    if (line.path) {
      const key = mediaKey(line.path)
      originals.set(key, (originals.get(key) ?? 0) + 1)
    }
    for (const take of [...line.takes, ...line.auditions]) linked.add(mediaKey(take.path))
    if (line.visual) linked.add(mediaKey(line.visual.path))
  }
  return (path: string, take?: string) => {
    const key = mediaKey(path)
    check(
      (originals.get(key) ?? 0) <= 1 && !linked.has(key) && (!take || !originals.has(mediaKey(take))),
      'Shared audio. Ask your agent to resolve references before replacing ' + path,
    )
  }
}

async function plan(store: StudioProject, full: Project) {
  const project = dialogueOnly(full)
  const byId = new Map(project.lines.map((l) => [l.id, l]))
  check(project.choices.length, 'Choose at least one take first.')
  check(
    project.mode === 'files',
    'Packed project. Ask the current coding agent to apply verified dialogue choices with the project adapter.',
  )
  const guard = await referenceGuard(store, full)
  return project.choices.map((choice) => {
    check(
      choice.path && choice.originalSha256,
      'No original recording. Ask your agent to add the first voice cue to the game: ' + choice.id,
    )
    const line = byId.get(choice.id)
    const take = line?.takes.find((t) => t.path === choice.take)
    check(
      line && line.path === choice.path && take && take.text === choice.text,
      'Selection changed. Review ' + choice.id,
    )
    guard(choice.path, choice.take)
    check(
      extname(choice.path).toLowerCase() === extname(choice.take).toLowerCase(),
      'Different containers. Ask your agent to convert the take to match ' + choice.path + ' first.',
    )
    return {
      id: choice.id,
      script: line.text,
      recorded: take.text,
      path: target(choice.path),
      take: choice.take,
      before: choice.originalSha256,
      after: choice.takeSha256,
    }
  })
}

async function restorePlan(store: StudioProject, project: Project): Promise<Change[]> {
  const guard = await referenceGuard(store, project)
  const previous = await store.read(history)
  check(previous && previous.state !== 'undone', 'No pending backup to restore.')
  const run = str(previous.run, 'backup id', 36)
  check(/^[0-9a-f-]{36}$/.test(run), 'Invalid backup id.')
  const changes: Change[] = []
  for (const [i, raw] of list(previous.files, 'backup files').entries()) {
    const entry = record(raw)
    const path = target(str(entry.path, 'path', 1024))
    // A failed or interrupted apply may have left only part of the batch in place.
    if (sha(await store.bytes(path)) === entry.before) continue
    guard(path)
    changes.push({
      path,
      take: backup(run, i, path),
      before: str(entry.after, 'hash', 64),
      after: str(entry.before, 'hash', 64),
    })
  }
  check(changes.length, 'All originals are already restored.')
  return changes
}

const backup = (run: string, i: number, path: string) => '.aniwaffle/backups/' + run + '/' + i + extname(path)

async function verify(store: StudioProject, change: Change) {
  const before = await store.bytes(change.path)
  const after = await store.bytes(change.take)
  check(sha(before) === change.before && sha(after) === change.after, 'Audio changed since review: ' + change.path)
  return { before, after }
}

// Old Studio versions only recorded the current choice. When applying one
// of those choices, keep it in history before clearing the approval.
async function afterApply(store: StudioProject, files: Change[], selection: string) {
  const saved = await store.read(selection)
  if (!saved) return
  const marks = list(saved.marks ?? [], 'recording marks').map(record)
  const lines = list(saved.lines, 'selection').filter((raw) => {
    const item = record(raw)
    if (
      !files.some(
        (file) =>
          file.path === item.path &&
          file.take === item.take &&
          file.before === item.originalSha256 &&
          file.after === item.takeSha256,
      )
    )
      return true
    let entry = marks.find((m) => m.id === item.id && m.original === item.path)
    if (!entry) {
      entry = { id: item.id, original: item.path }
      marks.push(entry)
    }
    const used = list(entry.used ?? [], 'previous takes')
    if (!used.includes(item.take)) entry.used = list([item.take, ...used], 'previous takes')
    return false
  })
  return { ...saved, lines, marks: list(marks, 'recording marks') }
}

// Both operations preview by default. The confirmation identifies the exact paths
// and bytes reviewed in the terminal, independently of browser state.
export async function changeFiles(store: StudioProject, undo: boolean, confirm?: unknown) {
  const project = await store.load()
  const files = undo ? await restorePlan(store, project) : await plan(store, project)
  const action = undo ? 'undo' : 'apply'
  const fingerprint = revision({ action, files, revision: project.revision })
  for (const file of files) await verify(store, file)
  if (confirm === undefined) return { action, files, confirm: fingerprint, preview: true }
  check(confirm === fingerprint, 'Plan changed. Preview it again.')
  const { selection } = indexes(project)
  const remaining = undo ? undefined : await afterApply(store, files, selection)
  const run = randomUUID()
  const journal = files.map(({ path, take, before, after }) => ({ path, take, before, after }))
  if (!undo) {
    for (const [i, file] of files.entries()) {
      const path = await store.file(backup(run, i, file.path), true)
      await writeFile(path, (await verify(store, file)).before, { flag: 'wx', mode: 0o600 })
    }
    await store.write(history, { run, files: journal, state: 'pending' })
  }
  for (const file of files) {
    const { after } = await verify(store, file)
    const mode = (await stat(await store.file(file.path))).mode & 0o777
    await store.replace(file.path, after, mode)
  }
  await store.write(history, { run, files: journal, state: undo ? 'undone' : 'applied' })
  if (remaining) await store.write(selection, remaining)
  return { action, files, preview: false }
}
