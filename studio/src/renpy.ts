import { readFile, stat } from 'node:fs/promises'
import { basename, extname } from 'node:path'
import { check, contentType, visualType, type StudioProject } from './project'
import type { Visual } from './types'

// Conservative proposals only. Never import the engine, evaluate a Python expression,
// unpack an archive, or follow an untrusted path supplied by the script.
export async function renpy(store: StudioProject) {
  const files = await store.scan((p) => p.endsWith('.rpy') || visualType(p) || contentType(p))
  const base = files.some((f) => f.startsWith('game/') && f.endsWith('.rpy')) ? 'game/' : ''
  const scripts = files.filter((f) => f.startsWith(base) && f.endsWith('.rpy') && !f.startsWith(base + 'tl/'))
  const paths = new Set(files)
  const warnings: string[] = []
  const blocks = new Map<string, string[]>()
  const roles = new Map<string, string>()
  const declarations = new Map<string, string | null>()
  const implicit = new Map<string, string | null>()
  const unique = (map: Map<string, string | null>, name: string, file: string | null) => {
    map.set(name, map.has(name) && map.get(name) !== file ? null : file)
  }
  for (const path of files) {
    if (path.startsWith(base + 'images/') && visualType(path)?.startsWith('image/')) {
      const name = basename(path, extname(path)).toLowerCase()
      unique(implicit, name, path)
    }
  }
  let bytes = 0
  for (const file of scripts) {
    const path = await store.file(file)
    bytes += (await stat(path)).size
    check(bytes < 32 * 1024 * 1024, 'Limit Ren’Py discovery to 32 MB of scripts.')
    const rows = (await readFile(path, 'utf8')).split(/\r?\n/)
    blocks.set(file, rows)
    for (const row of rows) {
      const who = row.match(/^define\s+(\w+)\s*=\s*Character\(\s*["']([^"']+)["']/)
      if (who) roles.set(who[1], who[2])
      const image = row.match(/^image\s+([^:=]+?)\s*(?:=|:)(.*)$/)
      if (image) {
        const value = image[2].match(/^\s*(?:Movie\(\s*play\s*=\s*)?["']([^"']+)["']\s*\)?\s*(?:#.*)?$/)
        unique(declarations, image[1].trim(), value ? base + value[1] : null)
      }
      if (/config\.auto_voice/.test(row))
        warnings.push(file + ' uses auto_voice. Check IDs against the engine before selecting takes.')
    }
  }
  const lines = []
  for (const [file, rows] of blocks) {
    let scene = '',
      voice: string | null = null,
      visual: Visual | undefined,
      indent = 0,
      visualDepth = 0
    let blocked: number | undefined,
      voiceDepth = 0
    for (const [i, row] of rows.entries()) {
      const raw = row.trim()
      if (!raw || raw.startsWith('#')) continue
      const depth = row.length - row.trimStart().length
      const source = file + ':' + (i + 1)
      const label = raw.match(/^label\s+([\w.]+)/)
      if (label) {
        scene = label[1]
        indent = depth
        voice = null
        visual = undefined
        blocked = undefined
        continue
      }
      if (depth <= indent) scene = ''
      if (!scene) continue
      if (blocked !== undefined && depth > blocked) continue
      blocked = undefined
      if (depth < visualDepth) visual = undefined
      if (depth !== voiceDepth) voice = null
      if (/^(?:python\b|init\b|screen\b)/.test(raw)) {
        blocked = depth
        visual = undefined
        voice = null
        continue
      }
      if (/^(?:if\b|elif\b|else:|menu\b|while\b|jump\b|call\b|return\b|\$)/.test(raw)) {
        visual = undefined
        voice = null
        continue
      }
      if (/^scene(?:\s|$)/.test(raw)) {
        visual = undefined
        visualDepth = depth
        voice = null
        const name = raw
          .slice(5)
          .trim()
          .split(/\s+(?:with|at|onlayer)(?:\s+|$)|\s+#/)[0]
          .replace(/:$/, '')
        const src = declarations.has(name) ? declarations.get(name) : implicit.get(name)
        if (src && paths.has(src) && visualType(src))
          visual = { path: src, kind: visualType(src)?.startsWith('video/') ? 'animation' : 'background' }
        else if (name) warnings.push(source + ' · unresolved scene ' + name)
        continue
      }
      if (/^voice\b/.test(raw)) {
        voiceDepth = depth
        const ref = raw.match(/^voice\s+["']([^"']+)["']\s*(?:#.*)?$/)
        const path = ref && base + ref[1]
        voice = path && paths.has(path) && contentType(path) ? path : null
        if (!voice) warnings.push(source + ' · unresolved voice')
        continue
      }
      if (/^(?:play|queue|stop|sound|show|hide|with|pause|window|image|define|extend|centered|nvl)\b/.test(raw))
        continue
      const say = raw.match(/^(?:(\w+|"(?:[^"\\]|\\.)*")\s+)?("(?:[^"\\]|\\.)*")(?:\s+id\s+([\w.-]+))?\s*(?:#.*)?$/)
      if (!say) {
        voice = null
        continue
      }
      let text: string
      try {
        text = JSON.parse(say[2])
      } catch {
        warnings.push(source + ' · inspect string escapes')
        voice = null
        continue
      }
      const speaker = say[1] ?? ''
      if (text.trim())
        lines.push({
          id: say[3] || source,
          role: roles.get(speaker) ?? speaker.replace(/^"|"$/g, ''),
          text,
          scene,
          source,
          path: voice,
          visual,
        })
      voice = null
    }
  }
  if (!lines.length) warnings.push('No literal dialogue found. Inspect scripts and packed assets with the creator.')
  return { plan: { version: 1, project: basename(store.root), mode: 'files', lines }, warnings }
}
