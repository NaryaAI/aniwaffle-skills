// node --test tests/*.test.mjs    Needs FFmpeg. Speaks to a stand-in, so it costs nothing.
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { after, before, describe, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { ffmpeg, probe } from '../skills/aniwaffle-screencast/scripts/ffmpeg.mjs'
import { findChanges } from '../skills/aniwaffle-screencast/scripts/look.mjs'
import { estimate, fit, moods, plain } from '../skills/aniwaffle-screencast/scripts/make.mjs'

const TELL = fileURLToPath(new URL('../skills/aniwaffle-screencast/scripts/tell.mjs', import.meta.url)), run = promisify(execFile)
const dir = mkdtempSync(join(tmpdir(), 'tell-test-')), at = name => join(dir, name), asked = []
let server, env, retired, busy = 'Hello there'      // the first request for this line is turned away

/** Half a second of tone for every ten characters. */
function tone(text) {
  const b = Buffer.alloc(Math.round(24000 * Math.max(.6, text.length / 20)) * 2)
  for (let i = 0; i < b.length / 2; i++) b.writeInt16LE(Math.round(9000 * Math.sin(i / 12) * (.6 + .4 * Math.sin(i / 1500))), i * 2)
  return b
}
const tell = async (command, file, more) => JSON.parse((await run('node', [TELL, command, file], { env: { ...env, ...more }, cwd: dir })).stdout)
const refuses = async (args, why, more) => assert.rejects(run('node', [TELL, ...args], { env: { ...env, ...more }, cwd: dir }), e => { assert.match(e.stderr, why); assert.doesNotMatch(e.stderr, /\n\s+at /); return true })
const script = (name, s) => { writeFileSync(at(name), JSON.stringify(s)); return at(name) }

before(async () => {
  server = createServer((q, r) => {
    let body = ''
    q.on('data', d => { body += d }).on('end', () => {
      const id = q.headers['idempotency-key'], no = (status, code) => r.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify({ code }))
      if (busy && body.includes(busy)) { busy = null; retired = id; return no(503, 'busy') }
      if (id === retired) return no(410, 'idempotency_result_unavailable')
      asked.push({ ...JSON.parse(body), auth: q.headers.authorization, id })
      r.end(tone(JSON.parse(body).text))
    })
  })
  await new Promise(ok => server.listen(0, '127.0.0.1', ok))
  env = { ...process.env, ANIWAFFLE_API_KEY: 'test-key', ANIWAFFLE_ORIGIN: `http://127.0.0.1:${server.address().port}` }
  // Six seconds: a red square shows up in the lower right at 2 s, and everything turns blue at 4 s.
  await ffmpeg(['-f', 'lavfi', '-i', 'color=white:s=640x360:r=30:d=6', '-f', 'lavfi', '-i', 'sine=300:d=6', '-vf', "drawbox=x=480:y=250:w=100:h=60:color=red:t=fill:enable='between(t,2,4)',drawbox=color=blue:t=fill:enable='gte(t,4)'", '-pix_fmt', 'yuv420p', at('clip.mp4')])
})
after(() => { server.close(); rmSync(dir, { recursive: true, force: true }) })

