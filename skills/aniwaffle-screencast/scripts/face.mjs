// Draws a narrator: one picture plus small face layers that blink, talk, change expression and sway.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { ffmpeg } from './ffmpeg.mjs'

// faces.webp or faces.png holds nine squares, three in a row: the picture, then these layers with transparency.
export const LAYERS = ['blink', 'mouth-half', 'mouth-wide', 'mouth-rest', 'happy', 'shy', 'surprised', 'sad']
export const CELL = 640

const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x))
const smooth = (a, b, x) => { const k = clamp((x - a) / (b - a)); return k * k * (3 - 2 * k) }

/** Decides when to blink, which mouth to show and which expression. Times are in milliseconds. */
export class Actor {
  constructor({ openMouth = false } = {}, seed = 7.3) {
    Object.assign(this, { openMouth, t: 0, seed, mood: 'neutral', old: 'neutral', moodAt: -1e9, mouth: 'rest', mouthOld: 'rest', mouthAt: -1e9 })
    Object.assign(this, { peak: 60, loud: 0, nextBlink: 1500, blinkAt: -1e9, pose: [0, 0, 0, 0] })
  }

  feel(mood) {
    if (mood !== this.mood) Object.assign(this, { old: this.mood, mood, moodAt: this.t })
  }

  /** `level` is the loudness of the voice right now, or null while nobody speaks. Returns [[layer, weight]] from bottom to top. */
  update(t, level) {
    const dt = clamp(t - this.t, 0, 100), ease = (now, goal, ms) => goal + (now - goal) * Math.exp(-dt / ms)
    this.t = t
    let want = 'rest'
    if (level !== null) {
      this.peak = Math.max(level, this.peak * Math.exp(-dt / 4000), 60)
      const k = level / this.peak
      want = k > (this.mouth === 'wide' ? .52 : .62) ? 'wide' : k > (this.mouth === 'rest' ? .2 : .13) ? 'half' : 'rest'
    }
    this.loud = ease(this.loud, level === null ? 0 : level / this.peak, 90)
    if (want !== this.mouth && t - this.mouthAt >= 66) Object.assign(this, { mouthOld: this.mouth, mouth: want, mouthAt: t })
    if (t > this.nextBlink) {
      const n = Math.abs(Math.sin(this.seed + t) * 1e4) % 1
      this.blinkAt = t
      this.nextBlink = t + (n < .2 ? 280 : 2500 + n * 3500)
    }
    const out = [], m = clamp((t - this.moodAt) / 160)
    if (m < 1 && this.old !== 'neutral') out.push([this.old, this.mood === 'neutral' ? 1 - m : 1])
    if (this.mood !== 'neutral') out.push([this.mood, m])
    // A face whose own mouth is open needs a closed one drawn over it between two syllables.
    const gaping = level !== null && (this.mood === 'surprised' || (this.openMouth && this.mood === 'neutral'))
    const shape = s => s !== 'rest' ? 'mouth-' + s : gaping ? 'mouth-rest' : null
    const from = shape(this.mouthOld), to = shape(this.mouth), k = clamp((t - this.mouthAt) / 55)
    if (k < 1 && from) out.push([from, to ? 1 : 1 - k])
    if (to) out.push([to, k])
    if (t - this.blinkAt < 150) out.push(['blink', 1])
    const s = t / 1000, o = this.seed, p = this.pose
    const yaw = Math.sin(s * .61 + o) * .035 + Math.sin(s * .23 + o * 2) * .03
    const pitch = Math.sin(s * .47 + o * 3) * .018 - this.loud * .028
    const roll = Math.sin(s * .37 + o * 1.7) * .016 + Math.sin(s * .9 + o) * .004
    this.pose = [ease(p[0], yaw, 140), ease(p[1], pitch, 90), ease(p[2], roll, 160), (Math.sin(s * 1.55 + o) + 1) * .0035]
    return out.filter(([, w]) => w > 0).map(([l, w]) => [l, Math.round(w * 1000) / 1000])
  }
}

/** Averages a square out of an RGBA image down (or up) to `size`, with color multiplied by alpha. */
function square(px, width, x0, y0, side, size) {
  const out = new Float32Array(size * size * 4), k = side / size
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const ax = x * k, bx = ax + Math.max(k, 1), ay = y * k, by = ay + Math.max(k, 1)
    let r = 0, g = 0, b = 0, a = 0, n = 0
    for (let j = Math.floor(ay); j < by && j < side; j++) for (let i = Math.floor(ax); i < bx && i < side; i++) {
      const w = (Math.min(i + 1, bx) - Math.max(i, ax)) * (Math.min(j + 1, by) - Math.max(j, ay)), q = ((y0 + j) * width + x0 + i) * 4, al = px[q + 3] / 255
      r += px[q] * al * w; g += px[q + 1] * al * w; b += px[q + 2] * al * w; a += al * w; n += w
    }
    out.set([r / n, g / n, b / n, a / n], (y * size + x) * 4)
  }
  return out
}

