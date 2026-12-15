import { likelyDialogue, dialogueOnly, isOtherAudio } from './dialogue'
import { createHash, randomUUID } from 'node:crypto'
import { lstat, mkdir, readFile, readdir, realpath, rename, rm, stat, writeFile } from 'node:fs/promises'
import { basename, extname, join, resolve } from 'node:path'
import { StudioError } from './error'
import { roleOf } from './casting'
import type { CastMember, Choice, Line, Project, Take, Visual, Voice, Round } from './types'

export const manifest = '.aniwaffle/manifest.json'
export const history = '.aniwaffle/last-apply.json'
export const selection = '.aniwaffle/selection.json'
// The source keeps legacy indexes. Every other dub has its own history,
// including previous approvals, even when two translations have identical text.
export function indexes(project: Pick<Project, 'language' | 'sourceLanguage'>) {
  const locale = project.language
  const dir = locale && locale !== project.sourceLanguage ? '.aniwaffle/dubs/' + sha(locale).slice(0, 24) : '.aniwaffle'
  return { recordings: dir + '/takes/index.json', selection: dir + '/selection.json' }
}
const skip = new Set(['node_modules', 'vendor', 'Library', 'Temp', 'coverage', 'target', '__pycache__'])
const mime: Record<string, string> = {
  '.aac': 'audio/aac',
  '.wav': 'audio/wav',
  '.mp3': 'audio/mpeg',
  '.m4a': 'audio/mp4',
  '.ogg': 'audio/ogg',
  '.webm': 'audio/webm',
  '.flac': 'audio/flac',
  '.opus': 'audio/ogg',
}
export const contentType = (path: string) => mime[extname(path).toLowerCase()]
export const sha = (data: Buffer | string) => createHash('sha256').update(data).digest('hex')
export const revision = (value: unknown) => sha(JSON.stringify(value))
export function check(ok: unknown, message: string): asserts ok {
  if (!ok) throw new Error(message)
}
function encodeProjectFile(value: unknown) {
  const bytes = JSON.stringify(value, null, 2) + '\n'
  check(Buffer.byteLength(bytes) <= 16 * 1024 * 1024, 'Too much project data.')
  return Buffer.from(bytes)
}
export function record(value: unknown): Record<string, unknown> {
  check(value && typeof value === 'object' && !Array.isArray(value), 'Expected a JSON object.')
  return value as Record<string, unknown>
}
export function str(value: unknown, key: string, max = 5000, optional = false): string {
  if (optional && value === undefined) return ''
  check(
    typeof value === 'string' && (optional || value.trim()) && value.length <= max && !value.includes('\0'),
    'Invalid ' + key,
  )
  return value
}
export function list(value: unknown, key: string, max = 10000): unknown[] {
  check(Array.isArray(value) && value.length <= max, 'Invalid ' + key + ' (limit ' + max + ')')
  return value
}

function parts(path: string) {
  const components = path.split('/')
  check(
    !/[\\:\u0000-\u001f]/.test(path) &&
      components.every(
        (s, i) => s && (!s.startsWith('.') || (i === 0 && s === '.aniwaffle')) && !skip.has(s) && !/[. ]$/.test(s),
      ),
    'Use a relative project path without hidden directories, dot segments or drive letters: ' + path,
  )
  return components
}

const visuals = new Map(
  Object.entries({
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.gif': 'image/gif',
    '.webp': 'image/webp',
    '.png': 'image/png',
    '.avif': 'image/avif',
    '.mp4': 'video/mp4',
    '.webm': 'video/webm',
  }),
)
export const visualType = (path: string) => visuals.get(extname(path).toLowerCase())
function visual(raw: unknown): Visual | undefined {
  if (raw === null || raw === undefined) return
  const v = record(raw)
  const path = str(v.path, 'visual.path', 1024)
  parts(path)
  const type = visualType(path)
  check(type, 'Unsupported scene media: ' + path)
  const kind = v.kind
  check(kind === 'frame' || kind === 'background' || kind === 'animation', 'Use frame, background or animation.')
  check(!type.startsWith('video/') || kind === 'animation', 'Use animation for a video clip.')
  return { path, kind }
}

function audioPath(value: unknown) {
  const path = str(value, 'audio path', 1024)
  parts(path)
  check(contentType(path), 'Unsupported audio file: ' + path)
  return path
}

export function parseTake(raw: unknown, defaultText: string): Take {
  const t = record(raw)
  const path = audioPath(t.path)
  return {
    path,
    ...(typeof t.speed === 'number' && t.speed > 0 ? { speed: t.speed } : {}),
    label: str(t.label, 'label', 256, true) || basename(path),
    text: t.text === undefined ? defaultText : str(t.text, 'text', 5000, true),
    voiceId: str(t.voiceId, 'voiceId', 256, true) || undefined,
  }
}

