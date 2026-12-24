// From a script to a finished video.
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { existsSync, readFileSync } from 'node:fs'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { basename, dirname, extname, isAbsolute, join, resolve } from 'node:path'
import { Actor, loadFace } from './face.mjs'
import { Stop, each, ffmpeg, leveling, probe } from './ffmpeg.mjs'
import { drawSheets, folder } from './look.mjs'
import { DO, KEYS, tour } from './record.mjs'
import { RATE, speak } from './speech.mjs'

const FACE_FPS = 30
const LEAD = .15, GAP = .25          // seconds of silence before a line and, at least, between two lines
const LATE = .6                      // how long a line may run into the next scene before the picture waits for it
const FASTEST = 1.12                 // more speed-up than this sounds hurried
const LONG_SIDE = 1920
const CORNERS = ['bottom-left', 'bottom-right', 'top-left', 'top-right']

// The tags that steer the voice steer the face as well.
const FACE = { happy: 'happy', surprised: 'surprised', embarrassed: 'shy', sad: 'sad', afraid: 'sad', disgusted: 'sad' }
const SOUND = { laughing: ['happy', 5], sighing: ['sad', 5], crying: ['sad', 6], sniffing: ['sad', 2], groaning: ['sad', 4], gasping: ['surprised', 2] }
const TAG = /<(\/?)([a-z:]+)>|\[([a-z]+)\]/g

export const plain = say => say.replace(TAG, '').replace(/\s+/g, ' ').trim()
const r2 = x => Math.round(x * 100) / 100

