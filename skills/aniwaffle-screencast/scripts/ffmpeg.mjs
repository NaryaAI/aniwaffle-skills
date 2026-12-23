import { spawn } from 'node:child_process'

export class Stop extends Error {}      // a problem the user can fix; printed without a stack

/** Runs a program without a shell. Returns its output and its messages. */
export function run(program, args, { input, ok = false, ...more } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(program, args, { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, ...more }), out = [], err = []
    child.stdout.on('data', d => out.push(d))
    child.stderr.on('data', d => err.push(d))
    child.stdin.on('error', () => {})
    child.on('error', e => reject(e.code === 'ENOENT' ? Object.assign(new Stop(`${program} is not installed or not on the PATH.`), { missing: true }) : e))
    child.on('close', code => {
      const text = Buffer.concat(err).toString()
      if (code && !ok) reject(new Stop(`${program} failed: ${text.trim().split('\n').slice(-4).join('\n')}`))
      else resolve([Buffer.concat(out), text, code])
    })
    child.stdin.end(input)
  })
}

export const ffmpeg = (args, input) => run('ffmpeg', ['-y', '-v', 'error', ...args.map(String)], { input })

/** The change in dB that brings a sound to the usual loudness of -16 LUFS. */
export async function leveling(file, format = []) {
  const [, text] = await run('ffmpeg', ['-hide_banner', '-nostats', ...format.map(String), '-i', file, '-af', 'ebur128', '-f', 'null', '-']), found = Number([...text.matchAll(/I:\s+(-?[\d.]+) LUFS/g)].at(-1)?.[1] ?? -16)
  return found < -60 ? 0 : -16 - found
}

export async function probe(file) {
  const [out] = await run('ffprobe', ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', file])
  const { streams, format } = JSON.parse(out), video = streams.find(s => s.codec_type === 'video' && !s.disposition?.attached_pic)
  if (!video) throw new Stop(`${file} has no picture.`)
  const turned = Math.abs(video.side_data_list?.find(d => d.rotation)?.rotation ?? 0) % 180 === 90
  const [a, b] = (video.avg_frame_rate || '30/1').split('/').map(Number), seconds = Number(format.duration ?? video.duration)
  let secs = seconds
  if (!(secs > 0)) {       // recordings written straight from a browser carry no length
    const [, text] = await run('ffmpeg', ['-hide_banner', '-nostats', '-progress', 'pipe:2', '-i', file, '-map', '0:v:0', '-c', 'copy', '-f', 'null', '-'])
    secs = Number(text.match(/out_time_us=(\d+)/g)?.at(-1).split('=')[1]) / 1e6
  }
  if (!(secs > 0)) throw new Stop(`Cannot tell how long ${file} is.`)
  return { width: turned ? video.height : video.width, height: turned ? video.width : video.height, seconds: secs, fps: a / b || 30, matrix: video.color_space, primaries: video.color_primaries, transfer: video.color_transfer, sound: streams.some(s => s.codec_type === 'audio') }
}

/** Runs `work` on every item, a few at a time, and keeps the order. */
export async function each(items, atOnce, work) {
  const out = [], queue = items.map((x, i) => [x, i])
  await Promise.all(Array.from({ length: atOnce }, async () => { for (let q; (q = queue.shift());) out[q[1]] = await work(...q) }))
  return out
}