export function parseVoice(raw: unknown): Voice {
  const v = record(raw)
  const id = str(v.id, 'voice ID', 256)
  return { id, label: str(v.label, 'voice name', 256, true) || id }
}
function parseMember(raw: unknown): CastMember {
  const m = record(raw)
  const role = str(m.role, 'role', 256).trim()
  const voiceId = str(m.voiceId, 'voiceId', 256, true) || undefined
  const label = str(m.label, 'label', 256, true) || undefined
  const portrait = str(m.portrait, 'portrait', 1024, true) || undefined
  if (portrait) {
    parts(portrait)
    check(visualType(portrait)?.startsWith('image/'), 'Expected a portrait image.')
  }
  return {
    role,
    voiceId,
    label,
    portrait,
    ...(m.favorites ? { favorites: list(m.favorites, 'favorite voices').map(parseVoice) } : {}),
    ...(m.used ? { used: list(m.used, 'previous voices').map(parseVoice) } : {}),
  }
}

function parseTranslations(raw: unknown) {
  if (raw == null) return
  const entries = Object.entries(record(raw))
  check(entries.length <= 64, 'Too many languages.')
  return Object.fromEntries(
    entries.map(([locale, value]) => {
      check(/^[a-zA-Z]{2,8}([-_][a-zA-Z0-9]{1,8})*$/.test(locale), 'Invalid language code.')
      return [locale, str(value, 'translation', 5000)]
    }),
  )
}

type Raw = Record<string, unknown>
function languageInfo(data: Raw | null, lines: Line[]) {
  if (!data) return {}
  const dialogue = lines.filter((l) => l.kind === 'voice')
  const available = new Set(dialogue.flatMap((l) => Object.keys(l.translations ?? {})))
  const originals = dialogue.filter((l) => l.translations && (l.originalText ?? l.text))
  const matches = [...available].filter(
    (code) => originals.length && originals.every((l) => l.translations?.[code] === (l.originalText ?? l.text)),
  )
  const sourceLanguage =
    data.sourceLanguage === undefined
      ? matches.length === 1
        ? matches[0]!
        : ''
      : str(data.sourceLanguage, 'sourceLanguage', 64, true)
  const language = data.language === undefined ? sourceLanguage : str(data.language, 'language', 64, true)
  const languages = [
    ...new Set([sourceLanguage, ...available, ...Object.keys(record(data.dubs ?? {})), 'en', 'ja', 'zh']),
  ]
  check(
    languages.length <= 68 &&
      languages.every((code) => code === '' || /^[a-zA-Z]{2,8}([-_][a-zA-Z0-9]{1,8})*$/.test(code)) &&
      languages.includes(language),
    'Invalid dubbing language.',
  )
  return { language, sourceLanguage, languages }
}

// A translated edition overrides only performance data. Cue IDs, timing,
// portraits, original media and source scripts stay shared with the game.
function edition(data: Raw, create = true) {
  if (!data.language || data.language === data.sourceLanguage) return data
  if (!create && !data.dubs) return {}
  const dubs = record((data.dubs ??= {}))
  const key = str(data.language, 'language', 64)
  if (!Object.hasOwn(dubs, key)) {
    if (!create) return {}
    dubs[key] = {}
  }
  return record(dubs[key])
}
function localizedLine(data: Raw, row: Raw, language: string) {
  const versions = record((row.dubs ??= {}))
  if (!Object.hasOwn(versions, language)) versions[language] = {}
  const version = record(versions[language])
  // Remember even a previously empty edition once the user edits it.
  edition(data)
  return version
}

// Report a project that still needs scene work even when every audio file exists.
// The manifest only proves linkage. The agent checks motion and cue timing in game.
export function sceneReview(state: Project) {
  const lines = state.lines.filter((l) => l.kind === 'voice')
  const missing = lines.filter((l) => !l.visual)
  const moving = lines.filter((l) => l.visual?.kind === 'animation').length
  const linked = lines.length - missing.length
  return {
    total: lines.length,
    linked,
    moving,
    stills: linked - moving,
    missing: missing.length,
    missingIds: missing.slice(0, 50).map((l) => l.id),
    ...(missing.length > 50 ? { more: missing.length - 50 } : {}),
    status: !lines.length ? 'empty' : missing.length ? 'incomplete' : 'linked',
    next: !lines.length
      ? 'Map dialogue first.'
      : missing.length
        ? 'Scene work is incomplete. Read references/scenes.md. Trace missing cue IDs in a local copy, capture playback, and attach verified visuals with edit. Report remaining blockers.'
        : 'Verify playback and timing in Studio. For moving scenes replace stills with verified clips when possible.',
  }
}

