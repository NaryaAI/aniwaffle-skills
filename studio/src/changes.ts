import { randomUUID } from 'node:crypto'
import { extname } from 'node:path'
import { stat, writeFile } from 'node:fs/promises'
import { check, history, selection, list, record, revision, sha, str, type StudioProject } from './project'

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

async function plan(store: StudioProject) {
  const project = await store.load()
  check(project.choices.length, 'Choose at least one take first.')
  check(
    project.mode === 'files',
    'Packed project. Ask the current coding agent to apply .aniwaffle/selection.json with the project adapter.',
  )
  return project.choices.map((choice) => {
    check(
      choice.path && choice.originalSha256,
      'No original recording. Ask your agent to add the first voice cue to the game: ' + choice.id,
    )
    const line = project.lines.find((l) => l.id === choice.id && l.path === choice.path)
    const take = line?.takes.find((t) => t.path === choice.take)
    check(line && take && take.text === choice.text, 'Selection changed. Review ' + choice.id)
    check(
      project.lines.filter((l) => l.path === choice.path).length === 1 &&
        !project.lines.some((l) => l.path === choice.take),
      'Shared audio. Ask your agent to resolve references before applying ' + choice.id,
    )
    check(
      extname(choice.path).toLowerCase() === extname(choice.take).toLowerCase(),
      'Different containers. Ask your agent to convert the take to match ' + choice.path + ' first.',
    )
    return { path: target(choice.path), take: choice.take, before: choice.originalSha256, after: choice.takeSha256 }
  })
}

async function restorePlan(store: StudioProject): Promise<Change[]> {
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

// Both operations preview by default. The confirmation identifies the exact paths
// and bytes reviewed in the terminal, independently of browser state.
export async function changeFiles(store: StudioProject, undo: boolean, confirm?: unknown) {
  const files = undo ? await restorePlan(store) : await plan(store)
  const action = undo ? 'undo' : 'apply'
  const fingerprint = revision({ action, files })
  for (const file of files) await verify(store, file)
  if (confirm === undefined) return { action, files, confirm: fingerprint, preview: true }
  check(confirm === fingerprint, 'Plan changed. Preview it again.')
  const run = randomUUID()
  if (!undo) {
    for (const [i, file] of files.entries()) {
      const path = await store.file(backup(run, i, file.path), true)
      await writeFile(path, (await verify(store, file)).before, { flag: 'wx', mode: 0o600 })
    }
    await store.write(history, { run, files, state: 'pending' })
  }
  for (const file of files) {
    const { after } = await verify(store, file)
    const mode = (await stat(await store.file(file.path))).mode & 0o777
    await store.replace(file.path, after, mode)
  }
  await store.write(history, { run, files, state: undo ? 'undone' : 'applied' })
  if (!undo) {
    const saved = await store.read(selection)
    // A completed batch must not leave old hashes queued for the next apply.
    if (saved)
      await store.write(selection, {
        ...saved,
        lines: list(saved.lines, 'selection').filter((raw) => {
          const item = record(raw)
          return !files.some(
            (file) =>
              file.path === item.path &&
              file.take === item.take &&
              file.before === item.originalSha256 &&
              file.after === item.takeSha256,
          )
        }),
      })
  }
  return { action, files, preview: false }
}
