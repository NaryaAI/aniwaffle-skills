// Turns a character made with Mezame into a narrator: node tell.mjs add <address or folder>
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { CELL, LAYERS } from './face.mjs'
import { Stop, ffmpeg, run } from './ffmpeg.mjs'

export const OWN = join(homedir(), '.aniwaffle-screencast', 'narrators')

const FILE = /^[\w-]+\.(webp|png|jpe?g)$/

async function fetchCharacter(address, dir) {
  const url = new URL(address), id = url.pathname.split('/').filter(Boolean).at(-1) ?? ''
  if (!/^[\w-]+$/.test(id)) throw new Stop('Give the address of one character, for example http://localhost:8790/c/abc123')
  const get = async path => {
    const r = await fetch(new URL(path, url), { signal: AbortSignal.timeout(20000), redirect: 'error' }).catch(() => { throw new Stop(`Nothing answers at ${url.host}. Start Mezame first.`) })
    if (!r.ok) throw new Stop(`${url.host} answered ${r.status} for ${path}. Is Mezame running, and is this character made on this computer?`)
    return r
  }
  const doc = await (await get(`/api/characters/${id}`)).json()
  for (const file of [doc.base, ...Object.values(doc.cells ?? {})]) {
    if (!FILE.test(file)) throw new Stop('This character has a file with an unexpected name.')
    await writeFile(join(dir, file), Buffer.from(await (await get(`/media/${id}/${file}`)).arrayBuffer()))
  }
  return doc
}

export async function add(from, { id, name, ja, en, to = OWN } = {}) {
  const work = await mkdtemp(join(tmpdir(), 'narrator-'))
  try {
    const web = /^https?:\/\//.test(from), dir = web ? work : resolve(from)
    if (!web && !existsSync(join(dir, 'ja.json'))) throw new Stop(`${dir} has no ja.json. Give a character folder from Mezame's seed folder, or the address of a character.`)
    const doc = web ? await fetchCharacter(from, work) : JSON.parse(await readFile(join(dir, 'ja.json'), 'utf8'))
    if (!doc.base || !doc.crop || !doc.face) throw new Stop('This character is not finished yet.')
    id ??= (web ? new URL(from).pathname.split('/').filter(Boolean).at(-1) : basename(dir)).toLowerCase()
    if (!/^[a-z0-9-]+$/.test(id)) throw new Stop('The id may only have small letters, digits and hyphens.')

    // A square around the head. Everything after this lives inside it.
    const { w, h, face: [x0, y0, x1, y1], crop: [cx, cy, cr] } = doc, side = Math.round(Math.min((y1 - y0) * 2, w, h))
    const left = Math.round(Math.min(Math.max((x0 + x1) / 2 - side / 2, 0), w - side)), top = Math.round(Math.min(Math.max((y0 + y1) / 2 - side * .52, 0), h - side))
    const s = CELL / side, q = Math.round(2 * cr * s), px = Math.round((cx - cr - left) * s), py = Math.round((cy - cr - top) * s), room = 2 * CELL
    const layers = LAYERS.filter(l => doc.cells?.[l]), files = [doc.base, ...LAYERS.map(l => doc.cells?.[l])]
    const inputs = [], graph = [], spots = []
    let n = 0
    files.forEach((file, i) => {
      if (!file) return
      inputs.push('-i', join(dir, file))
      graph.push(i ? `[${n}]format=rgba,scale=${q}:${q}:flags=lanczos,pad=${q + 2 * room}:${q + 2 * room}:${room}:${room}:color=black@0,crop=${CELL}:${CELL}:${room - px}:${room - py}[c${i}]`
        : `[${n}]format=rgba,crop=${side}:${side}:${left}:${top},scale=${CELL}:${CELL}:flags=lanczos[c0]`)
      spots.push([i, n++])
    })
    graph.push(`color=black@0:s=${CELL * 3}x${CELL * 3},format=rgba[o0]`)
    spots.forEach(([i], k) => graph.push(`[o${k}][c${i}]overlay=${i % 3 * CELL}:${Math.floor(i / 3) * CELL}:format=rgb[o${k + 1}]`))
    const [encoders] = await run('ffmpeg', ['-hide_banner', '-encoders']), webp = / libwebp /.test(encoders.toString()), out = join(to, id), faces = webp ? 'faces.webp' : 'faces.png'
    await mkdir(out, { recursive: true })
    await ffmpeg([...inputs, '-filter_complex', graph.join(';'), '-map', `[o${spots.length}]`, '-frames:v', 1, ...(webp ? ['-c:v', 'libwebp', '-quality', 88, '-compression_level', 6] : []), join(out, faces)])
    const about = { name: name ?? doc.name, voices: { ja: ja ?? doc.voice?.id, en: en ?? doc.voice?.id }, faces, layers, square: [left, top, side], size: [w, h], face: [x0, y0, x1, y1], openMouth: !!doc.openMouth }
    await writeFile(join(out, 'narrator.json'), JSON.stringify(about, null, 2) + '\n')
    return { id, folder: out, ...about }
  } finally {
    await rm(work, { recursive: true, force: true })
  }
}