/** How long a piece of plain text takes to say, roughly, in seconds. Measured with the voices of the narrators. */
export function estimate(text) {
  const count = re => (text.match(re) ?? []).length
  return count(/[\u3040-\u30ff\u3400-\u9fff\uff66-\uff9f々〆]/g) * .165 + count(/[A-Za-z0-9'À-ÿ]/g) * .066 + count(/[、,;:，：]/g) * .4 + count(/…+|\.{2,}/g) * .9 + count(/[。！？!?]+|\.(?!\.)/g) * .4
}

/** The same for a line with its tags: sounds take time, and quiet feelings are spoken slowly. */
export function sayTime(say) {
  const slow = [...say.matchAll(/<(sad|embarrassed|afraid)>(.*?)<\/\1>/gs)].reduce((n, m) => n + estimate(m[2].replace(TAG, '')), 0)
  return estimate(plain(say)) + slow * .2 + (say.match(/\[[a-z]+\]/g) ?? []).length * 1.2
}

/** The expressions of a line, in order, each with its share of the speaking time. */
export function moods(say) {
  const parts = []
  let mood = 'neutral', at = 0
  const push = (m, w) => { if (w > 0) parts.at(-1)?.mood === m ? parts.at(-1).weight += w : parts.push({ mood: m, weight: w }) }
  for (const t of say.matchAll(TAG)) {
    push(mood, estimate(say.slice(at, t.index)))
    if (t[3]) { const [m, w] = SOUND[t[3]] ?? [mood, 2]; push(m, w / 4) }
    else if (t[2] in FACE) mood = t[1] ? 'neutral' : FACE[t[2]]
    at = t.index + t[0].length
  }
  push(mood, estimate(say.slice(at)))
  const all = parts.reduce((n, p) => n + p.weight, 0) || 1
  return parts.map(p => ({ mood: p.mood, share: p.weight / all }))
}

export function readScript(file, cast) {
  let s
  try { s = JSON.parse(readFileSync(file, 'utf8')) } catch (e) { throw new Stop(`Cannot read ${file}: ${e.message}`) }
  const wrong = why => { throw new Stop(`${basename(file)}: ${why}`) }, near = p => isAbsolute(p) ? p : resolve(dirname(file), p)
  const steps = s.url ? readSteps(s, wrong) : null, said = steps ? steps.filter(p => p.say) : s.lines
  if (!steps && (typeof s.video !== 'string' || !existsSync(near(s.video)))) wrong('"video" must name an existing file, relative to the script. To record a web page instead, give "url" and "steps".')
  if (!Array.isArray(said) || !said.length) wrong(steps ? 'no step has a "say".' : '"lines" is empty.')
  const narrator = s.narrator ?? 'catalina', who = cast[narrator]
  if (!who) wrong(`there is no narrator "${narrator}". Choose from ${Object.keys(cast).join(', ')}.`)
  const corner = s.corner ?? 'bottom-left', size = s.size ?? .3, original = s.original ?? (steps ? 1 : .8)
  if (!(size >= .12 && size <= .6)) wrong('"size" is a share of the shorter side of the picture, from 0.12 to 0.6.')
  if (!(original >= 0 && original <= 1)) wrong('"original" is the loudness of the video\'s own sound, from 0 to 1.')
  let last = -1
  const lines = said.map((l, i) => {
    const n = steps ? `step ${steps.indexOf(l) + 1}` : `line ${i + 1}`
    if (!steps && (!(l.at >= 0) || l.at <= last)) wrong(`${n}: "at" must be a time in seconds, later than the line before.`)
    if (typeof l.say !== 'string' || !plain(l.say)) wrong(`${n}: "say" is empty.`)
    if (l.say.length > 500) wrong(`${n}: "say" is longer than 500 characters. Split it.`)
    if (l.corner) wrong(`${n}: the narrator stays in one corner. Set "corner" for the whole script.`)
    if (l.voice !== undefined && typeof l.voice !== 'string') wrong(`${n}: "voice" must be an Aniwaffle voice id.`)
    last = l.at
    return steps ? l : { ...l }
  })
  if (!CORNERS.includes(corner)) wrong(`"corner" must be one of ${CORNERS.join(', ')}.`)
  const japanese = /[\u3040-\u30ff]/.test(lines.map(l => l.say).join('')), voice = s.voice ?? who.voices[japanese ? 'ja' : 'en']
  if (!voice) wrong('this narrator has no voice. Add "voice" with an Aniwaffle voice id.')
  const name = basename(file, extname(file)), video = steps ? join(dirname(file), `${name}.recorded.mp4`) : near(s.video), out = near(s.out ?? `${basename(steps ? file : video, extname(steps ? file : video))}-told.mp4`)
  if (out === video) wrong('"out" would overwrite the video.')
  const web = steps && { url: s.url, steps, before: s.before ?? [], width: s.window?.[0] ?? 1280, height: s.window?.[1] ?? 720, lang: s.lang ?? (japanese ? 'ja' : 'en'), profile: s.profile && near(s.profile) }
  return { video, out, narrator, who, voice, corner, size, original, lines, full: !!s.full, web }
}

function readSteps(s, wrong) {
  if (!/^(https?|file):\/\//.test(s.url)) wrong('"url" must start with http://, https:// or file://.')
  if (!Array.isArray(s.steps) || !s.steps.length) wrong('"steps" is empty.')
  if (s.window && !(Array.isArray(s.window) && s.window.length === 2 && s.window.every(n => n >= 320 && n <= 2560))) wrong('"window" must be [width, height], each from 320 to 2560.')
  for (const [where, list] of [['step', s.steps], ['"before" step', s.before ?? []]]) list.forEach((p, i) => {
    const no = why => wrong(`${where} ${i + 1}: ${why}`)
    if (p.listen && (p.say || !p.do)) no('"listen" waits for a sound that this step starts, so it needs a "do" and no "say".')
    if (p.do && !DO.includes(p.do)) no(`"do" must be one of ${DO.join(', ')}.`)
    if (!p.do && !p.say && !p.wait && !p.until) no('has nothing to do or say.')
    if (['click', 'hover', 'type'].includes(p.do) && typeof p.on !== 'string') no('needs "on": a CSS selector, or "text=" and the words on the page.')
    if (p.do === 'type' && typeof p.text !== 'string') no('needs "text".')
    if (p.do === 'press' && !(p.key in KEYS)) no(`"key" must be one of ${Object.keys(KEYS).join(', ')}.`)
    if (p.do === 'scroll' && typeof p.on !== 'string' && !(Math.abs(p.by) > 0)) no('needs "on", or "by" in screens, for example 0.8 or -1.')
    if (p.do === 'open' && typeof p.url !== 'string') no('needs "url".')
    if (p.wait !== undefined && !(p.wait >= 0 && p.wait <= 30)) no('"wait" is a time in seconds, up to 30.')
  })
  return s.steps.map(p => ({ ...p }))
}

/** Is the middle of this box behind the narrator? */
function covered([x, y, w, h], { size, corner, web: { width: W, height: H } }) {
  const side = Math.min(W, H) * size, edge = Math.min(W, H) * .03, cx = x + w / 2, cy = y + h / 2
  return (corner.endsWith('left') ? cx < edge + side : cx > W - side - edge) && (corner.startsWith('top') ? cy < edge + side : cy > H - side - edge)
}

function stepReport(s, done) {
  return s.web.steps.map((p, i) => ({ step: i + 1, ...(p.do && { do: p.do }), ...(p.on && { on: p.on }), ...(p.say && { needs: r2(sayTime(p.say)), say: plain(p.say) }), ...(done[i].box && ['click', 'hover', 'type'].includes(p.do) && covered(done[i].box, s) && { behind_narrator: 'Scroll it higher first, make "window" larger or "size" smaller.' }), ...(done[i].over && { covered_by: done[i].over }), ...(done[i].silent && { silent: 'The page played nothing here.' }) }))
}

/** Does every step once without recording, so that a wrong target costs nothing. */
async function rehearse(file, s) {
  const { done } = await tour(s.web), across = s.web.width >= s.web.height ? 3 : 5, cw = across === 3 ? 640 : 380, ch = Math.round(cw * s.web.height / s.web.width / 2) * 2
  const pictures = await each(done, 6, async d => (await ffmpeg(['-f', 'mjpeg', '-i', '-', '-vf', `scale=${cw}:${ch}`, '-frames:v', 1, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], d.still))[0])
  const sheets = await drawSheets(pictures, done.map((_, i) => String(i + 1)), join(folder(file), 'look'), cw, ch, across), steps = stepReport(s, done)
  return { narrator: s.narrator, voice: s.voice, characters: s.lines.reduce((n, l) => n + l.say.length, 0), seconds: Math.round(steps.reduce((n, p, i) => n + Math.max(p.needs ? p.needs + .35 : 0, p.do ? 1.5 : 0) + (s.web.steps[i].wait ?? 0), 1)), sheets, steps }
}

function timing(lines, secs) {
  return lines.map((l, i) => ({ ...l, room: (lines[i + 1]?.at ?? secs) - l.at - (i + 1 < lines.length ? GAP : .2) }))
}

export async function check(file, cast) {
  const s = readScript(file, cast)
  if (s.web) return rehearse(file, s)
  const { seconds } = await probe(s.video)
  if (s.lines.at(-1).at >= seconds) throw new Stop(`The last line starts after the end of the video (${r2(seconds)} s).`)
  const lines = timing(s.lines, seconds).map((l, i) => {
    const needs = sayTime(l.say)
    return { line: i + 1, at: l.at, room: r2(l.room), needs: r2(needs), ...(needs > l.room * FASTEST + .3 && { too_long: `Cut about ${Math.ceil((1 - l.room / needs) * 100)}%, or start the next line later.` }), say: plain(l.say) }
  })
  return { narrator: s.narrator, voice: s.voice, characters: s.lines.reduce((n, l) => n + l.say.length, 0), too_long: lines.filter(l => l.too_long).map(l => l.line), lines }
}

/**
 * Gives every line its place. A line that is too long for its scene is first spoken a little faster, then it may run into the
 * next scene, and when that is not enough the picture waits. Returns the new length and the waits as [time in the video, seconds].
 */
export async function fit(lines, secs) {
  const waits = []
  let free = 0, shift = 0
  for (const [i, l] of lines.entries()) {
    let at = l.at + shift + LEAD
    if (free > at + LATE) {
      const wait = free - at - LATE
      waits.push([Math.max(0, l.at - .1), wait])
      shift += wait
      at += wait
    }
    l.seen = l.at + shift
    l.from = Math.max(at, free)
    const until = shift + (i + 1 < lines.length ? lines[i + 1].at + LEAD - GAP : secs - .2)
    l.speed = Math.min(FASTEST, Math.max(1, l.pcm.length / RATE / Math.max(.1, until - l.from)))
    if (l.speed > 1.01) {
      const [b] = await ffmpeg(['-f', 'f32le', '-ar', RATE, '-ac', 1, '-i', '-', '-af', `atempo=${l.speed.toFixed(4)}`, '-f', 'f32le', '-'], Buffer.from(l.pcm.buffer, l.pcm.byteOffset, l.pcm.byteLength))
      l.pcm = new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + (b.byteLength & ~3)))
    } else l.speed = 1
    l.to = l.from + l.pcm.length / RATE
    free = l.to + GAP
  }
  return { total: Math.max(secs + shift, lines.at(-1).to + .5), waits }
}

/** Loudness around one sample, on the scale the mouth expects. */
function loudness(pcm, i, n = 1024) {
  let sum = 0
  for (let k = Math.max(0, i); k < Math.min(pcm.length, i + n); k++) sum += pcm[k] ** 2
  return Math.sqrt(sum / n) * 1000
}

/** Turns the shares of a line into times, moved to the quietest moment nearby so the face changes between two words. */
function faces(l) {
  const parts = moods(l.say), n = l.pcm.length
  let done = 0
  return parts.map((p, i) => {
    let from = done * n
    done += p.share
    if (i) {
      let best = Infinity, at = from
      for (let k = from - .35 * RATE; k <= from + .35 * RATE; k += RATE / 100) { const v = loudness(l.pcm, Math.round(k), 720); if (v < best) { best = v; at = k } }
      from = at
    }
    return { mood: p.mood, from: l.from + Math.max(0, from) / RATE }
  })
}

const stamp = t => { const ms = Math.round(t * 1000); return `${[ms / 36e5, ms / 6e4 % 60, ms / 1000 % 60].map(x => String(Math.floor(x)).padStart(2, '0')).join(':')},${String(ms % 1000).padStart(3, '0')}` }
const subtitles = (lines, text) => lines.map((l, i) => `${i + 1}\n${stamp(l.from)} --> ${stamp(l.to + .15)}\n${text(l)}\n`).join('\n')

export async function make(file, cast) {
  const s = readScript(file, cast), started = Date.now(), work = join(dirname(file), 'voice')
  let v = s.web ? null : await probe(s.video), spoken = 0, steps, sounds = [], unheard = []
  if (v && s.lines.at(-1).at >= v.seconds) throw new Stop(`The last line starts after the end of the video (${r2(v.seconds)} s).`)
  // A free Aniwaffle account may speak three lines at the same time.
  await each(s.lines, 3, async l => {
    const { pcm, fresh } = await speak(l.say, l.voice ?? s.voice, work)
    l.pcm = pcm
    if (fresh) spoken += l.say.length
  })
  if (s.web) {        // the voice is ready, so the page can wait for it
    const { done, ...ears } = await tour({ ...s.web, lengths: s.web.steps.map(p => p.pcm ? p.pcm.length / RATE : 0), film: s.video })
    s.web.steps.forEach((p, i) => { p.at = r2(done[i].at) })
    ;({ sounds, unheard } = ears)
    steps = stepReport(s, done).filter(p => p.behind_narrator || p.covered_by || p.silent)
    v = await probe(s.video)
    // The same as a script for the recording: change a line there and the page does not have to be recorded again.
    const { url, steps: _, before, window, lang, profile, ...rest } = JSON.parse(await readFile(file, 'utf8'))
    await writeFile(s.video.replace(/mp4$/, 'json'), JSON.stringify({ video: basename(s.video), original: s.original, ...rest, out: basename(s.out), lines: s.lines.map(({ at, say, sub, voice }) => ({ at, say, sub, voice })) }, null, 1) + '\n')
  }
  const { total, waits } = await fit(s.lines, v.seconds)
  const voice = new Float32Array(Math.ceil(total * RATE))
  for (const l of s.lines) { const o = Math.round(l.from * RATE); for (let i = 0; i < l.pcm.length && o + i < voice.length; i++) voice[o + i] += l.pcm[i] }
  const raw = join(work, `mix-${process.pid}.wav`), part = join(dirname(s.out), `.${basename(s.out, extname(s.out))}.part.mp4`)
  await mkdir(dirname(s.out), { recursive: true })
  try {
    await ffmpeg(['-f', 'f32le', '-ar', RATE, '-ac', 1, '-i', '-', '-c:a', 'pcm_f32le', raw], Buffer.from(voice.buffer))
    const gain = await leveling(raw)

    const small = s.full ? 1 : Math.min(1, LONG_SIDE / Math.max(v.width, v.height)), W = Math.round(v.width * small / 2) * 2, H = Math.round(v.height * small / 2) * 2
    const size = Math.round(Math.min(W, H) * s.size / 2) * 2, edge = Math.round(Math.min(W, H) * .03), fps = v.fps > 45 ? 60 : 30
    const face = await loadFace(s.who.folder, size), actor = new Actor(face.about)
    const x = s.corner.endsWith('left') ? edge : W - size - edge, y = s.corner.startsWith('top') ? edge : H - size - edge
    // The colors of the video stay as they are, tagged or not. Only the narrator is converted to match, and the rare formats that H.264 players do not expect.
    const kept = !v.matrix || v.matrix === 'unknown' || ['bt709', 'smpte170m', 'bt470bg'].includes(v.matrix), tagged = kept && v.matrix && v.matrix !== 'unknown'
    const matrix = !kept || v.matrix === 'bt709' || (!tagged && Math.max(W, H) >= 1280) ? 'bt709' : 'bt601'
    const tags = !kept ? ['-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709'] : tagged ? ['-colorspace', v.matrix, ...(v.primaries ? ['-color_primaries', v.primaries] : []), ...(v.transfer ? ['-color_trc', v.transfer] : [])] : []
    const later = ['PTS-STARTPTS', ...waits.map(([t, d]) => `gte(T-STARTT,${t.toFixed(3)})*${d.toFixed(3)}/TB`)].join('+')
    const graph = [
      `[0:v:0]setpts='${later}',fps=${fps},tpad=stop_mode=clone:stop_duration=${(Math.max(0, total - v.seconds) + 1).toFixed(2)},scale=${W}:${H}:flags=lanczos:${kept ? '' : 'out_color_matrix=bt709:'}out_range=tv,setsar=1,format=yuv420p[v]`,
      `[1:v]scale=out_color_matrix=${matrix}:out_range=tv,format=yuva420p[n]`,
      `[v][n]overlay=${x}:${y}:eof_action=repeat,format=yuv420p[o]`,
      `[2:a]volume=${gain.toFixed(2)}dB,aresample=48000,alimiter=limit=0.8:level=0,aformat=channel_layouts=stereo[say]`,
      v.sound && s.original > 0
        ? `[say]asplit[n1][n2];[0:a:0]asetpts='${later}',aresample=48000:async=1:min_hard_comp=0.02,aformat=channel_layouts=stereo,volume=${s.original},apad[bg];[bg][n1]sidechaincompress=threshold=0.015:ratio=12:attack=60:release=500[low];[low][n2]amix=inputs=2:duration=shortest:normalize=0,alimiter=limit=0.9:level=0[s]`
        : '[say]anull[s]',
    ].join(';')
    const ff = spawn('ffmpeg', ['-y', '-v', 'error', '-i', s.video, '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${size}x${size}`, '-r', String(FACE_FPS), '-i', '-', '-i', raw, '-filter_complex', graph, '-map', '[o]', '-map', '[s]',
      '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', ...tags, '-color_range', 'tv', '-c:a', 'aac', '-b:a', '160k', '-movflags', '+faststart', '-t', total.toFixed(3), part], { stdio: ['pipe', 'ignore', 'pipe'], windowsHide: true })
    let trouble = '', gone = false
    ff.stderr.on('data', d => { trouble += d })
    ff.stdin.on('error', () => { gone = true })
    const closed = once(ff, 'close').finally(() => { gone = true; ff.stdin.emit('drain') })
    const changes = s.lines.flatMap(l => [...faces(l), { mood: 'neutral', from: l.to + .5 }])
    for (let n = 0, k = 0; n < Math.ceil(total * FACE_FPS) && !gone; n++) {
      const t = n / FACE_FPS, line = s.lines.find(l => l.from <= t && t < l.to)
      // Each line starts with its own expression a moment before its first word.
      while (k < changes.length && changes[k].from - .1 <= t) { if (!(changes[k].mood === 'neutral' && changes[k + 1]?.from - .1 <= t)) actor.feel(changes[k].mood); k++ }
      const list = actor.update(t * 1000, line ? loudness(voice, Math.round((t + .025) * RATE)) : null)
      if (!ff.stdin.write(Buffer.from(face.draw(list, actor.pose)))) await once(ff.stdin, 'drain')
    }
    ff.stdin.end()
    const [code] = await closed
    if (code) throw new Stop(`FFmpeg could not write the video: ${trouble.trim().split('\n').slice(-4).join('\n')}`)
    await rename(part, s.out)
  } finally { await rm(raw, { force: true }); await rm(part, { force: true }) }
  const srt = s.out.replace(/\.\w+$/, '')
  await writeFile(`${srt}.srt`, subtitles(s.lines, l => plain(l.say)))
  if (s.lines.every(l => l.sub)) await writeFile(`${srt}.sub.srt`, subtitles(s.lines, l => l.sub))
  return {
    video: s.out, seconds: r2(total), subtitles: s.lines.every(l => l.sub) ? [`${srt}.srt`, `${srt}.sub.srt`] : [`${srt}.srt`], characters_spoken_now: spoken, ...(s.web && { recording: s.video, script_of_recording: s.video.replace(/mp4$/, 'json') }), ...(steps?.length && { check: steps }), ...(sounds.length && { page_sounds: sounds.map(([from, to]) => ({ from: r2(from), to: r2(to) })) }), ...(unheard.length && { sounds_not_recorded: unheard }), took: r2((Date.now() - started) / 1000),
    picture_waits: waits.map(([t, d]) => ({ at: r2(t), seconds: r2(d) })),
    lines: s.lines.map((l, i) => ({ line: i + 1, scene: r2(l.seen), from: r2(l.from), to: r2(l.to), ...(l.speed > 1 && { faster: r2(l.speed) }), ...(l.from - l.seen > .4 && { late: r2(l.from - l.seen - LEAD) }), say: plain(l.say) })),
  }
}