export function parseLine(raw: unknown): Line {
  const r = record(raw)
  const text = str(r.text, 'text', 5000, true)
  const kind = r.kind ?? (isOtherAudio(r.path) ? 'unknown' : 'voice')
  check(kind === 'voice' || kind === 'music' || kind === 'sfx' || kind === 'unknown', 'Invalid kind')
  const path = r.path === null ? null : audioPath(r.path)
  check(path || (text.trim() && kind === 'voice'), 'Unvoiced lines need dialogue text.')
  const auditions = list(r.auditions ?? [], 'auditions', 200).map((t) => parseTake(t, text))
  check(new Set([path, ...auditions.map((t) => t.path)]).size === auditions.length + 1, 'Duplicate audition.')
  const takes = list(r.takes ?? [], 'takes', 200).map((t) => parseTake(t, text))
  check(new Set([path, ...takes.map((t) => t.path)]).size === takes.length + 1, 'Duplicate take for ' + path)
  return {
    id: str(r.id, 'id', 1024),
    path,
    text,
    kind,
    auditions,
    originalText: r.originalText === undefined ? undefined : str(r.originalText, 'originalText', 5000, true),
    role: str(r.role, 'role', 256, true),
    visual: visual(r.visual),
    translations: parseTranslations(r.translations),
    scene: str(r.scene, 'scene', 512, true),
    source: str(r.source, 'source', 1024, true),
    voiceId: str(r.voiceId, 'voiceId', 256, true),
    takes,
  }
}

function parseChoice(raw: unknown): Choice {
  const r = record(raw)
  return {
    id: str(r.id, 'id', 1024),
    path: r.path === null ? null : audioPath(r.path),
    originalSha256: r.path === null && r.originalSha256 === null ? null : str(r.originalSha256, 'original hash', 64),
    take: audioPath(r.take),
    takeSha256: str(r.takeSha256, 'take hash', 64),
    text: str(r.text, 'text', 5000, true),
    voiceId: str(r.voiceId, 'voiceId', 256, true) || undefined,
  }
}

export function assertRevision(state: Project, expected: unknown) {
  if (state.revision !== expected)
    throw new StudioError({
      message: 'Run list again and reconcile the current revision.',
      code: 'studio_revision_conflict',
      status: 409,
      retryable: false,
    })
}
function missing(err: unknown) {
  return (err as NodeJS.ErrnoException).code === 'ENOENT'
}

