// Lets an agent watch a video: finds the moments the picture changes and draws sheets of stills with their times.
import { mkdir, rm } from 'node:fs/promises'
import { basename, dirname, extname, join } from 'node:path'
import { each, ffmpeg, probe, run } from './ffmpeg.mjs'

const RATE = 10, SMALL = 256         // pictures a second and width of the copy that is compared
const LONGEST = 3                    // seconds without a still, at most
const FONT = { 0: '111101101101111', 1: '010110010010111', 2: '111001111100111', 3: '111001111001111', 4: '101101111001001', 5: '111100111001111', 6: '111100111101111', 7: '111001010010010', 8: '111101111101111', 9: '111101111001111', '.': '000000000000010' }

export const folder = video => join(dirname(video), `${basename(video, extname(video))}.tell`)
const r2 = x => Math.round(x * 100) / 100

function place(x, y, w, h) {
  const a = ['top', 'middle', 'bottom'][Math.min(2, Math.floor(y / h * 3))], b = ['left', 'center', 'right'][Math.min(2, Math.floor(x / w * 3))]
  return a === 'middle' && b === 'center' ? 'center' : `${a} ${b}`
}

/** Groups the differences between neighboring pictures into changes. */
export function findChanges(px, w, h) {
  const size = w * h, count = Math.floor(px.length / size), least = size * .0012, active = [], series = new Float32Array(count)
  for (let n = 1; n < count; n++) {
    let hits = 0, x0 = w, y0 = h, x1 = 0, y1 = 0
    const cols = new Uint16Array(w), rows = new Uint16Array(h)
    for (let i = 0, a = (n - 1) * size, b = n * size; i < size; i++) if (Math.abs(px[a + i] - px[b + i]) > 14) { hits++; cols[i % w]++; rows[i / w | 0]++ }
    series[n] = hits / size
    if (hits < least) continue
    // The box leaves out stray pixels such as the pointer.
    const part = hits * .02
    let c = 0; for (let i = 0; i < w; i++) if ((c += cols[i]) > part) { x0 = i; break }
    c = 0; for (let i = w - 1; i >= 0; i--) if ((c += cols[i]) > part) { x1 = i + 1; break }
    c = 0; for (let i = 0; i < h; i++) if ((c += rows[i]) > part) { y0 = i; break }
    c = 0; for (let i = h - 1; i >= 0; i--) if ((c += rows[i]) > part) { y1 = i + 1; break }
    active.push({ n, hits, box: [x0, y0, x1, y1] })
  }
  const out = []
  for (const a of active) {
    const last = out.at(-1)
    if (last && a.n - last.to <= 2 && !(a.hits > last.peak * 4 && a.n - last.from > 4)) {
      last.to = a.n; last.peak = Math.max(last.peak, a.hits); last.sum += a.hits
      last.box = [Math.min(last.box[0], a.box[0]), Math.min(last.box[1], a.box[1]), Math.max(last.box[2], a.box[2]), Math.max(last.box[3], a.box[3])]
    } else out.push({ from: a.n, to: a.n, peak: a.hits, sum: a.hits, box: a.box })
  }
  const found = out.map(c => ({ at: c.from / RATE, until: c.to / RATE, share: c.peak / size, box: c.box, where: place((c.box[0] + c.box[2]) / 2, (c.box[1] + c.box[3]) / 2, w, h) }))
  // While everything moves, a cut still stands out from the pictures around it.
  for (const c of out) if (c.to - c.from > 1.6 * RATE) for (let n = c.from + 5; n <= c.to; n++) {
    const near = [...series.slice(Math.max(1, n - 8), n), ...series.slice(n + 1, n + 9)].sort((a, b) => a - b), middle = near[near.length >> 1]
    if (series[n] > .12 && series[n] > middle * 2.2 && series[n] >= Math.max(...series.slice(n - 3, n + 4))) found.push({ at: n / RATE, until: n / RATE, share: series[n], where: 'whole picture', cut: true })
  }
  return found.sort((a, b) => a.at - b.at)
}

/** How much happens and how much stands in each corner, where the narrator would cover it. */
function corners(px, w, h) {
  const size = w * h, count = Math.floor(px.length / size), r = Math.round(Math.min(w, h) * .32), out = {}
  for (const [name, ox, oy] of [['bottom-left', 0, h - r], ['bottom-right', w - r, h - r], ['top-left', 0, 0], ['top-right', w - r, 0]]) {
    let edges = 0, moves = 0, n = 0
    for (let k = 0; k < count; k += 5) for (let y = oy; y < oy + r - 1; y++) for (let x = ox; x < ox + r - 1; x++) {
      const i = k * size + y * w + x
      n++
      if (Math.abs(px[i] - px[i + 1]) > 18 || Math.abs(px[i] - px[i + w]) > 18) edges++
      if (k && Math.abs(px[i] - px[i - 5 * size]) > 14) moves++
    }
    out[name] = Math.round((edges + moves) / n * 100)
  }
  return out
}

