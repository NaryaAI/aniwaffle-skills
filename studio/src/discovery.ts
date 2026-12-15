import { likelyDialogue, isOtherAudio } from './dialogue'
import { readFile, stat } from 'node:fs/promises'
import { basename, extname } from 'node:path'
import { check, contentType, list, parseLine, record, str, visualType, type StudioProject } from './project'

type Input = Record<string, unknown>
const script = /\.(rpy|yarn|ink|json|csv|tsv|tres|gd|asset|dialogue|vtt|srt)$/i
const engines = [
  ['Ren’Py', /\.rpy$/i],
  ['Godot', /(?:^|\/)project\.godot$/i],
  ['Unity', /(?:^|\/)ProjectSettings\/ProjectVersion\.txt$/i],
  ['RPG Maker', /(?:^|\/)(?:js\/rmm[zv]_core\.js|data\/MapInfos\.json)$/i],
  ['Unreal', /\.uproject$/i],
  ['Web', /(?:^|\/)index\.html$/i],
  ['Yarn Spinner', /\.yarn$/i],
  ['Ink', /\.ink$/i],
] as const

// Evidence for the current agent, never a mandate to execute a game's tools.
export async function discover(store: StudioProject) {
  const files = await store.scan(() => true)
  const found = engines.filter(([, test]) => files.some((f) => test.test(f))).map(([engine]) => engine)
  const inventory = (matches: (p: string) => unknown) => {
    const paths = files.filter(matches)
    return { count: paths.length, sample: paths.slice(0, 32) }
  }
  return {
    project: basename(store.root),
    engines: found,
    scripts: inventory((p) => script.test(p)),
    audio: inventory((path) => contentType(path) && likelyDialogue(path)),
    visuals: inventory(visualType),
    archives: inventory((p) => /\.(rpa|pck|pak|bin|bundle|bank|assets|bnk|zip|asar)$/i.test(p)),
    readers: [
      'scan',
      ...(found.includes('Ren’Py') ? ['renpy'] : []),
      ...(files.some((p) => /\.(json|csv|tsv|yarn)$/i.test(p)) ? ['map'] : []),
    ],
  }
}

function lookup(row: unknown, key: string): unknown {
  if (!key) return row
  if (row && typeof row === 'object' && Object.hasOwn(row, key)) return (row as Input)[key]
  for (const part of key.split('.')) {
    if (!row || typeof row !== 'object' || !Object.hasOwn(row, part)) return
    row = (row as Input)[part]
  }
  return row
}
const fields = ['id', 'text', 'role', 'scene', 'path', 'visual', 'source', 'kind', 'voiceId'] as const
// Read header-based localization exports, including quoted newlines and double quotes.
// Reject malformed quoting or shifts in column count instead of pairing the wrong take.
function table(raw: string, separator: string) {
  const rows: Input[] = []
  let header: string[] | undefined
  let row: string[] = [],
    field = '',
    quoted = false,
    closed = false
  for (let i = 0; i <= raw.length; ++i) {
    const ch = raw[i]
    if (quoted) {
      check(ch !== undefined, 'Unterminated quoted field.')
      if (ch !== '"') field += ch
      else if (raw[i + 1] === '"') {
        field += '"'
        ++i
      } else {
        quoted = false
        closed = true
      }
    } else if (ch === separator || ch === '\r' || ch === '\n' || ch === undefined) {
      if (ch === '\r' && raw[i + 1] === '\n') ++i
      if (ch !== separator && !row.length && !field && !closed) continue
      check(row.length < 1024, 'Split tables with more than 1024 columns.')
      row.push(field)
      field = ''
      closed = false
      if (ch === separator) continue
      if (!header) {
        header = row.map((k) => k.trim())
        check(header.every(Boolean) && new Set(header).size === header.length, 'Expected unique column names.')
      } else {
        check(header.length === row.length, 'Wrong column count in record ' + (rows.length + 1))
        rows.push(Object.fromEntries(header.map((key, index) => [key, row[index]])))
        check(rows.length <= 10000, 'Split tables over 10000 rows.')
      }
      row = []
    } else if (ch === '"' && !field && !closed) quoted = true
    else {
      check(!closed && ch !== '"', 'Unexpected quote or trailing text.')
      field += ch
    }
  }
  return rows
}