// The browser addresses cues, never arbitrary files. Check every component, including
// generated output directories, even if the manifest came from a trusted agent.
export class StudioProject {
  private constructor(readonly root: string) {}
  static async open(dir = '.') {
    const root = await realpath(resolve(dir))
    check((await stat(root)).isDirectory(), 'Expected a game directory.')
    return new StudioProject(root)
  }
  async file(path: string, createParents = false) {
    let current = this.root
    const segments = parts(path)
    for (const [i, part] of segments.entries()) {
      current = join(current, part)
      const parent = i !== segments.length - 1
      if (parent && createParents) {
        const created = await mkdir(current, { mode: 0o700 }).then(
          () => true,
          (e) => {
            if (e.code !== 'EEXIST') throw e
            return false
          },
        )
        // Keep private scripts, performances and backups out of ordinary git adds.
        // Only initialize a new Studio directory. Existing project policy wins.
        if (created && i === 0 && part === '.aniwaffle')
          await writeFile(join(current, '.gitignore'), '*\n', { mode: 0o600, flag: 'wx' })
      }
      const info = await lstat(current).catch((e) => {
        if (!missing(e)) throw e
        return null
      })
      if (info)
        check(
          !info.isSymbolicLink() && (parent ? info.isDirectory() : info.isFile() && info.nlink === 1),
          'Unsafe project path: ' + path,
        )
    }
    return current
  }
  async bytes(path: string) {
    const file = await this.file(audioPath(path))
    const info = await stat(file)
    check(info.size > 0 && info.size <= 100 * 1024 * 1024, 'Audio must be 1 byte to 100 MB: ' + path)
    return readFile(file)
  }
  async sceneBytes(path: string) {
    check(visualType(path), 'Unsupported scene format.')
    const file = await this.file(path)
    const { size } = await stat(file)
    check(size > 0 && size <= 32 * 1024 * 1024, 'Use a still or short clip up to 32 MB.')
    return readFile(file)
  }
  async read(path: string) {
    const file = await this.file(path)
    try {
      check((await stat(file)).size <= 16 * 1024 * 1024, 'Project JSON too large: ' + path)
      return record(JSON.parse(await readFile(file, 'utf8')))
    } catch (e) {
      if (missing(e)) return null
      if (e instanceof SyntaxError) throw new Error('Invalid JSON in ' + path)
      throw e
    }
  }
  async write(path: string, value: unknown) {
    await this.replace(path, encodeProjectFile(value))
  }
  async replace(path: string, data: Buffer, mode = 0o600) {
    const file = await this.file(path, true)
    const temp = file + '.' + randomUUID() + '.tmp'
    await writeFile(temp, data, { mode, flag: 'wx' })
    try {
      await rename(temp, file)
    } finally {
      await rm(temp, { force: true })
    }
  }
  async scan(match: (path: string) => unknown = contentType) {
    const found: string[] = []
    let visited = 0
    const walk = async (base: string) => {
      for (const entry of await readdir(join(this.root, base), { withFileTypes: true })) {
        check(++visited <= 100000, 'Large project. Ask your agent to create ' + manifest)
        if (entry.name.startsWith('.') || skip.has(entry.name) || entry.isSymbolicLink()) continue
        const path = base + entry.name
        if (entry.isDirectory()) await walk(path + '/')
        if (entry.isFile() && match(path)) found.push(path)
      }
    }
    await walk('')
    return found.sort()
  }
  async inventory() {
    return {
      version: 1,
      project: basename(this.root),
      mode: 'files',
      lines: (await this.scan((path) => contentType(path) && likelyDialogue(path))).map((path) => ({
        id: path,
        path,
        kind: 'voice',
      })),
    }
  }
  // The editor and independent CLI processes can both write. Serialize the short
  // read/validate/rename section only, never hold this while waiting for speech.
  async mutate<T>(work: () => Promise<T>) {
    return this.exclusive('.aniwaffle/studio.lock', work)
  }
  private async exclusive<T>(path: string, work: () => Promise<T>) {
    const lock = await this.file(path, true)
    try {
      await writeFile(lock, String(process.pid), { flag: 'wx', mode: 0o600 })
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e
      throw new StudioError({
        message: 'Studio operation in progress. If interrupted, check the PID in ' + path + ' before removing it.',
        code: 'studio_busy',
        status: 409,
        retryable: path === '.aniwaffle/studio.lock',
      })
    }
    try {
      return await work()
    } finally {
      await rm(lock, { force: true })
    }
  }
  async init(input: Record<string, unknown>) {
    return this.mutate(async () => {
      check(!(await this.read(manifest)), 'A manifest already exists. Run list and edit the existing manifest.')
      const data = Object.keys(input).length ? input : await this.inventory()
      const result = await this.validate(await this.load(data))
      const body = JSON.stringify(data, null, 2) + '\n'
      check(Buffer.byteLength(body) <= 16 * 1024 * 1024, 'Manifest is too large.')
      await writeFile(await this.file(manifest, true), body, { mode: 0o600, flag: 'wx' })
      return result
    })
  }
  async castVoice(input: Record<string, unknown>) {
    const role = str(input.role, 'role', 256).trim()
    const voiceId = input.voiceId === null ? undefined : str(input.voiceId, 'voiceId', 256)
    const label = voiceId ? str(input.label, 'label', 256, true) || voiceId : undefined
    return this.mutate(async () => {
      const data = await this.read(manifest)
      check(data, 'Create a manifest with roles first.')
      const current = await this.load(data)
      assertRevision(current, input.revision)
      check(
        current.lines.some((l) => roleOf(l) === role),
        'Unknown voice role.',
      )
      const dub = edition(data)
      const members = list(dub.cast ?? [], 'cast').map(record)
      const index = members.findIndex((m) => parseMember(m).role === role)
      const prior = current.cast.find((m) => m.role === role)
      const member: Record<string, unknown> = { ...members[index], role, voiceId, label }
      if (prior?.voiceId && prior.voiceId !== voiceId) {
        member.used = [
          { id: prior.voiceId, label: prior.label || prior.voiceId },
          ...(prior.used ?? []).filter((v) => v.id !== prior.voiceId),
        ]
      }
      if (index === -1) members.push(member)
      else members[index] = member
      dub.cast = members
      // Once a design has a workspace ID, link its audition to that ID without
      // changing the draft recording or making it a selected performance.
      if (input.preview !== undefined) {
        const preview = record(input.preview)
        const line = current.lines.find((l) => l.id === preview.id && roleOf(l) === role)
        const sample = line?.auditions.find((t) => t.path === preview.path && !t.voiceId)
        check(line && sample && voiceId, 'Unknown design preview.')
        const row = list(data.lines, 'lines')
          .map(record)
          .find((r) => r.id === line.id)!
        const target = dub === data ? row : localizedLine(data, row, current.language!)
        const auditions = list(target.auditions ?? [], 'auditions').map(record)
        const existing = auditions.find((a) => a.path === sample.path)
        if (existing) Object.assign(existing, { voiceId, label })
        else auditions.push({ ...sample, voiceId, label })
        target.auditions = auditions
      }
      const next = await this.load(data)
      assertRevision(await this.load(), current.revision)
      await this.write(manifest, data)
      return { revision: next.revision, cast: next.cast }
    })
  }
  async edit(expected: unknown, changes: unknown, allowScan = false) {
    return this.mutate(async () => {
      const current = await this.read(manifest)
      const data = current ?? (allowScan ? await this.inventory() : null)
      check(data, 'Create a manifest with init first.')
      const active = await this.load(current ?? undefined)
      assertRevision(active, expected)
      const rows = new Map(
        list(data.lines, 'lines')
          .map(record)
          .map((r) => [r.id, r]),
      )
      const edited = new Set<string>()
      for (const item of list(changes, 'changes', 500)) {
        const change = record(item)
        const id = str(change.id, 'id', 1024)
        const shared = rows.get(id)
        check(shared && !edited.has(id), 'Unknown or duplicate line id: ' + id)
        edited.add(id)
        const { take, text, voiceId, ...fields } = change
        const row =
          active.language && active.language !== active.sourceLanguage
            ? localizedLine(data, shared, active.language)
            : shared
        check(
          Object.keys(fields).every((key) =>
            ['id', 'role', 'scene', 'visual', 'text', 'kind', 'source', 'voiceId', 'translations'].includes(key),
          ),
          'Unexpected line field.',
        )
        // Freeze a pre-existing take's transcript before changing the cue text.
        const currentText =
          row.text ?? (row !== shared ? parseTranslations(shared.translations)?.[active.language!] : undefined) ?? ''
        if (text !== undefined && text !== currentText) {
          row.originalText ??= currentText
          for (const key of ['takes', 'auditions'])
            if (row[key]) row[key] = list(row[key], key).map((t) => ({ text: currentText, ...record(t) }))
        }
        Object.assign(shared, fields)
        if (text !== undefined) row.text = text
        if (voiceId !== undefined) row.voiceId = voiceId
        if (take !== undefined) {
          const transcript =
            text ??
            (row === shared
              ? currentText
              : (row.text ?? parseTranslations(shared.translations)?.[active.language!] ?? ''))
          row.takes = [...list(row.takes ?? [], 'takes'), { text: transcript, ...record(take) }]
        }
      }
      check(edited.size, 'Provide at least one change.')
      const result = await this.validate(await this.load(data))
      assertRevision(await this.load(), expected)
      await this.write(manifest, data)
      return { ...result, edited: [...edited] }
    })
  }
  async setLanguage(expected: unknown, locale: unknown) {
    return this.mutate(async () => {
      const data = await this.read(manifest)
      check(data, 'Map dialogue before switching language.')
      const current = await this.load(data)
      assertRevision(current, expected)
      check(typeof locale === 'string' && current.languages?.includes(locale), 'Unknown dubbing language.')
      data.sourceLanguage = current.sourceLanguage
      data.language = locale
      edition(data)
      const next = await this.load(data)
      await this.write(manifest, data)
      return { language: locale, revision: next.revision }
    })
  }
  // Applying or restoring an original affects every dub. Read only recording
  // references from the other languages, without switching the active project.
  async inactiveRecordingPaths(project: Project) {
    const paths = new Set<string>()
    const collect = (entries: unknown) => {
      for (const take of list(entries ?? [], 'recordings')) paths.add(audioPath(record(take).path))
    }
    const data = await this.read(manifest)
    for (const raw of list(data?.lines ?? [], 'lines')) {
      const line = record(raw)
      const versions = Object.entries(record(line.dubs ?? {}))
      versions.push([project.sourceLanguage ?? '', line])
      for (const [language, version] of versions) {
        if (language === project.language) continue
        const performance = record(version)
        collect(performance.takes)
        collect(performance.auditions)
      }
    }
    for (const language of project.languages ?? []) {
      if (language === project.language) continue
      const { recordings } = indexes({ language, sourceLanguage: project.sourceLanguage })
      collect((await this.read(recordings))?.takes)
    }
    return paths
  }
  async signature(project: Project) {
    const { recordings, selection } = indexes(project)
    return Promise.all(
      [manifest, recordings, selection, history].map(async (path) => {
        try {
          const info = await stat(await this.file(path), { bigint: true })
          return [info.ino, info.ctimeNs, info.size].join('-')
        } catch (e) {
          if (missing(e)) return ''
          throw e
        }
      }),
    ).then((values) => values.join('/'))
  }
  async load(proposal?: Record<string, unknown>): Promise<Project> {
    const data = proposal ?? (await this.read(manifest))
    check(!data || data.version === 1, 'Expected version 1 in ' + manifest)
    const mode = data?.mode ?? 'files'
    check(mode === 'files' || mode === 'packed', 'Expected mode files or packed.')
    const lines = list(data ? data.lines : (await this.inventory()).lines, 'lines').map(parseLine)
    let cast = list(data?.cast ?? [], 'cast').map(parseMember)
    const info = languageInfo(data, lines)
    const { language, sourceLanguage } = info
    const { recordings, selection } = indexes(info)
    if (data && language && language !== sourceLanguage) {
      const members = list(edition(data, false).cast ?? [], 'cast').map(parseMember)
      const assigned = new Map(members.map((m) => [m.role, m]))
      check(assigned.size === members.length, 'Duplicate localized role.')
      cast = cast.map(({ role, portrait }) => ({ ...assigned.get(role), role, portrait }))
      const existing = new Set(cast.map((m) => m.role))
      cast.push(...members.filter((m) => !existing.has(m.role)))
      const rows = list(data.lines, 'lines').map(record)
      for (const [i, line] of lines.entries()) {
        if (line.kind !== 'voice') continue
        const versions = record(rows[i]!.dubs ?? {})
        const localized = Object.hasOwn(versions, language) ? record(versions[language]) : {}
        line.text = str(localized.text ?? line.translations?.[language], 'text', 5000, true)
        line.originalText =
          localized.originalText === undefined ? undefined : str(localized.originalText, 'originalText', 5000, true)
        line.voiceId = str(localized.voiceId, 'voiceId', 256, true)
        line.takes = list(localized.takes ?? [], 'takes', 200).map((t) => parseTake(t, line.text))
        line.auditions = list(localized.auditions ?? [], 'auditions', 200).map((t) => parseTake(t, line.text))
        for (const rows of [line.takes, line.auditions])
          check(new Set([line.path, ...rows.map((t) => t.path)]).size === rows.length + 1, 'Duplicate localized audio.')
      }
    }
    check(new Set(cast.map((m) => m.role)).size === cast.length, 'Duplicate cast role.')
    const keys = new Map(lines.map((l) => [l.id, l]))
    check(keys.size === lines.length, 'Every line needs a unique id.')
    const generated = await this.read(recordings)
    for (const raw of list(generated?.takes ?? [], 'generated takes')) {
      const r = record(raw)
      const line = keys.get(str(r.id, 'id', 1024))
      if (line && r.original === line.path) {
        const take = parseTake(r, line.text)
        const target = r.audition === true ? line.auditions : line.takes
        if (take.path !== line.path && !target.some((t) => t.path === take.path)) target.push(take)
      }
    }
    for (const item of list(generated?.rounds ?? [], 'rounds')) {
      const r = record(item)
      const line = keys.get(str(r.id, 'line', 1024))
      if (!line || r.original !== line.path) continue
      check(r.mode === 'voices' || r.mode === 'takes', 'Invalid round type.')
      const paths = list(r.paths, 'round recordings', 5).map(audioPath)
      check(
        typeof r.requested === 'number' &&
          Number.isInteger(r.requested) &&
          r.requested >= (r.mode === 'voices' ? 3 : 2) &&
          r.requested <= 5 &&
          paths.length <= r.requested,
        'Invalid round size.',
      )
      ;(line.rounds ??= []).push({ key: str(r.key, 'round', 64), mode: r.mode, paths, requested: r.requested })
    }
    const saved = await this.read(selection)
    for (const item of list(saved?.marks ?? [], 'recording marks')) {
      const mark = record(item)
      const l = keys.get(str(mark.id, 'line', 1024))
      if (!l || mark.original !== l.path) continue
      l.favorites = list(mark.favorites ?? [], 'favorite takes').map(audioPath)
      l.used = list(mark.used ?? [], 'previous takes').map(audioPath)
    }
    const choices = list(saved?.lines ?? [], 'selection').map(parseChoice)
    check(new Set(choices.map((c) => c.id)).size === choices.length, 'Duplicate selection.')
    const project = str(data?.project, 'project', 256, true) || basename(this.root)
    const source = data ? 'manifest' : 'scan'
    const audioRevision = revision(await this.read(history))
    return {
      ...info,
      project,
      source,
      mode,
      cast,
      lines,
      choices,
      audioRevision,
      revision: revision({ ...info, project, source, mode, cast, lines, choices, audioRevision }),
    }
  }
  async validate(full: Project) {
    const project = dialogueOnly(full)
    const paths = new Set(
      project.lines.flatMap((l) => [...(l.path ? [l.path] : []), ...[...l.takes, ...l.auditions].map((t) => t.path)]),
    )
    const media = new Set(project.lines.flatMap((l) => (l.visual ? [l.visual.path] : [])))
    for (const m of project.cast)
      if (m.portrait) {
        const { size } = await stat(await this.file(m.portrait))
        check(size > 0 && size <= 32 * 1024 * 1024, 'Invalid portrait size: ' + m.portrait)
      }
    for (const path of media) {
      const { size } = await stat(await this.file(path))
      check(size > 0 && size <= 32 * 1024 * 1024, 'Invalid scene size: ' + path)
    }
    for (const path of paths) {
      const info = await stat(await this.file(path))
      check(info.size > 0 && info.size <= 100 * 1024 * 1024, 'Invalid audio size: ' + path)
    }
    return {
      project: project.project,
      source: project.source,
      mode: project.mode,
      lines: project.lines.length,
      files: paths.size,
      visuals: media.size,
      sceneReview: sceneReview(project),
      illustrated: project.lines.filter((l) => l.visual).length,
      castRoles: project.cast.filter((m) => m.voiceId).length,
      auditions: project.lines.reduce((total, line) => total + line.auditions.length, 0),
      coverage: {
        roles: new Set(project.lines.map((l) => l.role.trim()).filter(Boolean)).size,
        unassignedVoices: project.lines.filter((l) => l.kind === 'voice' && !l.role.trim()).length,
        unvoiced: project.lines.filter((l) => l.path === null).length,
        animation: project.lines.filter((l) => l.visual?.kind === 'animation').length,
        frame: project.lines.filter((l) => l.visual?.kind === 'frame').length,
        background: project.lines.filter((l) => l.visual?.kind === 'background').length,
        noVisual: project.lines.filter((l) => !l.visual).length,
      },
      selected: project.choices.length,
      revision: project.revision,
    }
  }
  // Keep review metadata separate from the list of approved replacements.
  // Assignments and their prior values commit together under the same file lock.
  private async writeReview(state: Project, line: Line, choices: Choice[], favorites: string[], used: string[]) {
    const { selection } = indexes(state)
    const old = await this.read(selection)
    const marks = list(old?.marks ?? [], 'recording marks').filter(
      (m) => record(m).id !== line.id || record(m).original !== line.path,
    )
    marks.push({ id: line.id, original: line.path, favorites, used })
    list(marks, 'recording marks')
    await this.write(selection, {
      ...old,
      version: 1,
      language: state.language,
      project: state.project,
      mode: state.mode,
      lines: choices,
      marks,
    })
  }

