import { randomUUID } from 'node:crypto'
import { lstat, readFile, rm, writeFile } from 'node:fs/promises'
import { basename, extname } from 'node:path'
import { assertRevision, check, str, type StudioProject } from './project'
import type { Project } from './types'

export const maxImportBytes = 100 * 1024 * 1024

// File names and client MIME types are only hints. Reject obviously mismatched
// containers before making anything available as a take. Playback verifies decoding.
function matches(extension: string, b: Buffer) {
  const magic = b.toString('latin1', 0, 4)
  if (b.length < 12) return false
  switch (extension) {
    case '.wav':
      return b.length > 44 && magic === 'RIFF' && b.toString('ascii', 8, 12) === 'WAVE'
    case '.mp3':
      return magic.startsWith('ID3') || (b[0] === 0xff && (b[1]! & 0xe6) === 0xe2)
    case '.flac':
      return magic === 'fLaC'
    case '.ogg':
    case '.opus':
      return magic === 'OggS'
    case '.m4a':
      return b.toString('ascii', 4, 8) === 'ftyp'
    case '.aac':
      return b[0] === 0xff && (b[1]! & 0xf6) === 0xf0
    case '.webm':
      return b.readUInt32BE(0) === 0x1a45dfa3
    default:
      return false
  }
}

export async function importTake(
  store: StudioProject,
  state: Project,
  fields: Record<string, unknown>,
  name: string,
  bytes: Buffer,
) {
  const line = state.lines.find((l) => l.id === fields.id)
  check(line, 'Unknown line.')
  const extension = extname(name).toLowerCase()
  check(
    bytes.length <= maxImportBytes && matches(extension, bytes),
    'Expected a WAV, MP3, FLAC, M4A, AAC, Ogg, Opus or WebM recording up to 100 MB.',
  )
  const take = {
    path: '.aniwaffle/takes/' + randomUUID() + extension,
    label: str(fields.label ?? basename(name), 'label', 256),
    text: str(fields.text ?? line.text, 'text', 5000, true),
  }
  const path = await store.file(take.path, true)
  await writeFile(path, bytes, { mode: 0o600, flag: 'wx' })
  try {
    await store.saveTake(line, take, state.revision)
  } catch (e) {
    await rm(path, { force: true })
    throw e
  }
  return { id: line.id, take, revision: (await store.load()).revision }
}

// Only the local command accepts an on-disk input path. The browser sends bytes.
export async function importFile(store: StudioProject, state: Project, fields: Record<string, unknown>) {
  assertRevision(state, fields.revision)
  const path = str(fields.file, 'file', 4096)
  const info = await lstat(path)
  check(info.isFile() && info.size <= maxImportBytes, 'Select a regular audio file up to 100 MB.')
  return importTake(store, state, fields, basename(path), await readFile(path))
}