/** The narrator as a round picture, `size` pixels wide with its white ring. */
export async function loadFace(dir, size) {
  const about = JSON.parse(readFileSync(join(dir, 'narrator.json'), 'utf8'))
  const [px] = await ffmpeg(['-i', join(dir, about.faces), '-f', 'rawvideo', '-pix_fmt', 'rgba', '-'])
  const pad = Math.max(3, Math.round(size * .028)), D = size - 2 * pad, cell = i => square(px, CELL * 3, i % 3 * CELL, Math.floor(i / 3) * CELL, CELL, D)
  const base = cell(0), layers = new Map(LAYERS.flatMap((name, i) => about.layers.includes(name) ? [[name, cell(i + 1)]] : []))

  // Swaying and nodding bend the picture a little. The shift is linear in the pose, so one map per pose number is enough.
  const [left, top, side] = about.square, [w, h] = about.size, [x0, y0, x1, y1] = about.face, s = D / side
  const hx = (x0 + x1) / 2 / w, hy = (y0 + y1) / 2 / h, hw = (x1 - x0) / 2 / w, hh = (y1 - y0) / 2 / h, tall = h / w, N = D * D
  const bend = Array.from({ length: 6 }, () => new Float32Array(N))       // yaw x, pitch y, roll x, roll y, breath y, inside the circle
  for (let y = 0; y < D; y++) for (let x = 0; x < D; x++) {
    const i = y * D + x, u = (left + (x + .5) / s) / w, v = (top + (y + .5) / s) / h
    const r = Math.hypot((u - hx) / hw * .8, (v - hy) / hh * .72), near = 1 - smooth(.55, 2.3, r), dome = Math.sqrt(Math.max(0, 1 - Math.min(r * r, 1)))
    const lift = near * .55 + dome * .45
    bend[0][i] = hw * lift * w * s
    bend[1][i] = hh * lift * h * s
    bend[2][i] = -(v - (hy + hh * 1.5)) * tall * near * w * s
    bend[3][i] = (u - hx) * near / tall * h * s
    bend[4][i] = -(1 - smooth(.25, 1, v)) * .5 * (1 - .4 * near) * h * s
    bend[5][i] = clamp(D / 2 - Math.hypot(x + .5 - D / 2, y + .5 - D / 2) + .5)
  }
  const ring = new Uint8Array(size * size)
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) ring[y * size + x] = 255 * clamp(D / 2 + pad * .8 - Math.hypot(x + .5 - size / 2, y + .5 - size / 2) + .5)

  let lastKey = null, face = base
  function mix(list) {
    const key = JSON.stringify(list)
    if (key === lastKey) return
    lastKey = key
    face = Float32Array.from(base)
    for (const [name, weight] of list) {
      const l = layers.get(name)
      if (!l) continue
      for (let i = 0; i < face.length; i += 4) {
        const a = l[i + 3] * weight
        if (a > 0) for (let c = 0; c < 3; c++) face[i + c] = face[i + c] * (1 - a) + l[i + c] * weight
      }
    }
  }

  const out = Buffer.alloc(size * size * 4)
  return {
    about, size,
    /** Returns the same RGBA buffer every time; copy it if you keep it. */
    draw(list, [yaw, pitch, roll, breath]) {
      mix(list)
      for (let i = 0; i < size * size; i++) out.fill(255, i * 4, i * 4 + 3), out[i * 4 + 3] = ring[i]
      for (let y = 0; y < D; y++) for (let x = 0; x < D; x++) {
        const i = y * D + x, inside = bend[5][i]
        if (!inside) continue
        const sx = clamp(x - yaw * bend[0][i] - roll * bend[2][i], 0, D - 1.001), sy = clamp(y - pitch * bend[1][i] - roll * bend[3][i] - breath * bend[4][i], 0, D - 1.001)
        const ix = sx | 0, iy = sy | 0, fx = sx - ix, fy = sy - iy, q = (iy * D + ix) * 4, z = q + D * 4, o = ((y + pad) * size + x + pad) * 4
        for (let c = 0; c < 3; c++) {
          const v = (face[q + c] * (1 - fx) + face[q + 4 + c] * fx) * (1 - fy) + (face[z + c] * (1 - fx) + face[z + 4 + c] * fx) * fy
          out[o + c] = v * inside + 255 * (1 - inside) + .5
        }
      }
      return out
    },
  }
}