  async favorite(input: Record<string, unknown>) {
    return this.mutate(async () => {
      const full = await this.load()
      assertRevision(full, input.revision)
      const enabled = input.enabled
      check(typeof enabled === 'boolean', 'Set enabled to true or false.')
      if (input.role !== undefined) {
        check(input.id === undefined && input.take === undefined, 'Choose a voice or a take.')
        const role = str(input.role, 'role', 256).trim()
        check(role && full.lines.some((l) => roleOf(l) === role), 'Unknown voice role.')
        const data = await this.read(manifest)
        check(data, 'Create a manifest with roles first.')
        const voice = parseVoice(input.voice)
        const old = full.cast.find((m) => m.role === role)
        const favorites = (old?.favorites ?? []).filter((v) => v.id !== voice.id)
        if (enabled) favorites.unshift(voice)
        const dub = edition(data)
        const cast = list(dub.cast ?? [], 'cast').map(record)
        const member = cast.find((m) => parseMember(m).role === role)
        if (member) member.favorites = favorites
        else cast.push({ role, favorites })
        dub.cast = cast
        await this.load(data)
        await this.write(manifest, data)
      } else {
        check(input.voice === undefined, 'Provide a role for a favorite voice.')
        const line = full.lines.find((l) => l.kind === 'voice' && l.id === input.id)
        const take = line?.takes.find((t) => t.path === input.take)
        check(line && take, 'Unknown take.')
        const favorites = (line.favorites ?? []).filter((path) => path !== take.path)
        if (enabled) favorites.unshift(take.path)
        await this.writeReview(full, line, full.choices, favorites, line.used ?? [])
      }
      return { revision: (await this.load()).revision }
    })
  }

