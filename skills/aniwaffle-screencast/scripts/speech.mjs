// Speaks one line with Aniwaffle: with ANIWAFFLE_API_KEY, or else through the signed-in Aniwaffle CLI.
import { createHash, randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { Stop, ffmpeg, run } from './ffmpeg.mjs'

export const RATE = 24000
const ORIGIN = process.env.ANIWAFFLE_ORIGIN ?? 'https://aniwaffle.com', MODEL = 'waffle:0.1-preview'
const SIGN_IN = 'Sign in first: npm install -g @aniwaffle/cli && aniwaffle login (then aniwaffle organizations use), or set ANIWAFFLE_API_KEY.'

async function overHttp(text, voice, key) {
  let id = randomUUID()
  for (let tries = 1; ; tries++) {
    let r, problem
    try {
      r = await fetch(`${ORIGIN}/v1/tts`, {
        method: 'POST', signal: AbortSignal.timeout(120000), redirect: 'error',
        headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json', 'idempotency-key': id },
        body: JSON.stringify({ text, voice_id: voice, model: MODEL, output_format: `pcm_${RATE}` }),
      })
      if (r.ok) return Buffer.from(await r.arrayBuffer())
      const e = await r.json().catch(() => ({}))
      problem = `${r.status} ${e.code ?? ''} ${e.detail ?? e.message ?? ''}`.trim()
    } catch (e) { problem = e.message }
    // The same id keeps a line from being paid for twice. After a failure Aniwaffle may retire it and ask for a new one.
    if (r?.status === 410) id = randomUUID()
    if (tries >= 4 || (r && ![410, 429].includes(r.status) && r.status < 500)) throw new Stop(`Aniwaffle did not speak "${text}": ${problem}`)
    await sleep(Math.min(8000, 700 * 2 ** tries))
  }
}

async function overCli(text, voice, file) {
  const wav = `${file}.${randomUUID()}.wav`
  try {
    // The text goes in through stdin, so it never shows up in the list of running programs.
    for (let tries = 1; ; tries++) {
      const [out, err, code] = await run('aniwaffle', ['tts', 'generate', '--json', '--output', wav], { ok: true, cwd: homedir(), input: JSON.stringify({ text, voiceId: voice, model: MODEL, outputFormat: `pcm_${RATE}` }) })
      if (!code) break
      let e = {}
      try { e = JSON.parse(out.toString().trim() || err.trim().split('\n').at(-1)).error ?? {} } catch {}
      if (['unauthorized', 'not_logged_in', 'invalid_login'].includes(e.code)) throw new Stop(SIGN_IN)
      // Turned away because too much is spoken at once. The line is still needed, so ask again a little later.
      if (e.code !== 'rate_limited' || tries >= 5) throw new Stop(`Aniwaffle did not speak "${text}": ${e.code ?? ''} ${e.message ?? 'the CLI failed'}`)
      await sleep(Math.min(8000, 1000 * 2 ** tries) + Math.random() * 500)
    }
    return (await ffmpeg(['-i', wav, '-f', 's16le', '-ac', 1, '-ar', RATE, '-']))[0]
  } catch (e) {
    throw e.missing && e.message.startsWith('aniwaffle ') ? new Stop(SIGN_IN) : e
  } finally { await rm(wav, { force: true }) }
}

/** Returns the line as samples from -1 to 1 without the silence around it, and whether it was spoken just now. */
export async function speak(text, voice, cache) {
  const file = join(cache, createHash('sha256').update(JSON.stringify([MODEL, voice, text])).digest('hex').slice(0, 20) + '.pcm'), fresh = !existsSync(file)
  if (fresh) {
    await mkdir(cache, { recursive: true })
    const key = process.env.ANIWAFFLE_API_KEY?.trim(), bytes = key ? await overHttp(text, voice, key) : await overCli(text, voice, file)
    if (bytes.length < RATE / 10) throw new Stop(`Aniwaffle sent no sound for "${text}".`)
    await writeFile(file + '.part', bytes)
    await rename(file + '.part', file)
  }
  const raw = await readFile(file), pcm = new Float32Array(raw.length >> 1)
  for (let i = 0; i < pcm.length; i++) pcm[i] = raw.readInt16LE(i * 2) / 32768
  let a = 0, b = pcm.length - 1
  while (a < b && Math.abs(pcm[a]) < .01) a++
  while (b > a && Math.abs(pcm[b]) < .01) b--
  return { pcm: pcm.slice(Math.max(0, a - RATE / 20), Math.min(pcm.length, b + RATE / 8)), fresh }
}