describe('screencast', { concurrency: 4 }, () => {
test('tags are not spoken text, and they set the face', () => {
  assert.equal(plain('<happy>Hi!</happy> [laughing] There.'), 'Hi! There.')
  assert.deepEqual(moods('<happy>Hi there!</happy> And this one is plain.').map(m => m.mood), ['happy', 'neutral'])
  assert.deepEqual(moods('<whispering>Quiet.</whispering>').map(m => m.mood), ['neutral'])
  assert.ok(Math.abs(moods('<sad>a b</sad> c <surprised>d!</surprised>').reduce((n, m) => n + m.share, 0) - 1) < 1e-9)
  assert.ok(estimate('これはテストです。') > 1 && estimate('これはテストです。') < 3)
})

test('look finds both changes, where they are and draws sheets', async () => {
  const r = await tell('look', at('clip.mp4'))
  assert.deepEqual(r.changes.map(c => [c.at, c.where]), [[2, 'bottom right'], [4, 'whole picture']])
  assert.ok(r.sheets.every(s => existsSync(s.file)))
  assert.ok(r.sheets[0].shows.some(t => t > 2 && t < 2.5))
  assert.equal(findChanges(Buffer.alloc(64 * 36 * 10, 90), 64, 36).length, 0)
})

test('a long line first gets faster, then late, then the picture waits', async () => {
  const line = (at, seconds) => ({ at, pcm: new Float32Array(24000 * seconds).fill(.1) })
  const easy = [line(0, 1), line(3, 1)]
  assert.deepEqual((await fit(easy, 6)).waits, [])
  assert.equal(easy[1].from, 3.15)
  const tight = [line(0, 3.2), line(3, 1)]
  assert.deepEqual((await fit(tight, 6)).waits, [])
  assert.ok(tight[0].speed > 1 && tight[0].speed <= 1.12)
  const much = [line(0, 8), line(3, 1)], { waits, total } = await fit(much, 6)
  assert.equal(waits.length, 1)
  assert.ok(total > 6 + 3 && much[1].from >= much[0].to)
})

test('make speaks, renders, keeps recordings and writes subtitles', async () => {
  const file = script('a.json', { video: 'clip.mp4', lines: [{ at: 0, say: '<happy>Hello there!</happy>', sub: 'やあ！' }, { at: 2, say: 'A red box.', sub: '赤い箱。', voice: 'builtin_voice_062' }] })
  assert.equal((await tell('check', file)).characters, 37)
  const r = await tell('make', file), v = await probe(at('clip-told.mp4'))
  assert.equal(r.characters_spoken_now, 37)
  assert.ok(Math.abs(v.seconds - 6) < .1 && v.width === 640 && v.sound)
  const hello = asked.find(a => a.text.includes('Hello there'))
  assert.deepEqual([hello.auth, hello.model, hello.voice_id], ['Bearer test-key', 'waffle:0.1-preview', 'builtin_voice_063'])
  assert.equal(asked.find(a => a.text === 'A red box.').voice_id, 'builtin_voice_062')
  assert.match(readFileSync(at('clip-told.srt'), 'utf8'), /1\n00:00:00,150 --> .*\nHello there!\n/)
  assert.match(readFileSync(at('clip-told.sub.srt'), 'utf8'), /赤い箱。/)
  // The narrator stays in the lower left.
  const pixel = async (t, x, y) => [...(await ffmpeg(['-ss', t, '-i', at('clip-told.mp4'), '-frames:v', 1, '-vf', `crop=2:2:${x}:${y}`, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-']))[0].subarray(0, 3)]
  const white = p => p.every(c => c > 245)
  for (const t of [1, 3.5]) assert.ok(!white(await pixel(t, 64, 300)) && white(await pixel(t, 64, 60)))
  assert.equal((await tell('make', file)).characters_spoken_now, 0)
})

test('without a key it speaks through the signed-in CLI', { skip: process.platform === 'win32' }, async () => {
  const cli = at('aniwaffle')
  writeFileSync(cli, `#!/usr/bin/env node
const fs = require('fs'), a = process.argv.slice(2)
const no = code => { console.log(JSON.stringify({ error: { code, message: 'no' } })); process.exit(1) }
if (process.env.SIGNED_OUT) no('unauthorized')
const { text, voiceId } = JSON.parse(fs.readFileSync(0, 'utf8')), pcm = Buffer.alloc(48000, Buffer.from([0, 20, 0, 236])), h = Buffer.alloc(44)
if (!voiceId || a.join(' ').includes(text)) process.exit(2)
// A free account turns a fourth line away while three are spoken. The last line is also turned away the first time it asks.
const slots = __dirname + '/slots', slot = slots + '/' + process.pid
fs.mkdirSync(slots, { recursive: true })
if (text === 'Five.' && !fs.existsSync(__dirname + '/asked')) { fs.writeFileSync(__dirname + '/asked', ''); no('rate_limited') }
fs.writeFileSync(slot, '')
if (fs.readdirSync(slots).length > 3) { fs.writeFileSync(__dirname + '/too-many', ''); fs.rmSync(slot); no('rate_limited') }
h.write('RIFF'); h.writeUInt32LE(36 + pcm.length, 4); h.write('WAVEfmt ', 8); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22); h.writeUInt32LE(24000, 24); h.writeUInt32LE(48000, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34); h.write('data', 36); h.writeUInt32LE(pcm.length, 40)
setTimeout(() => { fs.writeFileSync(a[a.indexOf('--output') + 1], Buffer.concat([h, pcm])); fs.rmSync(slot) }, 1000)`)
  chmodSync(cli, 0o755)
  const file = script('cli.json', { video: 'clip.mp4', out: 'cli.mp4', lines: ['One.', 'Two.', 'Three.', 'Four.', 'Five.'].map((say, at) => ({ at, say })) }), only = { ANIWAFFLE_API_KEY: '', PATH: dir + delimiter + process.env.PATH }
  await refuses(['make', file], /aniwaffle login/, { ...only, SIGNED_OUT: '1' })
  assert.equal((await tell('make', file, only)).characters_spoken_now, 24)
  assert.ok(!existsSync(at('too-many')), 'more than three lines at once')
  assert.ok((await probe(at('cli.mp4'))).sound)
})

test('mistakes in a script are explained', async () => {
  const bad = (name, s, why) => refuses(['check', script(name, s)], why)
  await Promise.all([
    bad('b1.json', { video: 'none.mp4', lines: [{ at: 0, say: 'x' }] }, /"video" must name/),
    bad('b2.json', { video: 'clip.mp4', lines: [{ at: 3, say: 'x' }, { at: 2, say: 'y' }] }, /line 2: "at"/),
    bad('b3.json', { video: 'clip.mp4', lines: [{ at: 9, say: 'x' }] }, /after the end/),
    bad('b4.json', { video: 'clip.mp4', narrator: 'nobody', lines: [{ at: 0, say: 'x' }] }, /Choose from .*catalina/),
    bad('b5.json', { url: 'http://localhost', steps: [{ do: 'click', say: 'x' }] }, /step 1: needs "on"/),
    bad('b6.json', { url: 'http://localhost', steps: [{ do: 'jump', say: 'x' }] }, /"do" must be one of/),
    bad('b7.json', { video: 'clip.mp4', lines: [{ at: 0, say: 'x', corner: 'top-left' }] }, /stays in one corner/),
    bad('b8.json', { url: 'http://localhost', steps: [{ do: 'click', on: 'a', say: 'x', listen: true }] }, /step 1: "listen"/),
    refuses(['dance', 'x'], /no command "dance"/),
    refuses(['look', at('none.mp4')], /No such file/),
  ])
})

test('records what the page plays, on time', async t => {
  await ffmpeg(['-f', 'lavfi', '-i', 'sine=880:d=1.2', '-af', 'volume=-6dB', at('beep.wav')])
  writeFileSync(at('sound.html'), `<!doctype html><button onclick="new Audio(url).play()">Play</button><script>const url = URL.createObjectURL(new Blob([Uint8Array.from(atob('${readFileSync(at('beep.wav')).toString('base64')}'), c => c.charCodeAt(0))]))</script>`)
  let r
  try { r = await tell('make', script('sound.json', { url: 'file://' + at('sound.html'), window: [640, 360], steps: [{ say: 'Listen.' }, { do: 'click', on: 'text=Play', listen: true }, { say: 'Nice.' }] })) } catch (e) {
    if (/needs Google Chrome|sandbox/.test(e.stderr)) return t.skip(e.stderr.trim())
    throw e
  }
  assert.equal(r.page_sounds.length, 1)
  const { from, to } = r.page_sounds[0], loud = async (t, d) => { const [b] = await ffmpeg(['-ss', t, '-t', d, '-i', at('sound-told.mp4'), '-f', 'f32le', '-ac', 1, '-']); let n = 0; for (let i = 0; i + 4 <= b.length; i += 4) n += b.readFloatLE(i) ** 2; return Math.sqrt(n / (b.length / 4)) }
  assert.ok(to - from > 1 && to - from < 1.5, `${to - from} s`)
  assert.ok(r.lines[0].to < from && to < r.lines[1].from)
  // The quiet beep is brought up to the loudness of the narrator, and nothing sounds just before it.
  const [on, off] = [await loud(from + .3, .6), await loud(from - .25, .15)]
  assert.ok(on > .08 && off < .01, `${on} while it plays, ${off} before`)
})

test('records a page while it is used', async t => {
  writeFileSync(at('page.html'), `<!doctype html><meta charset="utf-8"><style>svg{max-width:100%}body{margin:0;font:24px sans-serif;height:3000px}nav{position:fixed;top:0;height:40px;background:#fff}button{margin:90px 300px;width:200px;height:60px}i{position:fixed;right:9px;top:9px;width:9px;height:9px;background:red;animation:s 1s infinite}@keyframes s{to{opacity:0}}</style><i></i>
<nav><a href="#">Menu</a></nav><button onclick="setTimeout(()=>{document.body.style.background='#0a0';document.title='pressed';late.hidden=false},2500)">Press me</button><p id="late" hidden>It is green</p><input placeholder="Name" value="Old name" oninput="document.title=value"><div style="height:30px;overflow:auto"><p style="margin:0 0 20px">A list</p><button style="margin:0;height:24px" onclick="textContent='Chosen'">Last one</button></div><p id="far" style="margin-top:1500px">Far down</p>`)
  const file = script('tour.json', { url: 'file://' + at('page.html'), window: [800, 450], narrator: 'dot', steps: [
    { say: 'Hello.' }, { do: 'click', on: 'text=press me', say: 'I press.' }, { until: 'text=It is green', say: 'Green!' },
    { do: 'type', on: 'input', text: 'Bo' }, { do: 'click', on: 'text=Last one', until: 'text=Chosen' }, { do: 'scroll', on: '#far', say: 'Down.' }, { do: 'click', on: 'text=Menu', say: 'Back.' }] })
  let r
  try { r = await tell('check', file) } catch (e) {
    if (/needs Google Chrome|sandbox/.test(e.stderr)) return t.skip(e.stderr.trim())
    throw e
  }
  assert.equal(r.steps.length, 7)
  assert.ok(existsSync(r.sheets[0].file))
  assert.ok(r.steps.every(s => !s.covered_by))
  const [m] = await Promise.all([
    tell('make', file),
    refuses(['check', script('miss.json', { url: 'file://' + at('page.html'), steps: [{ do: 'click', on: '#nope', say: 'x' }] })], /no visible "#nope".*Press me/s),
  ])
  const v = await probe(at('tour-told.mp4')), again = JSON.parse(readFileSync(at('tour.recorded.json'), 'utf8'))
  assert.equal(v.width, 1600)
  assert.deepEqual(m.picture_waits, [])
  assert.equal(again.lines.length, 5)
  // The page needs 2.5 s to turn green. Most of that wait is cut, and the line starts at the step that waits.
  assert.ok(m.seconds < 12, `${m.seconds} s`)
  assert.equal((await tell('make', at('tour.recorded.json'))).characters_spoken_now, 0)
})
})