  async select(
    state: Project,
    id: string,
    path: string | null,
    reviewed?: Pick<Choice, 'originalSha256' | 'takeSha256'>,
  ) {
    check(
      state.lines.some((l) => l.id === id && l.kind === 'voice'),
      'Unknown dialogue line.',
    )
    const choices: Choice[] = []
    if (path !== null) {
      const line = state.lines.find((x) => x.id === id)
      const take = line?.takes.find((t) => t.path === path)
      check(line && take, 'Unknown take.')
      const originalSha256 = line.path ? sha(await this.bytes(line.path)) : null
      const takeSha256 = sha(await this.bytes(take.path))
      if (reviewed && (reviewed.originalSha256 !== originalSha256 || reviewed.takeSha256 !== takeSha256)) {
        throw new StudioError({
          status: 409,
          code: 'studio_audio_changed',
          message: 'Audio changed on disk. Refresh and listen again before selecting.',
          retryable: false,
        })
      }
      choices.push({
        id,
        path: line.path,
        originalSha256,
        take: take.path,
        takeSha256,
        text: take.text,
        voiceId: take.voiceId,
      })
    }
    await this.mutate(async () => {
      const current = await this.load()
      assertRevision(current, state.revision)
      const line = current.lines.find((l) => l.id === id)!
      const previous = current.choices.find((c) => c.id === id && c.path === line.path)
      const used = new Set([...(path ? [path] : []), ...(previous ? [previous.take] : []), ...(line.used ?? [])])
      await this.writeReview(
        current,
        line,
        [...current.choices.filter((c) => c.id !== id), ...choices],
        line.favorites ?? [],
        [...used],
      )
    })
  }
  async keepAudition(state: Project, input: Record<string, unknown>) {
    assertRevision(state, input.revision)
    const line = state.lines.find((l) => l.id === input.id)
    const take = line?.auditions.find((t) => t.path === input.path)
    check(line && take && take.text === line.text, 'Unknown or outdated audition.')
    check(!line.takes.some((t) => t.path === take.path), 'Already a take.')
    await this.bytes(take.path)
    const revision = await this.saveTake(line, take, state.revision)
    return { revision, take }
  }