// Keep a dictionary key separate from game data, even if the chosen ID column is absent.
const dictionaryKey = Symbol('dictionaryKey')
function readRows(body: Input, raw: string, file: string) {
  const format = extname(file).toLowerCase()
  check(format === '.json' || body.rows === undefined, 'Only JSON accepts a rows path.')
  if (format === '.csv' || format === '.tsv') return table(raw, format === '.csv' ? ',' : '\t')
  if (format === '.yarn') {
    const rows: Input[] = []
    let scene = '',
      inside = false
    for (const [index, row] of raw.split(/\r?\n/).entries()) {
      const value = row.trim()
      if (value.startsWith('title:')) scene = value.slice(6).trim()
      if (value === '---') {
        inside = true
        continue
      }
      if (value === '===') {
        inside = false
        continue
      }
      if (!inside || !value || /^(?:<<|->|\/\/|#)/.test(value)) continue
      const match = value.match(/^(?:([^:]{1,100}):\s+)?(.+?)(?:\s+#.*)?$/)
      if (!match) continue
      const source = file + ':' + (index + 1)
      check(rows.length < 10000, 'Split Yarn scripts over 10000 cues.')
      rows.push({ id: value.match(/\s#line:([\w.-]+)/)?.[1] || source, role: match[1], text: match[2], scene, source })
    }
    return rows
  }
  check(format === '.json', 'Choose JSON, CSV, TSV or Yarn.')
  const root = JSON.parse(raw)
  const items =
    body.rows === undefined
      ? Array.isArray(root)
        ? root
        : lookup(root, 'lines')
      : lookup(root, str(body.rows, 'rows', 256, true))
  if (items && typeof items === 'object' && !Array.isArray(items)) {
    const entries = Object.entries(items)
    check(entries.length <= 10000, 'Split scripts over 10000 cues.')
    return entries.map(([id, item]) => ({
      [dictionaryKey]: id,
      ...(typeof item === 'string' ? { text: item } : record(item)),
    }))
  }
  return list(items, 'dialogue rows')
}

export async function mapScript(store: StudioProject, body: Input) {
  check(body.mode === undefined || body.mode === 'files' || body.mode === 'packed', 'Expected mode files or packed.')
  const file = str(body.file, 'file', 1024)
  const input = await store.file(file)
  check((await stat(input)).size <= 16 * 1024 * 1024, 'Split script files over 16 MB.')
  const data = readRows(body, (await readFile(input, 'utf8')).replace(/^\uFEFF/, ''), file)
  const custom = record(body.fields ?? {})
  const locales = Object.entries(record(body.translations ?? {}))
  check(locales.length <= 64, 'Too many languages.')
  check(
    Object.keys(custom).every((key) => fields.some((f) => f === key)),
    'Unknown field mapping.',
  )
  const warnings: string[] = [],
    seen = new Set<string>()
  const lines = []
  for (const [i, row] of data.entries()) {
    const source = file + '#' + (i + 1)
    const get = (name: (typeof fields)[number]) => lookup(row, str(custom[name] ?? name, name, 256, true))
    const type = lookup(row, 'type')
    const category = get('kind')
    const rawKind =
      (typeof category === 'string' ? category.trim() : category) ||
      (typeof type === 'string' && (isOtherAudio(type) || /^(?:sound|unknown)$/i.test(type.trim())) ? type : undefined)
    const kind = typeof rawKind === 'string' ? rawKind.trim().toLowerCase() : rawKind
    if (
      (kind && !['voice', 'dialogue', 'dialog', 'speech', 'vo', 'narration'].includes(String(kind))) ||
      (!kind && isOtherAudio(get('path')))
    ) {
      warnings.push(source + ' · skipped ' + (kind || 'non-dialogue audio'))
      continue
    }
    const value = get('text'),
      key = get('id')
    check(
      typeof key !== 'number' || Number.isSafeInteger(key),
      source + ' · use quoted strings for large or non-integer cue IDs.',
    )
    const fallback = (row as { [dictionaryKey]?: string } | null)?.[dictionaryKey] ?? source
    const id = typeof key === 'number' ? String(key) : key === '' || key == null ? fallback : key
    if (typeof value !== 'string' || !value.trim()) {
      warnings.push(source + ' · no literal text')
      continue
    }
    const take = get('path'),
      visual = get('visual')
    const candidate = {
      id,
      text: value,
      translations: locales.length
        ? Object.fromEntries(
            locales.flatMap(([locale, key]) => {
              const translation = lookup(row, str(key, 'translation field', 256))
              return typeof translation === 'string' && translation.trim() ? [[locale, translation]] : []
            }),
          )
        : undefined,
      source: get('source') ?? source,
      role: get('role') ?? undefined,
      scene: get('scene') ?? undefined,
      kind: 'voice',
      voiceId: get('voiceId') ?? undefined,
      path: take || null,
      visual:
        typeof visual === 'string' && visual
          ? { path: visual, kind: visualType(visual)?.startsWith('video/') ? 'animation' : 'frame' }
          : visual || undefined,
    }
    const line = parseLine(candidate)
    check(!seen.has(line.id), 'Duplicate cue id: ' + line.id)
    seen.add(line.id)
    for (const [kind, path] of [
      ['audio', line.path],
      ['visual', line.visual?.path],
    ] as const) {
      if (!path) continue
      const info = await stat(await store.file(path)).catch((error) => {
        if (error.code !== 'ENOENT') throw error
        return null
      })
      if (!info || !info.size) {
        warnings.push(source + ' · missing ' + kind + ' ' + path)
        if (kind === 'audio') line.path = null
        else delete line.visual
      }
    }
    lines.push(line)
  }
  return { plan: { version: 1, project: basename(store.root), mode: body.mode ?? 'files', lines }, warnings }
}