function label(sheet, W, x, y, text, scale) {
  const wide = text.length * 4 * scale + scale, high = 7 * scale
  const dot = (a, b, c) => { const i = (b * W + a) * 3; sheet[i] = c[0]; sheet[i + 1] = c[1]; sheet[i + 2] = c[2] }
  for (let j = 0; j < high; j++) for (let i = 0; i < wide; i++) dot(x + i, y + j, [0, 0, 0])
  ;[...text].forEach((ch, k) => [...FONT[ch]].forEach((on, i) => {
    if (on === '1') for (let j = 0; j < scale; j++) for (let l = 0; l < scale; l++) dot(x + scale + k * 4 * scale + i % 3 * scale + l, y + scale + Math.floor(i / 3) * scale + j, [255, 230, 0])
  }))
}

/** Puts RGB pictures of cw x ch on numbered sheets, each with its label, and returns the files. */
export async function drawSheets(pictures, labels, out, cw, ch, across) {
  const per = across * Math.max(1, Math.floor(1300 / ch)), sheets = []
  await rm(out, { recursive: true, force: true })
  await mkdir(out, { recursive: true })
  for (let k = 0; k < pictures.length; k += per) {
    const some = pictures.slice(k, k + per), rows = Math.ceil(some.length / across), W = across * (cw + 6) - 6, H = Math.ceil((rows * (ch + 6) - 6) / 2) * 2, sheet = Buffer.alloc(W * H * 3, 40)
    for (const [i, pic] of some.entries()) {
      const x = i % across * (cw + 6), y = Math.floor(i / across) * (ch + 6)
      if (pic.length < cw * ch * 3) continue
      for (let j = 0; j < ch; j++) pic.copy(sheet, ((y + j) * W + x) * 3, j * cw * 3, (j + 1) * cw * 3)
      label(sheet, W, x, y, labels[k + i], 5)
    }
    const file = join(out, `sheet-${k / per + 1}.jpg`)
    await ffmpeg(['-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', `${W}x${H}`, '-i', '-', '-q:v', 3, file], sheet)
    sheets.push({ file, shows: labels.slice(k, k + per).map(Number) })
  }
  return sheets
}

export async function look(video, dir = folder(video)) {
  const v = await probe(video), w = SMALL, h = Math.max(2, Math.round(SMALL * v.height / v.width)), out = join(dir, 'look')
  const [px] = await run('ffmpeg', ['-v', 'error', '-i', video, '-map', '0:v:0', '-vf', `fps=${RATE},scale=${w}:${h}:flags=area,format=gray`, '-f', 'rawvideo', '-'])
  const changes = findChanges(px, w, h), end = Math.floor(px.length / w / h) / RATE

  // One still right after each change, more while a long one goes on, and some in between so that nothing is missed.
  let most = 72, picks = []
  const ranked = [...changes].sort((a, b) => b.share - a.share).slice(0, most).sort((a, b) => a.at - b.at || b.until - a.until)
  for (const c of ranked) {
    picks.push({ time: Math.min(c.until + .1, end - .05), change: c })
    if (c.until - c.at > 1.6) for (let t = c.at + .8; t < c.until - .5; t += 1.5) picks.push({ time: t })
  }
  picks.push({ time: 0 })
  picks.sort((a, b) => a.time - b.time)
  const gap = Math.max(LONGEST, end / most), all = []
  for (const [i, p] of picks.entries()) {
    all.push(p)
    const next = picks[i + 1]?.time ?? end
    for (let t = p.time + gap; t < next - .8; t += gap) all.push({ time: t })
  }
  const stills = all.filter((p, i) => !i || p.time - all[i - 1].time > .15 || p.change)

  const across = v.width >= v.height ? 3 : 5, cw = v.width >= v.height ? 640 : 380, ch = Math.round(cw * v.height / v.width / 2) * 2
  const pictures = await each(stills, 6, async p => (await ffmpeg(['-ss', Math.max(0, p.time).toFixed(3), '-i', video, '-map', '0:v:0', '-frames:v', 1, '-vf', `scale=${cw}:${ch}`, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-']))[0])
  const sheets = await drawSheets(pictures, stills.map(p => p.time.toFixed(1)), out, cw, ch, across)
  return {
    video, seconds: r2(v.seconds), size: `${v.width}x${v.height}`, sound: v.sound, folder: dir, sheets,
    changes: ranked.map(c => ({ at: r2(c.at), until: r2(c.until), where: c.share > .35 ? 'whole picture' : c.where, ...(c.cut && { cut: true }), percent: Math.max(1, Math.round(c.share * 100)) })),
    corners: corners(px, w, h),
  }
}