  private async nextRecordings(recordings: string, line: Line, take?: Take, audition = false, round?: Round) {
    const previous = await this.read(recordings)
    const takes = list(previous?.takes ?? [], 'generated takes', take ? 9999 : 10000)
    if (take) takes.push({ id: line.id, original: line.path, ...take, ...(audition ? { audition: true } : {}) })
    const next: Record<string, unknown> = { ...previous, version: 1, takes }
    if (round) {
      const rounds = list(previous?.rounds ?? [], 'rounds')
      const index = rounds.findIndex((row) => record(row).key === round.key)
      const entry = { id: line.id, original: line.path, ...round }
      if (index === -1) rounds.push(entry)
      else rounds[index] = entry
      next.rounds = list(rounds, 'rounds')
    }
    return next
  }
  async saveRound(line: Line, round: Round, expected: string) {
    return this.mutate(async () => {
      const state = await this.load()
      assertRevision(state, expected)
      const { recordings } = indexes(state)
      await this.write(recordings, await this.nextRecordings(recordings, line, undefined, false, round))
      return (await this.load()).revision
    })
  }
  // All cues share a revision and index. Keep edits available while the CLI is
  // waiting for speech. Check index capacity and revision before incurring cost.
  async withGeneration<T>(
    line: Line,
    take: Take,
    audition: boolean,
    expected: string,
    work: () => Promise<T>,
    round?: Round,
  ) {
    return this.exclusive('.aniwaffle/generation.lock', async () => {
      const state = await this.load()
      assertRevision(state, expected)
      encodeProjectFile(await this.nextRecordings(indexes(state).recordings, line, take, audition, round))
      return work()
    })
  }
  async saveTake(line: Line, take: Take, expected?: string, audition = false, round?: Round) {
    return this.mutate(async () => {
      const state = await this.load()
      if (expected !== undefined) assertRevision(state, expected)
      const { recordings } = indexes(state)
      await this.write(recordings, await this.nextRecordings(recordings, line, take, audition, round))
      return (await this.load()).revision
    })
  }
}
