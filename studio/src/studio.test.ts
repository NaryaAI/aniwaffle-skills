import { execFile } from 'node:child_process'
import { cp, mkdir, mkdtemp, readFile, rename, rm, stat, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest'
import { runCli } from './cli'
import { runRound } from './rounds'
import { generate } from './speech'
import { serveStudio } from './server'
import { StudioError } from './error'
import { manifest, sha, StudioProject } from './project'
import { changeFiles } from './changes'
import { groupCues, soundStatus } from './ui/library'
import { requestAgent, loadGame } from './handoff'
import { languages, translate } from './ui/language'

let dir: string
let store: StudioProject
let env: NodeJS.ProcessEnv
const fixture = {
  version: 1,
  project: 'Station',
  lines: [
    { id: 'hi', role: 'Mio', text: 'Hello!', path: 'hi.wav', takes: [{ label: 'Warm', path: 'take.wav' }] },
    { id: 'bye', role: 'Nana', scene: 'Ending', path: 'bye.wav' },
  ],
}
const entry = fileURLToPath(new URL('../../skills/aniwaffle-dubbing-studio/scripts/studio.mjs', import.meta.url))
const cli = async (...argv: string[]) =>
  JSON.parse(
    (await promisify(execFile)(process.execPath, [entry, ...argv, '--json'], { env, cwd: dir, timeout: 12000 })).stdout,
  ).data
async function call(argv: string[]) {
  const stdout = vi.fn(),
    stderr = vi.fn()
  const code = await runCli({
    argv: [...argv, '--dir', dir, '--json'],
    env,
    writeOut: stdout,
    writeErr: stderr,
  })
  return { code, ...JSON.parse((stdout.mock.calls[0] ?? stderr.mock.calls[0])![0]) }
}
async function mockAccount() {
  env.PATH = dir
  await writeFile(
    join(dir, 'aniwaffle'),
    '#!' +
      process.execPath +
      '\n' +
      `
const fs=require('node:fs'),args=process.argv.slice(2),file=process.env.HOME+'/signed-in'
function done(data){console.log(JSON.stringify({ok:true,data:{...data,token:'hidden-test-token'}}));process.exit(0)}
function fail(code){console.error(JSON.stringify({ok:false,error:{code,message:'hidden-test-token'}}));process.exit(1)}
fs.appendFileSync(process.env.HOME+'/calls',args[0]+'\\n')
if(args.includes('--help'))done({usage:'OK'})
if(args[0]==='status'){
 if(!fs.existsSync(file))fail('unauthorized')
 done({apiOrigin:'https://speech.example'})
}
if(args[0]==='login'){
 if(process.env.MOCK_FAILURE)fail('unauthorized')
 fs.writeFileSync(file,'ok')
 done({})
}
if(args[0]==='organizations')done({organizations:[{id:'a',name:'A',details:'hidden-test-token'},{id:'b',name:'B'}]})
if(args[0]==='voices'){
 if(process.env.MOCK_REJECT_VOICES)fail(process.env.MOCK_REJECT_VOICES)
 done({voices:[]})
}
fail('unsupported')
`,
    { mode: 0o700 },
  )
}
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'voice studio '))
  env = { HOME: dir, PATH: '' }
  store = await StudioProject.open(dir)
  for (const file of ['hi.wav', 'bye.wav', 'take.wav']) await writeFile(join(dir, file), 'sound of ' + file)
})
afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

describe('agent commands', () => {
  it('scans without changing the game, validates manifests and paginates by stable id', async () => {
    await mkdir(join(dir, 'node_modules'))
    await writeFile(join(dir, 'node_modules', 'ignore.wav'), 'no')
    await symlink(join(dir, 'take.wav'), join(dir, 'link.wav'))
    await mkdir(join(dir, 'voices'))
    for (const f of [
      'voices/greeting.wav',
      'voices/sfx_step.wav',
      'voices/sfxExplosion.wav',
      'voices/themeMusic.ogg',
      'voices/UI_Click.wav',
      'dialogue-42.ogg',
      'bgm_title.wav',
      'music.mp3',
      'click.wav',
    ])
      await writeFile(join(dir, f), 'a')
    const scan = await call(['scan'])
    expect(scan.data.lines.map((l: { id: string }) => l.id)).toEqual(['dialogue-42.ogg', 'voices/greeting.wav'])
    expect(await store.read(manifest)).toBeNull()
    expect(await call(['init', '--input', JSON.stringify(fixture)])).toMatchObject({
      code: 0,
      data: { lines: 2, files: 3 },
    })
    expect(await call(['init'])).toMatchObject({ code: 2 })
    expect(await call(['list', '-f', 'limit=1'])).toMatchObject({
      data: { nextOffset: 1, total: 2, lines: [{ id: 'hi' }] },
    })
    expect(await call(['list', '-f', 'query=ending'])).toMatchObject({ data: { total: 1, lines: [{ id: 'bye' }] } })
    expect(await call(['check'])).toMatchObject({ data: { source: 'manifest', files: 3 } })
    expect(await call(['list', '-f', 'limit=-3'])).toMatchObject({ code: 2 })
  })
  it('edits a batch atomically, freezes take text and rejects stale or partial updates', async () => {
    const { revision } = await store.init(fixture)
    const change = (changes: unknown[]) => call(['edit', '--input', JSON.stringify({ revision, changes })])
    expect(
      await change([
        { id: 'hi', text: 'Oops' },
        { id: 'wrong', text: 'Oops' },
      ]),
    ).toMatchObject({ code: 2 })
    expect(await change([{ id: 'hi', take: { path: 'missing.wav' } }])).toMatchObject({ code: 2 })
    expect((await store.load()).revision).toBe(revision)
    const edited = await change([
      { id: 'hi', text: 'New' },
      { id: 'bye', voiceId: 'voice2', take: { path: 'take.wav' } },
    ])
    expect(edited).toMatchObject({ code: 0, data: { edited: ['hi', 'bye'] } })
    const state = await store.load()
    expect(state.lines[0]).toMatchObject({ text: 'New', takes: [{ text: 'Hello!' }] })
    expect(await change([{ id: 'hi', text: 'Late' }])).toMatchObject({
      code: 5,
      error: { code: 'studio_revision_conflict' },
    })
    const choose = (revision: string, take: string | null) =>
      call(['choose', '--input', JSON.stringify({ revision, id: 'hi', take })])
    const saved = await choose(state.revision, 'take.wav')
    expect(saved.data.choices[0]).toMatchObject({ id: 'hi', text: 'Hello!', take: 'take.wav' })
    expect(await choose(state.revision, null)).toMatchObject({ code: 5 })
    expect(await choose(saved.data.revision, null)).toMatchObject({ data: { choices: [] } })
    expect(await readFile(join(dir, 'hi.wav'), 'utf8')).toBe('sound of hi.wav')
  })
  it('starts detached, serves only local session assets, follows atomic edits, and releases the listener', async () => {
    await store.init(fixture)
    await mockAccount()
    await writeFile(join(dir, 'signed-in'), 'ok')
    const open = () => cli('start', '--online', '--org', 'a', '--no-open')
    const { url, sceneReview } = await open()
    try {
      expect(sceneReview).toMatchObject({ status: 'incomplete', missingIds: ['hi', 'bye'] })
      const { origin, hash } = new URL(url)
      expect(origin).toMatch(/^http:\/\/127\.0\.0\.1:/)
      const headers = { authorization: 'Bearer ' + hash.slice(1) }
      await writeFile(join(dir, 'train.webm'), 'movie')
      await store.edit((await store.load()).revision, [{ id: 'hi', visual: { kind: 'animation', path: 'train.webm' } }])
      expect(await open()).toMatchObject({
        url,
        reused: true,
        sceneReview: { linked: 1, moving: 1, missingIds: ['bye'] },
      })
      expect(await cli('status')).toMatchObject({
        running: true,
        requiresLogin: true,
        origin: 'https://speech.example',
        workspace: 'a',
      })
      expect((await fetch(origin + '/api/state')).status).toBe(401)
      expect(
        (await fetch(origin + '/api/state', { headers: { ...headers, origin: 'https://other.example' } })).status,
      ).toBe(403)
      expect((await fetch(origin + '/api/select', { method: 'POST', headers })).status).toBe(403)
      expect((await fetch(origin + '/studio.js')).status).toBe(200)
      expect((await fetch(origin + '/studio.css')).status).toBe(200)
      const read = () => fetch(origin + '/api/state', { headers }).then((r) => r.json())
      const state = await read()
      expect(state.lines).toHaveLength(2)
      expect((await fetch(origin + '/api/state?revision=' + state.revision, { headers })).status).toBe(204)
      await writeFile(join(dir, 'replace'), JSON.stringify({ ...fixture, project: 'Edited' }))
      await rename(join(dir, 'replace'), join(dir, manifest))
      expect((await read()).project).toBe('Edited')
      expect((await fetch(origin + '/api/audio?id=hi&take=bye.wav', { headers })).status).toBe(404)
      expect(await (await fetch(origin + '/api/audio?id=hi', { headers })).text()).toBe('sound of hi.wav')
      const audioHash = async (query: string) =>
        (await fetch(origin + '/api/audio?id=hi' + query, { headers })).headers.get('x-audio-sha256')
      const reviewed = { originalSha256: await audioHash(''), takeSha256: await audioHash('&take=take.wav') }
      const post = (revision: string) =>
        fetch(origin + '/api/select', {
          headers: { ...headers, origin, 'Content-Type': 'application/json' },
          method: 'POST',
          body: JSON.stringify({ revision, id: 'hi', take: 'take.wav', ...reviewed }),
        })
      expect((await post(state.revision)).status).toBe(409)
      await writeFile(join(dir, 'take.wav'), 'unheard new take')
      expect((await post((await read()).revision)).status).toBe(409)
      expect((await read()).choices).toEqual([])
      reviewed.takeSha256 = await audioHash('&take=take.wav')
      expect((await post((await read()).revision)).status).toBe(200)
      expect((await read()).choices[0].id).toBe('hi')
      const voices = await fetch(origin + '/api/voices', {
        headers: { ...headers, origin, 'Content-Type': 'application/json' },
        method: 'POST',
        body: JSON.stringify({ revision: (await read()).revision }),
      })
      expect(await voices.json()).toEqual([])
    } finally {
      expect(await cli('stop')).toEqual({ stopped: true })
    }
    expect(await cli('status')).toEqual({ running: false })
  }, 25000)
  it('imports external audio offline through the CLI or multipart upload, never overwriting or selecting it', async () => {
    const { revision } = await store.init(fixture)
    const file = join(dir, '外部.wav')
    const args = ['import', '--input', JSON.stringify({ id: 'hi', file, revision })]
    await writeFile(file, 'plain text masquerading as audio')
    expect(await call(args)).toMatchObject({ code: 2 })
    expect((await store.load()).revision).toBe(revision)
    const clip = Buffer.alloc(60)
    clip.write('RIFF')
    clip.writeUInt32LE(52, 4)
    clip.write('WAVE', 8)
    await writeFile(file, clip)
    const imported = await call(args)
    expect(imported.data.take).toMatchObject({ label: '外部.wav', text: 'Hello!' })
    await rm(file)
    expect(await readFile(join(dir, imported.data.take.path))).toEqual(clip)
    expect(await call(args)).toMatchObject({ code: 5 })
    const server = await serveStudio(store)
    try {
      const { origin, hash } = new URL(server.url)
      const body = new FormData()
      body.set('id', 'hi')
      body.set('revision', imported.data.revision)
      body.set('file', new Blob([clip]), 'session.wav')
      const response = await fetch(origin + '/api/import', {
        method: 'POST',
        headers: { origin, authorization: 'Bearer ' + hash.slice(1) },
        body,
      })
      expect(response.status).toBe(200)
      const uploaded = await response.json()
      expect(uploaded.take.path).not.toBe(imported.data.take.path)
      expect(await readFile(join(dir, uploaded.take.path))).toEqual(clip)
      expect((await store.load()).choices).toEqual([])
      expect(await readFile(join(dir, 'hi.wav'), 'utf8')).toBe('sound of hi.wav')
    } finally {
      await server.close()
    }
  })
  it('uses the published skill name in the marketplace and localized agent prompts', async () => {
    const name = 'aniwaffle-dubbing-studio'
    const manifest = await readFile(join(entry, '../../SKILL.md'), 'utf8')
    expect(manifest.split(/\r?\n/)).toContain('name: ' + name)
    const marketplace = JSON.parse(await readFile(join(entry, '../../../../.claude-plugin/marketplace.json'), 'utf8'))
    expect(marketplace.plugins.flatMap((plugin: { skills: string[] }) => plugin.skills)).toContain('./skills/' + name)
    for (const lang of languages) {
      const t = translate(lang)
      for (const key of ['scenePrompt', 'readRequest', 'apply'] as const) expect(t(key)).toContain(name)
    }
  })
  it('runs from the single installed skill with no dependency or platform CLI', async () => {
    const installed = join(dir, '.agents/skills/aniwaffle-dubbing-studio')
    await cp(join(entry, '../..'), installed, { recursive: true })
    const local = join(installed, 'scripts/studio.mjs')
    const read = async (cmd: string) =>
      JSON.parse((await promisify(execFile)(process.execPath, [local, cmd, '--json'], { env, cwd: dir })).stdout).data
    expect(await read('doctor')).toEqual({ offline: true, tts: false, voices: false, design: false })
    await writeFile(join(dir, 'dialogue-1.wav'), 'test')
    expect((await read('list')).total).toBe(1)
    expect(await call(['generate'])).toMatchObject({ code: 2 })
    expect(await call(['start', '--online', '--no-open'])).toMatchObject({ error: { code: 'cli_missing' } })
  })
})

describe('project boundaries and replacement', () => {
  it('rejects duplicate ids, path escapes, symlinks and missing assets without writing a manifest', async () => {
    await symlink(tmpdir(), join(dir, 'outside'))
    for (const path of [
      '../file.wav',
      '/file.wav',
      'a\\b.wav',
      'C:/file.wav',
      'outside/link.wav',
      '.git/clip.wav',
      'hello.txt',
      'missing.wav',
    ]) {
      await expect(store.init({ version: 1, lines: [{ id: 'a', path }] })).rejects.toThrow()
    }
    await expect(store.init({ ...fixture, lines: [fixture.lines[0], fixture.lines[0]] })).rejects.toThrow('unique')
    expect(await store.read(manifest)).toBeNull()
    await rm(join(dir, '.aniwaffle'), { recursive: true })
    await symlink(tmpdir(), join(dir, '.aniwaffle'))
    await expect(store.init(fixture)).rejects.toThrow('Unsafe')
  })
  it('previews before applying, refuses stale files and restores original bytes', async () => {
    await store.init(fixture)
    await store.select(await store.load(), 'hi', 'take.wav')
    const preview = await changeFiles(store, false)
    expect(preview.preview).toBe(true)
    const path = join(dir, 'hi.wav')
    expect(await readFile(path, 'utf8')).toBe('sound of hi.wav')
    await expect(changeFiles(store, false, 'wrong')).rejects.toThrow()
    await writeFile(path, 'external edit')
    await expect(changeFiles(store, false, preview.confirm)).rejects.toThrow('changed')
    await writeFile(path, 'sound of hi.wav')
    await changeFiles(store, false, preview.confirm)
    expect(await readFile(path, 'utf8')).toBe('sound of take.wav')
    const undo = await changeFiles(store, true)
    await writeFile(path, 'new edit')
    await expect(changeFiles(store, true, undo.confirm)).rejects.toThrow('changed')
    await writeFile(path, 'sound of take.wav')
    await changeFiles(store, true, undo.confirm)
    expect(await readFile(path, 'utf8')).toBe('sound of hi.wav')
    await expect(changeFiles(store, true)).rejects.toThrow()
  })
  it('clears an applied batch so a second edit does not include stale original hashes', async () => {
    await store.init(fixture)
    const initial = await store.load()
    await store.select(initial, 'hi', 'take.wav')
    await changeFiles(store, false, (await changeFiles(store, false)).confirm)
    const next = await store.load()
    expect(next.audioRevision).not.toBe(initial.audioRevision)
    expect(next.choices).toEqual([])
    await store.edit(next.revision, [{ id: 'bye', take: { path: 'take.wav' } }])
    await store.select(await store.load(), 'bye', 'take.wav')
    expect((await changeFiles(store, false)).files.map((f) => f.path)).toEqual(['bye.wav'])
  })
  it('hands packed and shared assets back to the agent', async () => {
    await store.init({ ...fixture, mode: 'packed' })
    await store.select(await store.load(), 'hi', 'take.wav')
    await expect(changeFiles(store, false)).rejects.toThrow('Packed')
    await store.write(manifest, { ...fixture, lines: [...fixture.lines, { id: 'copy', path: 'hi.wav' }] })
    await expect(changeFiles(store, false)).rejects.toThrow('Shared')
  })
})

describe('workspace boundary', () => {
  it('never retries the platform after a completed preview conflicts with a local index write', async () => {
    await store.init(fixture)
    const lock = join(dir, '.aniwaffle/studio.lock')
    const run = vi.fn(async (_name: string, _input: unknown, output?: string) => {
      await writeFile(lock, 'test')
      const wav = Buffer.alloc(76)
      wav.write('RIFF')
      wav.writeUInt32LE(68, 4)
      wav.write('WAVE', 8)
      await writeFile(output!, wav, { mode: 0o600 })
      return { requestId: 'test-req' }
    })
    const api = { apiOrigin: 'https://studio.example', designSupported: true, run }
    const input = { id: 'hi', confirm: true, draftId: 'vd_0123456789abcdefghijkl' }
    const error = await generate(api, store, await store.load(), input).catch((e) => e)
    expect(error).toMatchObject({ code: 'studio_take_saved', retryable: false, requestId: 'test-req' })
    const path = error.message.match(/\.aniwaffle\/takes\/[a-f0-9-]+\.wav/)[0]
    expect((await store.bytes(path)).length).toBe(76)
    expect(run).toHaveBeenCalledTimes(1)
    await rm(lock)
    await store.edit((await store.load()).revision, [{ id: 'hi', take: { path } }])
    expect((await store.load()).lines[0]?.takes[1]?.path).toBe(path)
  })
  it('gates generation and uses existing account-scoped Voice Design routes without exposing credentials', async () => {
    const { revision } = await store.init(fixture)
    const draftId = 'vd_0123456789abcdefghijkl'
    const token = 'awc_' + 'a'.repeat(64)
    const calls: string[] = []
    const server = await serveStudio(store, {
      apiOrigin: 'https://studio.example',
      designSupported: true,
      organizationId: 'org',
      run: async (cmd, args, output) => {
        calls.push(cmd)
        if (cmd === 'voices list')
          return {
            voices: [
              { id: 'v', label: 'Mio', secret: token, variants: [{ origin: 'preset' }] },
              { id: 'a', label: 'Actor', isBuiltIn: false, variants: [{ origin: 'preset' }] },
              { id: 'b', label: 'Second', isBuiltIn: true },
              { id: 'c', label: 'Custom', variants: [{ origin: 'cloned' }] },
              { id: 'd', label: 'Disabled', enabled: false },
            ],
          }
        if (cmd === 'voices design-capabilities') return { available: true, languages: ['ja', 'en'] }
        if (cmd === 'voices preview-design') {
          expect(args).toEqual({ draftId, text: 'Hello' })
          await writeFile(output!, wav(), { mode: 0o600, flag: 'wx' })
          return { durationMs: 100 }
        }
        return { draftId, language: 'ja', state: 'draft' }
      },
    })
    try {
      const { origin, hash } = new URL(server.url)
      const headers = { authorization: 'Bearer ' + hash.slice(1), origin, 'Content-Type': 'application/json' }
      const post = (path: string, data: object) =>
        fetch(origin + '/api/' + path, { method: 'POST', headers, body: JSON.stringify({ revision, ...data }) })
      const audio = { id: 'hi', text: 'Hello', draftId }
      expect(await (await fetch(origin + '/api/state', { headers })).text()).not.toContain(token)
      expect((await post('generate', audio)).status).toBe(400)
      expect(calls).toEqual([])
      expect(await (await post('voices', {})).json()).toEqual([
        { id: 'v', label: 'Mio', source: 'builtin' },
        { id: 'a', label: 'Actor', source: 'workspace' },
        { id: 'b', label: 'Second', source: 'builtin' },
        { id: 'c', label: 'Custom', source: 'workspace' },
      ])
      expect(await (await post('design', { action: 'capabilities' })).json()).toMatchObject({ available: true })
      expect(
        await (await post('design', { action: 'design', description: 'Clear', language: 'ja' })).json(),
      ).toMatchObject({
        draftId,
      })
      const data = await (await post('generate', { ...audio, confirm: true, path: 'hi.wav' })).json()
      expect(data.take.path).toMatch(/^\.aniwaffle\/takes\/.+\.wav$/)
      expect((await stat(join(dir, data.take.path))).mode & 0o777).toBe(0o600)
      expect((await store.load()).lines[0]?.takes).toHaveLength(2)
      expect((await store.load()).choices).toHaveLength(0)
      expect(await readFile(join(dir, 'hi.wav'), 'utf8')).toBe('sound of hi.wav')
      expect(calls.filter((p) => p === 'voices preview-design')).toHaveLength(1)
    } finally {
      await server.close()
    }
  })
})

function wav() {
  const data = Buffer.alloc(80)
  data.write('RIFF')
  data.writeUInt32LE(72, 4)
  data.write('WAVE', 8)
  return data
}

describe('script and scene context', () => {
  it('reports the missing dialogue scenes, then verifies attachments without changing the audio or script', async () => {
    expect((await call(['check'])).data.sceneReview).toMatchObject({ status: 'empty', total: 0 })
    const { revision } = await store.init({
      version: 1,
      lines: [
        fixture.lines[0],
        { id: 'silent', path: null, text: 'Wait!' },
        { id: 'bell', kind: 'sfx', path: 'bye.wav' },
      ],
    })
    const check = async () => (await call(['check'])).data.sceneReview
    expect(await check()).toMatchObject({
      status: 'incomplete',
      total: 2,
      missing: 2,
      missingIds: ['hi', 'silent'],
      linked: 0,
    })
    const changes = [
      { id: 'hi', visual: { kind: 'animation', path: 'hi.webm' } },
      { id: 'silent', visual: { kind: 'frame', path: 'wait.webp' } },
    ]
    const attach = () => call(['edit', '--input', JSON.stringify({ revision, changes })])
    await writeFile(join(dir, 'hi.webm'), 'clip')
    expect((await attach()).code).toBe(2)
    expect((await check()).linked).toBe(0)
    await writeFile(join(dir, 'wait.webp'), 'frame')
    const attached = await attach()
    expect(attached.data.sceneReview).toMatchObject({
      status: 'linked',
      total: 2,
      linked: 2,
      moving: 1,
      stills: 1,
      missing: 0,
      missingIds: [],
    })
    expect(await check()).toEqual(attached.data.sceneReview)
    const { lines } = await store.load()
    expect(lines[0]).toMatchObject(fixture.lines[0])
    expect(lines[1]).toMatchObject({ path: null, text: 'Wait!' })
    expect(soundStatus([lines[0]])).toBe('sourceAudio')
    expect(soundStatus([lines[1]])).toBe('noAudio')
  })
  it('bounds the list of missing scene IDs while keeping the full count and script order', async () => {
    const lines = Array.from({ length: 53 }, (_, i) => ({ id: 'cue-' + i, path: null, text: 'Wait!' }))
    const { sceneReview } = await store.init({ version: 1, lines })
    expect(sceneReview).toMatchObject({ status: 'incomplete', missing: 53, more: 3 })
    expect(sceneReview.missingIds).toEqual(lines.slice(0, 50).map((l) => l.id))
  })
  it('maps literal Ren’Py dialogue, background and movie references and handles a first recording', async () => {
    await mkdir(join(dir, 'game'))
    const script = `define m = Character("Mio")
image bg platform = "train.jpg"
image bg tunnel = Movie(play="night.webm")
label station:
    scene bg platform with fade
    voice "arrive.wav"
    m "待って！" id arrival
    "No train."
    scene bg tunnel
    m "Let's go!"
    python:
        "ignore me"
    scene expression world
    m "Where?"
`
    await writeFile(join(dir, 'game/script.rpy'), script)
    for (const f of ['train.jpg', 'night.webm', 'arrive.wav']) await writeFile(join(dir, 'game', f), f)
    const { plan, warnings } = await cli('renpy')
    expect(warnings[0]).toContain('unresolved scene')
    expect(await store.read(manifest)).toBeNull()
    expect(plan.lines).toHaveLength(4)
    expect(plan.lines[0]).toMatchObject({
      id: 'arrival',
      path: 'game/arrive.wav',
      role: 'Mio',
      scene: 'station',
      source: 'game/script.rpy:7',
      visual: { kind: 'background', path: 'game/train.jpg' },
    })
    expect(plan.lines[1]).toMatchObject({ path: null, text: 'No train.', visual: { kind: 'background' } })
    expect(plan.lines[2].visual).toEqual({ kind: 'animation', path: 'game/night.webm' })
    expect(plan.lines[3].visual).toBeUndefined()
    expect(await store.init(plan)).toMatchObject({ illustrated: 3, visuals: 2, files: 1 })
    const file = join(dir, 'new.wav')
    await writeFile(file, wav())
    const id = plan.lines[1].id
    const result = await cli('import', '--input', JSON.stringify({ id, file, revision: (await store.load()).revision }))
    const pick = await cli(
      'choose',
      '--input',
      JSON.stringify({ id, take: result.take.path, revision: result.revision }),
    )
    expect(pick.choices[0]).toMatchObject({ id, path: null, originalSha256: null })
    await expect(changeFiles(store, false)).rejects.toThrow('No original')
    expect(await readFile(join(dir, 'game/script.rpy'), 'utf8')).toBe(script)
  })
  it('persists the first script edit during a scan and refuses stale saves', async () => {
    await writeFile(join(dir, 'voice-hi.wav'), 'voice')
    const server = await serveStudio(store)
    try {
      const { origin, hash } = new URL(server.url)
      const headers = { authorization: 'Bearer ' + hash.slice(1), origin, 'content-type': 'application/json' }
      const revision = (await store.load()).revision
      const save = (text: string) =>
        fetch(origin + '/api/script', {
          headers,
          method: 'POST',
          body: JSON.stringify({ revision, id: 'voice-hi.wav', text }),
        })
      expect((await save('Almost there.')).status).toBe(200)
      expect((await save('Oops.')).status).toBe(409)
      expect(await cli('list', '-f', 'id=voice-hi.wav')).toMatchObject({
        source: 'manifest',
        lines: [{ text: 'Almost there.' }],
      })
    } finally {
      await server.close()
    }
  })
  it('serves only the visual mapped to the authorized cue', async () => {
    await writeFile(join(dir, 'train.jpg'), 'image')
    await symlink(join(dir, 'train.jpg'), join(dir, 'other.jpg'))
    const withImage = (path: string) => ({
      ...fixture,
      lines: [{ ...fixture.lines[0], visual: { kind: 'frame', path } }, fixture.lines[1]],
    })
    for (const path of ['../file.jpg', 'file.svg', 'other.jpg', 'https://example.org/1.jpg', 'clip.mp4'])
      await expect(store.init(withImage(path))).rejects.toThrow()
    await store.init(withImage('train.jpg'))
    const server = await serveStudio(store)
    try {
      const { origin, hash } = new URL(server.url)
      const read = (id: string, path: string, auth = true) =>
        fetch(origin + '/api/visual?id=' + id + '&path=' + path, {
          headers: auth ? { authorization: 'Bearer ' + hash.slice(1) } : {},
        })
      expect((await read('hi', 'train.jpg', false)).status).toBe(401)
      expect((await read('bye', 'train.jpg')).status).toBe(404)
      expect((await read('hi', 'other.jpg')).status).toBe(404)
      expect(await (await read('hi', 'train.jpg')).text()).toBe('image')
    } finally {
      await server.close()
    }
  })
})

it('uses the public CLI, pins the workspace, sends dialogue via stdin and supports TTS without design', async () => {
  const bin = join(dir, 'aniwaffle')
  const text = '「Wait」 \n $(hello)'
  await writeFile(
    bin,
    `#!${process.execPath}
 const args=process.argv.slice(2),fs=require('node:fs')
 const get=key=>args[args.indexOf(key)+1]
 function done(data){console.log(JSON.stringify({ok:true,data}));process.exit(0)}
 if(args.includes('--help')){
   if(args.includes('design-capabilities'))process.exit(2)
   done({usage:'help'})
 }
 if(args[0]==='status')done({apiOrigin:'https://speech.example',selectedOrganizationId:'my-org'})
 if(get('--org')!=='my-org'||get('--origin')!=='https://speech.example'||args.join('').includes('Wait'))process.exit(1)
 const body=JSON.parse(fs.readFileSync(0,'utf8'))
 if(body.text!==${JSON.stringify(text)}||body.voiceId!=='mio'||body.outputFormat!=='pcm_48000')process.exit(1)
 fs.writeFileSync(get('--output'),Buffer.from('${wav().toString('base64')}','base64'),{mode:0o600,flag:'wx'})
 done({durationMs:1250,requestId:'req-1'})
`,
    { mode: 0o700 },
  )
  env.PATH = dir
  expect(await cli('doctor')).toEqual({ offline: true, tts: true, voices: true, design: false })
  const { revision } = await store.init(fixture)
  const result = await cli(
    'generate',
    '--input',
    JSON.stringify({ id: 'hi', voiceId: 'mio', text, confirm: true, revision }),
  )
  expect(result).toMatchObject({ take: { text, voiceId: 'mio' }, durationMs: 1250 })
  expect(await store.bytes(result.take.path)).toEqual(wav())
  expect((await store.load()).choices).toEqual([])
})

it('uses 24 kHz once the plan refuses 48 kHz, and does not retry other failures', async () => {
  await store.init(fixture)
  const failed = (code: string) => new StudioError({ code, status: 502, retryable: false, message: 'failed' })
  const run = vi.fn(async (_command: string, body: Record<string, unknown>, output?: string) => {
    if (body.outputFormat !== 'pcm_24000') throw failed('capability_disabled')
    await writeFile(output!, wav(), { flag: 'wx' })
    return { durationMs: 100 }
  })
  const api = { run, apiOrigin: 'https://example.org', designSupported: false }
  const input = { id: 'hi', confirm: true, voiceId: 'Mio' }
  await generate(api, store, await store.load(), input)
  await generate(api, store, await store.load(), input)
  expect(run.mock.calls.map(([, body]) => body.outputFormat)).toEqual(['pcm_48000', 'pcm_24000', 'pcm_24000'])
  expect((await store.load()).lines[0].takes).toHaveLength(3)

  const broke = vi.fn(async () => Promise.reject(failed('insufficient_credit')))
  const poor = { ...api, run: broke }
  await expect(generate(poor, store, await store.load(), input)).rejects.toMatchObject({ code: 'insufficient_credit' })
  expect(broke).toHaveBeenCalledTimes(1)
})

it('preserves the artifact and stops if a CLI exits ambiguously after writing to disk', async () => {
  await store.init(fixture)
  const run = vi.fn(async (_cmd: string, _input: unknown, path?: string) => {
    await writeFile(path!, wav())
    throw new Error('CLI interrupted')
  })
  const api = { run, apiOrigin: 'https://example.org', designSupported: false }
  await expect(
    generate(api, store, await store.load(), { id: 'hi', confirm: true, voiceId: 'Mio' }),
  ).rejects.toMatchObject({ code: 'studio_output_unconfirmed', retryable: false })
  expect(run).toHaveBeenCalledTimes(1)
  expect(await readFile(run.mock.calls[0][2]!)).toEqual(wav())
  expect((await store.load()).lines[0].takes).toHaveLength(1)
})

describe('reviewed replacements', () => {
  it('requires fresh confirmation after a script change and shows both transcripts', async () => {
    await store.init(fixture)
    await store.select(await store.load(), 'hi', 'take.wav')
    const { confirm } = await changeFiles(store, false)
    await store.edit((await store.load()).revision, [{ id: 'hi', text: 'Changed' }])
    await expect(changeFiles(store, false, confirm)).rejects.toThrow('Plan changed')
    const next = await changeFiles(store, false)
    expect(next.files[0]).toMatchObject({ id: 'hi', script: 'Changed', recorded: 'Hello!' })
    expect(next.confirm).not.toEqual(confirm)
  })
  it('protects another cue’s take through preview, apply and undo', async () => {
    await store.init(fixture)
    await store.select(await store.load(), 'hi', 'take.wav')
    const { confirm } = await changeFiles(store, false)
    const link = async () => store.edit((await store.load()).revision, [{ id: 'bye', take: { path: 'hi.wav' } }])
    await link()
    await expect(changeFiles(store, false, confirm)).rejects.toThrow('Shared audio')
    await store.write(manifest, fixture)
    await changeFiles(store, false, confirm)
    await link()
    await expect(changeFiles(store, true)).rejects.toThrow('Shared audio')
    expect(await readFile(join(dir, 'hi.wav'), 'utf8')).toBe('sound of take.wav')
  })
  it('protects a WebM used as both scene and audio', async () => {
    await writeFile(join(dir, 'a.webm'), 'a')
    await writeFile(join(dir, 'b.webm'), 'b')
    await store.init({
      version: 1,
      lines: [
        { id: 'clip', path: 'a.webm', takes: [{ path: 'b.webm' }] },
        { id: 'silent', text: 'Hi', path: null, visual: { kind: 'animation', path: 'a.webm' } },
      ],
    })
    await store.select(await store.load(), 'clip', 'b.webm')
    await expect(changeFiles(store, false)).rejects.toThrow('Shared audio')
  })
})

it('excludes new private material from Git without replacing prior project policy', async () => {
  const ignore = join(dir, '.aniwaffle', '.gitignore')
  await store.init(fixture)
  expect(await readFile(ignore, 'utf8')).toBe('*\n')
  await writeFile(ignore, 'takes/\n')
  await store.edit((await store.load()).revision, [{ id: 'hi', text: 'Scene two' }])
  expect(await readFile(ignore, 'utf8')).toBe('takes/\n')
})

describe('Aniwaffle Game Dubbing Studio appearance', () => {
  it('restores the local theme on a new port without writing to the game or accepting arbitrary settings', async () => {
    const home = join(dir, 'profile')
    env.HOME = home
    const before = await store.load()
    const page = async () => {
      const { url } = await cli('start', '--no-open')
      const { origin, hash } = new URL(url)
      const html = () => fetch(origin).then((r) => r.text())
      const change = (theme: unknown, authorized = true, source = origin) =>
        fetch(origin + '/api/theme', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            origin: source,
            authorization: authorized ? 'Bearer ' + hash.slice(1) : '',
          },
          body: JSON.stringify({ theme }),
        })
      return { html, change }
    }
    try {
      const { html, change } = await page()
      expect(await html()).toContain('<title>Aniwaffle Game Dubbing Studio</title>')
      expect(await html()).toContain('data-theme="dark"')
      expect((await change('dark', false)).status).toBe(401)
      expect((await change('dark', true, 'https://example.org')).status).toBe(403)
      for (const invalid of ['<script>', 'Dark', {}, true, undefined]) expect((await change(invalid)).status).toBe(400)
      expect(await html()).toContain('data-theme="dark"')
      expect((await change('dark')).status).toBe(200)
      expect((await stat(join(home, '.aniwaffle-voice-studio/theme'))).mode & 0o777).toBe(0o600)
      await cli('stop')
      const next = await page()
      expect(await next.html()).toContain('data-theme="dark"')
      for (const theme of ['light', 'system']) {
        expect((await next.change(theme)).status).toBe(200)
        expect(await next.html()).toContain('data-theme="' + theme + '"')
      }
      await writeFile(join(home, '.aniwaffle-voice-studio/theme'), 'invalid local data')
      expect(await next.html()).toContain('data-theme="dark"')
      expect((await store.load()).revision).toBe(before.revision)
      expect(await store.read(manifest)).toBeNull()
    } finally {
      await cli('stop')
    }
  }, 20000)
})

describe('cross-project preparation', () => {
  it('keeps localized alternatives on the same cue across script edits without translating the original take', async () => {
    await writeFile(
      join(dir, 'script.json'),
      JSON.stringify([
        { id: 'greeting', text: 'おはよう', path: 'hi.wav', loc: { en: 'Morning!', zh: '早！', ko: ' ' } },
      ]),
    )
    const mapping = { file: 'script.json', translations: { en: 'loc.en', 'zh-Hans': 'loc.zh', ko: 'loc.ko' } }
    const { plan } = (await call(['map', '--input', JSON.stringify(mapping)])).data
    const translations = { en: 'Morning!', 'zh-Hans': '早！' }
    expect(plan.lines[0].translations).toEqual(translations)
    plan.lines[0].takes = [{ path: 'take.wav' }]
    const { revision } = await store.init(plan)
    const id = 'greeting'
    await expect(store.edit(revision, [{ id, translations: { 'bad locale': 'oops' } }])).rejects.toThrow('language')
    await store.edit(revision, [{ id, text: translations.en }])
    expect((await call(['list'])).data.lines[0]).toMatchObject({
      text: translations.en,
      translations,
      originalText: 'おはよう',
      takes: [{ text: 'おはよう' }],
    })
  })
  it('reports engine evidence and assets without evaluating project code or traversing links', async () => {
    await mkdir(join(dir, 'ProjectSettings'))
    await writeFile(join(dir, 'ProjectSettings/ProjectVersion.txt'), '')
    for (const path of ['index.html', 'project.godot', 'story.ink', 'game.pck', 'main.rpy', 'a.uproject'])
      await writeFile(join(dir, path), '')
    await symlink(join(dir, 'hi.wav'), join(dir, 'shortcut.mp3'))
    const result = await cli('discover')
    expect(result.engines).toEqual(expect.arrayContaining(['Web', 'Godot', 'Ren’Py', 'Ink', 'Unity', 'Unreal']))
    expect(result.audio.count).toBe(0)
    expect(result.archives.sample).toEqual(['game.pck'])
    expect(await store.read(manifest)).toBeNull()
  })
  it('maps nested localized JSON and dictionary keys, preserving silence, shared paths, source order and role groups', async () => {
    await writeFile(join(dir, 'a.webm'), 'movie')
    await writeFile(
      join(dir, 'story.json'),
      JSON.stringify({
        chapter: {
          events: [
            { key: 0, actor: { name: 'Ina' }, loc: { ja: '昼' }, wav: 'hi.wav', clip: 'a.webm' },
            { key: 1, actor: { name: 'Noa' }, loc: { ja: '夜' }, wav: 'gone.wav', clip: 'gone.webp' },
            { key: 2, actor: { name: 'Ina' }, loc: { ja: '朝' }, wav: 'hi.wav' },
            { key: 3, loc: { ja: '夕方' } },
            { key: 4 },
          ],
        },
        labels: { a: '開く', b: '閉じる' },
      }),
    )
    const { plan, warnings } = await cli(
      'map',
      '--input',
      JSON.stringify({
        file: 'story.json',
        rows: 'chapter.events',
        fields: { id: 'key', text: 'loc.ja', role: 'actor.name', path: 'wav', visual: 'clip' },
      }),
    )
    expect(warnings).toHaveLength(3)
    expect(plan.lines[0]).toMatchObject({ id: '0', text: '昼', visual: { kind: 'animation', path: 'a.webm' } })
    expect(plan.lines[1].path).toBeNull()
    expect(plan.lines[1].visual).toBeUndefined()
    expect((await cli('map', '-f', 'file=story.json', '-f', 'rows=labels')).plan.lines[1]).toMatchObject({
      id: 'b',
      text: '閉じる',
    })
    expect(await store.read(manifest)).toBeNull()
    expect(await store.init(plan)).toMatchObject({
      coverage: { roles: 2, unassignedVoices: 1, unvoiced: 2, animation: 1, noVisual: 3 },
    })
    const lines = (await store.load()).lines
    const groups = groupCues(lines, 'role')
    expect(groups.map((g) => [g.name, g.lines.map((l) => l.id), g.offset])).toEqual([
      ['Ina', ['0', '2'], 0],
      ['Noa', ['1'], 2],
      ['', ['3'], 3],
    ])
    expect(groups.at(-1)?.fallback).toBe('noRole')
    expect(groupCues(lines, 'script')[0].lines.map((l) => l.id)).toEqual(['0', '1', '2', '3'])
    expect(groupCues(lines, 'scene')[0].fallback).toBe('noScene')
  })
  it('requires exact cue IDs and skips missing non-dialogue recordings without producing invalid silent cues', async () => {
    const file = join(dir, 'events.json')
    await writeFile(file, '[{"id":9007199254740993,"text":"Hi"}]')
    const map = () => call(['map', '-f', 'file=events.json'])
    expect((await map()).error.message).toContain('quoted strings')
    await writeFile(
      file,
      JSON.stringify([
        { id: '9007199254740993', text: 'Hi' },
        { id: 0, text: 'Zero' },
        { kind: 'sfx', text: 'Doorbell', path: 'absent.wav' },
        { kind: 'music', text: 'Title' },
      ]),
    )
    const { plan, warnings } = (await map()).data
    expect(plan.lines).toMatchObject([{ id: '9007199254740993' }, { id: '0' }])
    expect(warnings).toEqual([expect.stringContaining('skipped sfx'), expect.stringContaining('skipped music')])
    expect(await store.init(plan)).toMatchObject({ lines: 2 })
  })
  it('keeps dictionary IDs when a chosen field is missing or empty', async () => {
    await writeFile(
      join(dir, 'dictionary.json'),
      JSON.stringify({
        intro: { id: null, text: 'Hello' },
        outro: { id: '', text: 'Bye' },
        wave: { event: 'wave-1', text: 'Hi' },
      }),
    )
    for (const key of ['id', 'event']) {
      const result = await call([
        'map',
        '--input',
        JSON.stringify({ file: 'dictionary.json', rows: '', fields: { id: key } }),
      ])
      expect(result.data.plan.lines).toMatchObject([
        { id: 'intro' },
        { id: 'outro' },
        { id: key === 'event' ? 'wave-1' : 'wave' },
      ])
    }
  })
  it('reads Yarn nodes as literal dialogue and leaves commands and choices out', async () => {
    await writeFile(
      join(dir, 'story.yarn'),
      'title: Garden\n---\n<<jump Elsewhere>>\n// hi\n-> enter\n  Kim: Open wide! #line:abc123\nRain falls.\n===\ntitle: End\n---\nPia: Bye.\n===',
    )
    const { plan } = await cli('map', '-f', 'file=story.yarn')
    expect(plan.lines).toMatchObject([
      { id: 'abc123', role: 'Kim', text: 'Open wide!', scene: 'Garden', path: null },
      { role: '', text: 'Rain falls.' },
      { role: 'Pia', scene: 'End' },
    ])
  })
  it('supports quoted localization CSV and TSV columns and refuses ambiguous or unsafe mappings', async () => {
    await writeFile(
      join(dir, 'dialogue.csv'),
      '\uFEFFKey,Actor,en.US,File\r\nc1,A,"Say, ""go""\nnow",hi.wav\r\nc2,B,Wait,\r\n',
    )
    const fields = { id: 'Key', text: 'en.US', role: 'Actor', path: 'File' }
    const { plan } = await cli('map', '--input', JSON.stringify({ file: 'dialogue.csv', fields }))
    expect(plan.lines).toMatchObject([
      { id: 'c1', role: 'A', text: 'Say, "go"\nnow', path: 'hi.wav' },
      { id: 'c2', path: null },
    ])
    await writeFile(join(dir, 'story.tsv'), 'id\ttext\n1\tTest')
    expect((await cli('map', '-f', 'file=story.tsv')).plan.lines[0].text).toBe('Test')
    for (const body of [
      'id,text\na,x\na,y',
      'text,text\nx,y',
      'id,text\na,"oops',
      'id,text,path\na,x,../x.wav',
      'id,text\na,b,c',
    ]) {
      await writeFile(join(dir, 'dialogue.csv'), body)
      expect((await call(['map', '-f', 'file=dialogue.csv'])).code).toBe(2)
    }
  })
})

describe('isolated preview and local agent requests', () => {
  it('only serves a sandboxed single-use snapshot on opt-in, rechecks audio and safely serializes cue IDs', async () => {
    const id = '</script><script>alert(1)</script>$&'
    await store.init({ ...fixture, lines: [{ ...fixture.lines[0], id }] })
    await store.select(await store.load(), id, 'take.wav')
    const { revision } = await store.load()
    const file = join(dir, '.aniwaffle/playtest.html')
    const game = '<script>const takes=__ANIWAFFLE_TAKES_V1__</script>'
    await writeFile(file, game + game)
    await expect(loadGame(store)).rejects.toThrow(/exactly one/)
    await writeFile(file, game)
    for (const enabled of [false, true]) {
      const server = await serveStudio(store, undefined, undefined, enabled)
      try {
        const { origin, hash } = new URL(server.url)
        const headers = { authorization: 'Bearer ' + hash.slice(1), origin, 'Content-Type': 'application/json' }
        const launch = () =>
          fetch(origin + '/api/playtest', { headers, method: 'POST', body: JSON.stringify({ revision }) })
        expect((await fetch(origin + '/api/playtest', { method: 'POST' })).status).toBe(401)
        const result = await launch()
        if (!enabled) {
          expect(result.status).toBe(400)
          continue
        }
        const { url } = await result.json()
        const first = await fetch(origin + url)
        expect(first.headers.get('Content-Security-Policy')).toContain('sandbox allow-scripts')
        expect(first.headers.get('Content-Security-Policy')).not.toContain('allow-same-origin')
        const html = await first.text()
        expect(html).not.toContain(id)
        expect(html).not.toContain('take.wav')
        expect(JSON.parse(html.slice(game.indexOf('__ANI'), -9))).toEqual([
          { id, type: 'audio/wav', audio: Buffer.from('sound of take.wav').toString('base64') },
        ])
        expect((await fetch(origin + url)).status).toBe(401)
        const download = await fetch(origin + '/api/export-game', {
          headers,
          method: 'POST',
          body: JSON.stringify({ revision }),
        })
        expect(download.headers.get('Content-Disposition')).toContain('attachment')
        const copy = await download.text()
        expect(copy).toContain('sandbox="allow-scripts allow-pointer-lock"')
        expect(copy).toContain('connect-src')
        expect(copy).not.toContain('<script>')
        expect(copy).not.toContain('take.wav')
        expect(copy).not.toContain(hash)
        expect(copy).toContain(Buffer.from('sound of take.wav').toString('base64'))
        await writeFile(join(dir, 'take.wav'), 'unexpected')
        expect((await launch()).status).toBe(400)
        expect(await readFile(join(dir, 'hi.wav'), 'utf8')).toBe('sound of hi.wav')
      } finally {
        await server.close()
      }
    }
  })
  it('binds a replaceable request and one plain-text reply to the current selection', async () => {
    await store.init(fixture)
    expect((await call(['wait'])).data.request).toBeNull()
    await store.select(await store.load(), 'hi', 'take.wav')
    const { revision } = await store.load()
    const one = await requestAgent(store, revision, 'playtest')
    const status = await cli('wait', '-f', 'timeout=1')
    expect(status.request).toEqual(one)
    expect(status.choices[0].id).toBe('hi')
    const two = await requestAgent(store, revision, 'apply-preview')
    const answer = (id: string) =>
      call(['reply', '--input', JSON.stringify({ id, revision, message: '<b>Listen</b>' })])
    expect((await answer(one.id)).code).toBe(2)
    expect((await answer(two.id)).data.message).toBe('<b>Listen</b>')
    expect((await answer(two.id)).code).toBe(2)
    expect((await call(['wait'])).data.request).toBeNull()
    const old = await requestAgent(store, revision, 'playtest')
    await store.select(await store.load(), 'hi', null)
    expect((await answer(old.id)).code).toBe(5)
    expect((await call(['wait'])).data.request).toBeNull()
    expect(await readFile(join(dir, 'hi.wav'), 'utf8')).toBe('sound of hi.wav')
  })
})

describe('casting and audition workflow', () => {
  const line = { id: 'intro', path: null, text: 'Welcome', role: ' Mio ' }
  const api = () => ({
    apiOrigin: 'https://example.org',
    designSupported: true,
    run: vi.fn(async (_command: string, _data: unknown, output?: string) => {
      await writeFile(output!, wav(), { flag: 'wx' })
      return { durationMs: 100 }
    }),
  })
  const command = (name: string, input: object) => call([name, '--input', JSON.stringify(input)])
  const voices = ['voice-a', 'local:read', 'voice-c'].map((id) => ({ id, label: id }))
  it('plans an ordered audition, bills only missing clips and replays a completed round offline', async () => {
    await store.init({
      version: 1,
      lines: [{ ...line, takes: [{ path: 'take.wav', voiceId: 'local:read', text: line.text }] }],
    })
    const request = { id: line.id, mode: 'voices', voices }
    const state = await store.load()
    const preview = await cli('round', '--input', JSON.stringify(request))
    expect(preview).toMatchObject({ preview: true, calls: 2, characters: 14, revision: state.revision })
    expect(preview.steps[1]).toMatchObject({ reuse: 'take.wav' })
    const backend = api()
    const input = { ...request, confirm: true, revision: preview.revision }
    await expect(runRound(undefined, store, state, input)).rejects.toThrow('workspace')
    const result = await runRound(backend, store, state, input)
    expect(result).toMatchObject({ stopped: false, completed: 3 })
    expect(backend.run.mock.calls.map(([, body]) => body)).toEqual([
      { text: line.text, voiceId: 'voice-a', outputFormat: 'pcm_48000' },
      { text: line.text, voiceId: 'voice-c', outputFormat: 'pcm_48000' },
    ])
    const fresh = await store.load()
    const [a, c] = fresh.lines[0].auditions
    const paths = [a.path, 'take.wav', c.path]
    expect(fresh.lines[0].rounds).toMatchObject([{ requested: 3, paths }])
    const again = await cli('round', '--offline', '--input', JSON.stringify({ ...input, revision: fresh.revision }))
    expect(again).toMatchObject({ completed: 3, calls: 0, round: { paths } })
    const listed = await cli('list')
    expect(listed.choices).toEqual([])
    expect(listed.lines[0].rounds).toHaveLength(2)
    expect(listed.lines[0].takes).toHaveLength(1)
    expect(listed.lines[0].auditions).toHaveLength(2)
  })
  it('checks the saved script, role, unique voice IDs, size and revision before the first paid call', async () => {
    await store.init({ ...fixture, cast: [{ role: 'Mio', voiceId: 'default' }] })
    const state = await store.load()
    const backend = api()
    for (const bad of [
      { mode: 'voices', voices },
      { mode: 'voices', voices: ['a', 'b', 'c'].map((id) => ({ id })), voice: voices[0] },
      { mode: 'voices', voices: [voices[0], voices[0], voices[2]] },
      { mode: 'voices', voices: voices.slice(0, 2) },
      { mode: 'takes', voice: { id: 'local:read' } },
      { mode: 'takes', voice: { id: '' } },
      { mode: 'takes', count: 6 },
      { mode: 'takes', count: 0 },
      { mode: 'takes', voice: voices[0], count: 1 },
      { mode: 'takes', voice: voices[0], count: null },
      { mode: 'takes', count: 3.1 },
      { mode: 'takes', vary: 'true' },
      { mode: 'takes', voices },
      { mode: 'takes', id: 'bye' },
      { mode: 'other' },
    ]) {
      await expect(
        runRound(backend, store, state, { id: 'hi', ...bad, confirm: true, revision: state.revision }),
      ).rejects.toThrow()
    }
    await store.edit(state.revision, [{ id: 'hi', text: 'New script' }])
    await expect(
      runRound(backend, store, state, { id: 'hi', mode: 'takes', revision: state.revision, confirm: true }),
    ).rejects.toMatchObject({ code: 'studio_revision_conflict' })
    expect(backend.run).not.toHaveBeenCalled()
  })
  it('generates one requested reading on an uncast cue and requires new approval for variations', async () => {
    const { revision } = await store.init({ version: 1, lines: [{ ...line, role: '' }] })
    const backend = api()
    const server = await serveStudio(store, backend)
    const { origin, hash } = new URL(server.url)
    const post = (path: string, data: object) =>
      fetch(origin + '/api/' + path, {
        method: 'POST',
        headers: { authorization: 'Bearer ' + hash.slice(1), origin, 'content-type': 'application/json' },
        body: JSON.stringify({ id: line.id, revision, ...data }),
      })
    try {
      const voice = { id: 'temporary', label: 'Guest' }
      const single = { voiceId: voice.id, label: voice.label, text: line.text }
      expect((await post('generate', single)).status).toBe(400)
      expect(backend.run).not.toHaveBeenCalled()
      const result = await (await post('generate', { ...single, confirm: true })).json()
      expect(result.take).toMatchObject(single)
      const round = { requestId: 'variants', mode: 'takes', voice, count: 3, vary: false }
      expect((await post('round', { ...round, confirm: true })).status).toBe(409)
      const preview = await (await post('round', { ...round, revision: result.revision })).json()
      expect(preview).toMatchObject({ preview: true, calls: 3, characters: 21 })
      expect(backend.run).toHaveBeenCalledTimes(1)
      expect((await post('round', { ...round, confirm: true, revision: result.revision })).status).toBe(200)
      expect(backend.run).toHaveBeenCalledTimes(4)
      const state = await store.load()
      expect(state.cast).toEqual([])
      expect(state.choices).toEqual([])
      expect(state.lines[0].voiceId).toBe('')
      expect(soundStatus(state.lines)).toBe('importedAudio')
      expect(state.lines[0].takes).toMatchObject([single, ...Array(3).fill({ ...single, speed: 1 })])
      expect(state.lines[0].rounds).toMatchObject([
        { requested: 3, paths: state.lines[0].takes.slice(1).map((t) => t.path) },
      ])
    } finally {
      await server.close()
    }
  })
  it('uses a temporary round voice without changing the line override or role default', async () => {
    const cast = [{ role: 'Mio', voiceId: 'default' }]
    const { revision } = await store.init({ ...fixture, cast, lines: [{ ...fixture.lines[0], voiceId: 'override' }] })
    const input = { id: 'hi', mode: 'takes', voice: { id: 'guest', label: 'Guest' }, count: 4 }
    const preview = (await command('round', input)).data
    expect(preview).toMatchObject({ preview: true, calls: 4, characters: 24, revision })
    const backend = api()
    await runRound(backend, store, await store.load(), { ...input, revision, confirm: true })
    expect(backend.run.mock.calls.map(([, body]) => body)).toEqual(
      preview.steps.map(({ id, speed }: { id: string; speed: number }) => ({
        voiceId: id,
        text: 'Hello!',
        speed,
        outputFormat: 'pcm_48000',
      })),
    )
    const state = await store.load()
    expect(state.lines[0].takes.slice(1)).toMatchObject(Array(4).fill({ voiceId: 'guest', label: 'Guest' }))
    expect(state.cast).toMatchObject(cast)
    expect(state.lines[0].voiceId).toBe('override')
  })
  it('records the same saved words with a line override, preserving existing approvals and round history', async () => {
    await store.init({
      ...fixture,
      cast: [{ role: 'Mio', voiceId: 'default' }],
      lines: [{ ...fixture.lines[0], voiceId: 'override' }],
    })
    await store.select(await store.load(), 'hi', 'take.wav')
    const state = await store.load()
    const backend = api()
    const input = { mode: 'takes', id: 'hi', count: 5 }
    expect(await runRound(backend, store, state, input)).toMatchObject({ calls: 5, characters: 30, preview: true })
    expect(backend.run).not.toHaveBeenCalled()
    await runRound(backend, store, state, { ...input, confirm: true, revision: state.revision })
    const speeds = [0.9, 0.95, 1, 1.05, 1.1]
    expect(backend.run.mock.calls.map(([, body]) => body)).toEqual(
      speeds.map((speed) => ({ voiceId: 'override', text: 'Hello!', speed, outputFormat: 'pcm_48000' })),
    )
    const after = await store.load()
    expect(after.lines[0].rounds).toMatchObject([
      { mode: 'takes', requested: 5, paths: after.lines[0].takes.slice(1).map((t) => t.path) },
    ])
    expect(after.lines[0].takes.slice(1).map((t) => t.speed)).toEqual(speeds)
    expect(after.choices).toEqual(state.choices)
    expect(after.lines[0].auditions).toEqual([])
    await generate(backend, store, after, { id: 'hi', confirm: true })
    expect((await store.load()).lines[0].rounds).toEqual(after.lines[0].rounds)
  })
  it('honors a stop that arrives before submission or while loading a large project', async () => {
    const { revision } = await store.init({ ...fixture, cast: [{ role: 'Mio', voiceId: 'default' }] })
    const backend = api()
    const server = await serveStudio(store, backend)
    const { origin, hash } = new URL(server.url)
    const send = async (path: string, requestId: string) => {
      const response = await fetch(origin + '/api/' + path, {
        method: 'POST',
        headers: { authorization: 'Bearer ' + hash.slice(1), origin, 'content-type': 'application/json' },
        body: JSON.stringify({ requestId, id: 'hi', revision, confirm: true, mode: 'takes', count: 5 }),
      })
      return response.json()
    }
    let resume!: () => void
    const waiting = new Promise<void>((resolve) => {
      resume = resolve
    })
    try {
      expect(await send('stop-round', 'early')).toEqual({ ok: true })
      expect(await send('round', 'early')).toMatchObject({ stopped: true, completed: 0 })
      const signature = vi.spyOn(store, 'signature').mockImplementationOnce(async () => {
        await waiting
        return 'busy'
      })
      const round = send('round', 'slow')
      await vi.waitFor(() => expect(signature).toHaveBeenCalled())
      expect(await send('stop-round', 'slow')).toEqual({ ok: true })
      resume()
      expect(await round).toMatchObject({ stopped: true, completed: 0 })
      expect(backend.run).not.toHaveBeenCalled()
      expect((await store.load()).revision).toBe(revision)
    } finally {
      resume()
      await server.close()
    }
  })
  it('reports a clean stop between local preflight and the first paid request', async () => {
    await store.init({ ...fixture, cast: [{ role: 'Mio', voiceId: 'default' }] })
    const backend = api()
    const state = await store.load()
    const input = { mode: 'takes', id: 'hi', confirm: true, revision: state.revision }
    const preflight = vi.spyOn(store, 'withGeneration')
    const result = await runRound(backend, store, state, input, () => preflight.mock.calls.length > 0)
    expect(result).toMatchObject({ stopped: true, completed: 0, round: { paths: [] } })
    expect(backend.run).not.toHaveBeenCalled()
    expect((await store.load()).revision).toBe(state.revision)
  })
  it('keeps partial recordings on stop or error without retrying a billed step', async () => {
    await store.init({ ...fixture, cast: [{ role: 'Mio', voiceId: 'default' }] })
    const backend = api()
    const input = { mode: 'takes', id: 'hi', confirm: true, vary: false, count: 4 }
    const start = async (cancel?: () => boolean) => {
      const state = await store.load()
      return runRound(backend, store, state, { ...input, revision: state.revision }, cancel)
    }
    expect(await start(() => backend.run.mock.calls.length >= 1)).toMatchObject({ stopped: true, completed: 1 })
    backend.run.mockImplementationOnce(backend.run.getMockImplementation()!).mockRejectedValueOnce(new Error('offline'))
    await expect(start()).rejects.toThrow()
    expect(backend.run).toHaveBeenCalledTimes(3)
    const state = await store.load()
    const takes = state.lines[0].takes.slice(1)
    expect(takes.map((t) => t.speed)).toEqual([1, 1])
    expect(state.lines[0].rounds).toMatchObject(takes.map((t) => ({ requested: 4, paths: [t.path] })))
    expect(state.choices).toEqual([])
  })
  it('keeps project role favorites and cue favorites separate from current approvals and previously chosen clips', async () => {
    const { revision } = await store.init({ ...fixture, cast: [{ role: 'Mio', voiceId: 'old', label: 'Old' }] })
    const role = { role: 'Mio', voice: voices[0], enabled: true }
    expect((await command('favorite', { ...role, revision })).code).toBe(0)
    const take = { id: 'hi', take: 'take.wav', enabled: true }
    await expect(store.favorite({ ...take, revision })).rejects.toMatchObject({ code: 'studio_revision_conflict' })
    await store.favorite({ ...take, revision: (await store.load()).revision })
    const before = await cli('list')
    expect(before.choices).toEqual([])
    expect(before.cast[0].favorites).toEqual([voices[0]])
    expect(before.lines[0].favorites).toEqual(['take.wav'])
    expect(before.lines[1].favorites).toBeUndefined()
    await store.castVoice({ role: 'Mio', voiceId: 'new', revision: before.revision })
    await store.select(await store.load(), 'hi', 'take.wav')
    await store.favorite({ ...take, enabled: false, revision: (await store.load()).revision })
    expect((await store.load()).choices).toHaveLength(1)
    await store.select(await store.load(), 'hi', null)
    const after = await cli('list')
    expect(after.cast[0]).toMatchObject({ voiceId: 'new', used: [{ id: 'old', label: 'Old' }], favorites: [voices[0]] })
    expect(after.lines[0]).toMatchObject({ favorites: [], used: ['take.wav'] })
    expect(after.choices).toEqual([])
    await store.select(await store.load(), 'hi', 'take.wav')
    expect((await store.load()).choices).toHaveLength(1)
  })
  it('retains a selection made before marks existed after applying it', async () => {
    await store.init(fixture)
    await store.select(await store.load(), 'hi', 'take.wav')
    const old = await store.read('.aniwaffle/selection.json')
    await store.write('.aniwaffle/selection.json', { ...old, marks: undefined })
    const plan = await changeFiles(store, false)
    await changeFiles(store, false, plan.confirm)
    const after = await store.load()
    expect(after.choices).toEqual([])
    expect(after.lines[0].used).toEqual(['take.wav'])
  })
  it('inherits by named voice role only and keeps project overrides, artwork and approved audio across recasts', async () => {
    await writeFile(join(dir, 'mio.png'), 'mio')
    await store.init({
      version: 1,
      cast: [{ role: 'Mio', portrait: 'mio.png' }],
      lines: [
        ...fixture.lines,
        line,
        { ...line, id: 'solo', voiceId: 'unique' },
        { ...line, id: 'ambience', kind: 'music', path: 'hi.wav' },
        { ...line, id: 'aside', role: '' },
      ],
    })
    await store.select(await store.load(), 'hi', 'take.wav')
    const before = await store.load()
    const request = { revision: before.revision, role: 'Mio', voiceId: 'a', label: 'Warm' }
    expect(await command('cast', request)).toMatchObject({
      code: 0,
      data: { cast: [{ role: 'Mio', voiceId: 'a', label: 'Warm', portrait: 'mio.png' }] },
    })
    expect((await command('cast', request)).code).toBe(5)
    const state = await cli('list')
    expect(state.lines.map((l: { effectiveVoiceId: string }) => l.effectiveVoiceId)).toEqual([
      'a',
      '',
      'a',
      'unique',
      '',
    ])
    expect(state.choices).toEqual(before.choices)
    expect(state.lines[0].takes).toEqual(before.lines[0].takes)
    expect((await command('cast', { ...request, role: 'Missing', revision: state.revision })).code).toBe(2)
    const { revision } = await store.edit(state.revision, [{ id: 'solo', voiceId: '' }])
    expect((await cli('list', '-f', 'id=solo')).lines[0].effectiveVoiceId).toBe('a')
    expect((await command('cast', { role: 'Mio', voiceId: null, revision })).code).toBe(0)
    const after = await cli('list')
    expect(after.cast).toEqual([{ role: 'Mio', portrait: 'mio.png', used: [{ id: 'a', label: 'Warm' }] }])
    expect(after.choices).toEqual(before.choices)
    expect(after.lines[2].effectiveVoiceId).toBe('')
  })
  it('auditions with consent, reuses exactly one file and needs a separate choice', async () => {
    await store.init({ version: 1, cast: [{ role: 'Mio', voiceId: 'a' }], lines: [line] })
    const backend = api(),
      state = await store.load()
    const input = { id: line.id, audition: true }
    await expect(generate(backend, store, state, input)).rejects.toThrow('credits')
    await expect(generate(backend, store, state, { ...input, voiceId: 'local:rain', confirm: true })).rejects.toThrow(
      'Local sample',
    )
    expect(backend.run).not.toHaveBeenCalled()
    const { take, revision } = await generate(backend, store, state, { ...input, confirm: true })
    expect(backend.run.mock.calls[0][1]).toMatchObject({ voiceId: 'a', text: line.text })
    expect((await store.load()).lines[0]).toMatchObject({ auditions: [take], takes: [] })
    expect((await command('choose', { revision, id: line.id, take: take.path })).code).toBe(2)
    const keep = { revision, id: line.id, path: take.path }
    expect((await command('keep', { ...keep, revision: state.revision })).code).toBe(5)
    expect((await command('keep', keep)).code).toBe(0)
    const ready = await store.load()
    expect(ready.lines[0].takes).toEqual([take])
    expect(ready.choices).toEqual([])
    expect((await command('keep', { ...keep, revision: ready.revision })).code).toBe(2)
    await store.select(ready, line.id, take.path)
    expect((await store.load()).choices[0]).toMatchObject({ take: take.path, originalSha256: null })
    expect(await store.bytes(take.path)).toEqual(wav())
    expect(backend.run).toHaveBeenCalledTimes(1)
  })
  it('preserves audition scripts on edits and rejects old samples, duplicate roles and unsafe portraits', async () => {
    for (const cast of [
      [{ role: 'Mio' }, { role: ' Mio ' }],
      [{ role: 'Mio', portrait: '../other.png' }],
      [{ role: 'Mio', portrait: 'hi.wav' }],
    ]) {
      await expect(store.init({ version: 1, cast, lines: [line] })).rejects.toThrow()
    }
    const { revision } = await store.init({
      version: 1,
      lines: [{ ...line, auditions: [{ path: 'take.wav', voiceId: 'a' }] }],
    })
    const updated = await store.edit(revision, [{ id: line.id, text: 'Rewritten' }])
    expect((await store.load()).lines[0]).toMatchObject({ originalText: 'Welcome', auditions: [{ text: 'Welcome' }] })
    expect((await command('keep', { revision: updated.revision, id: line.id, path: 'take.wav' })).code).toBe(2)
  })
  it('binds a Voice Design preview only to its original role when the workspace voice is ready', async () => {
    await store.init({ version: 1, lines: [line, { ...line, role: 'Yui', id: 'end' }] })
    const backend = api()
    const { take, revision } = await generate(backend, store, await store.load(), {
      id: line.id,
      draftId: 'vd_demo',
      audition: true,
      confirm: true,
    })
    const request = {
      revision,
      role: 'Mio',
      voiceId: 'saved',
      label: 'Studio',
      preview: { id: line.id, path: take.path },
    }
    await expect(store.castVoice({ ...request, role: 'Yui' })).rejects.toThrow('Unknown design')
    expect((await command('cast', request)).code).toBe(0)
    const state = await store.load()
    expect(state.lines[0].auditions).toEqual([{ ...take, voiceId: 'saved', label: 'Studio' }])
    expect(state.choices).toEqual([])
    expect((await cli('batch', '-f', 'role=Mio')).lines).toEqual([])
    expect(backend.run).toHaveBeenCalledTimes(1)
  })
  it('previews only untouched lines, checks each paid step and never enqueues another role', async () => {
    await store.init({
      version: 1,
      cast: [{ role: 'Mio', voiceId: 'a' }],
      lines: [
        ...fixture.lines,
        line,
        { ...line, id: 'next' },
        { ...line, id: 'dub', takes: [{ path: 'hi.wav' }] },
        { ...line, id: 'sample', auditions: [{ voiceId: 'a', path: 'bye.wav' }] },
        { ...line, id: 'override', voiceId: 'a' },
        { ...line, id: 'edit' },
        { ...line, id: 'other', role: 'Nana' },
      ],
    })
    await store.edit((await store.load()).revision, [{ id: 'edit', text: 'New' }])
    const plan = await cli('batch', '-f', 'role=Mio')
    expect(plan.lines.map((l: { id: string }) => l.id)).toEqual(['intro', 'next'])
    const backend = api(),
      state = await store.load()
    const input = { ...plan.lines[0], batchRole: 'Mio', voiceId: plan.voiceId, confirm: true }
    for (const patch of [
      { voiceId: 'b' },
      { id: 'sample' },
      { id: 'other' },
      { text: 'changed' },
      { id: 'override' },
      { id: 'edit' },
      { audition: true },
      { draftId: 'draft' },
    ]) {
      await expect(generate(backend, store, state, { ...input, ...patch })).rejects.toThrow('Batch changed')
    }
    const { revision } = await generate(backend, store, state, input)
    const updated = await store.load()
    expect(updated.revision).toBe(revision)
    await expect(generate(backend, store, updated, input)).rejects.toThrow('Batch changed')
    expect((await cli('batch', '-f', 'role=Mio')).lines).toEqual([plan.lines[1]])
    await store.castVoice({ revision, role: 'Mio', voiceId: 'local:original' })
    expect((await cli('batch', '-f', 'role=Mio')).lines).toEqual([])
    expect(backend.run).toHaveBeenCalledTimes(1)
  })
})

describe('before billing for a take', () => {
  const input = { id: 'hi', confirm: true, voiceId: 'mio' }
  it('does not call the platform if a previously loaded project is stale or the index is full', async () => {
    const run = vi.fn()
    const api = { apiOrigin: 'https://example.org', designSupported: false, run }
    const { revision } = await store.init(fixture)
    const state = await store.load()
    await store.edit(revision, [{ id: 'hi', text: 'Edited during submission' }])
    await expect(generate(api, store, state, input)).rejects.toMatchObject({ code: 'studio_revision_conflict' })
    const full = Array.from({ length: 10000 }, () => ({ id: 'archived', original: null, path: 'bye.wav' }))
    await store.write('.aniwaffle/takes/index.json', { version: 1, takes: full })
    await expect(generate(api, store, await store.load(), input)).rejects.toThrow('generated takes')
    expect(run).not.toHaveBeenCalled()
  })
  it('checks serialized index size including the proposed transcript before sending speech', async () => {
    await store.init(fixture)
    const path = '.aniwaffle/takes/index.json'
    const row = { id: 'archived', original: null, path: 'old.wav', text: '' }
    const index = { version: 1, takes: [row] }
    const free = 16 * 1024 * 1024 - Buffer.byteLength(JSON.stringify(index, null, 2) + '\n')
    row.text = 'x'.repeat(free - 128)
    await store.write(path, index)
    const run = vi.fn()
    await expect(
      generate({ apiOrigin: 'https://example.org', designSupported: false, run }, store, await store.load(), {
        ...input,
        text: 'y'.repeat(1024),
      }),
    ).rejects.toThrow('Too much project data')
    expect(run).not.toHaveBeenCalled()
  })
  it.each(['hi', 'bye'])(
    'excludes concurrent generation for %s across processes without blocking reads',
    async (id) => {
      await store.init(fixture)
      const state = await store.load()
      const concurrent = await StudioProject.open(dir)
      const run = vi.fn(async (_cmd: string, _fields: unknown, output?: string) => {
        await expect(
          generate(
            { apiOrigin: 'https://example.org', designSupported: false, run: vi.fn() },
            concurrent,
            await concurrent.load(),
            { ...input, id, text: 'Concurrent take' },
          ),
        ).rejects.toMatchObject({ code: 'studio_busy', retryable: false })
        await writeFile(output!, wav())
        return {}
      })
      const api = { apiOrigin: 'https://example.org', designSupported: false, run }
      await generate(api, store, state, input)
      expect(run).toHaveBeenCalledTimes(1)
      await expect(generate(api, concurrent, state, input)).rejects.toMatchObject({ code: 'studio_revision_conflict' })
      expect((await store.load()).lines[0].takes).toHaveLength(2)
    },
  )
})

describe('sign-in on the local machine', () => {
  async function start(...args: string[]) {
    const { url, pid } = await cli('start', '--no-open', ...args)
    const { origin, hash } = new URL(url)
    const headers = { origin, authorization: 'Bearer ' + hash.slice(1), 'content-type': 'application/json' }
    const post = (action: string, workspace?: string, override = {}) =>
      fetch(origin + '/api/account', {
        method: 'POST',
        headers: { ...headers, ...override },
        body: JSON.stringify({ action, workspace }),
      })
    return {
      post,
      pid,
      send: (route: string, data: object) =>
        fetch(origin + '/api/' + route, { method: 'POST', headers, body: JSON.stringify(data) }),
      get: (path: string) => fetch(origin + '/api/' + path, { headers }),
    }
  }
  it('checks first, signs in only on request and activates the chosen workspace in-place', async () => {
    const { revision } = await store.init(fixture)
    expect(await cli('account')).toEqual({ state: 'missing' })
    await mockAccount()
    expect(await cli('account')).toEqual({ state: 'signedOut' })
    const { pid, post, get, send } = await start()
    try {
      const state = await (await get('state')).json()
      expect(state).toEqual({ connection: 0, promptLogin: true, origin: null })
      for (const route of ['handoff', 'portrait', 'visual', 'audio?id=hi']) expect((await get(route)).status).toBe(403)
      for (const route of ['script', 'select', 'stop-round', 'voices', 'round', 'generate', 'design', 'playtest'])
        expect((await send(route, { revision, id: 'hi', text: 'Blocked' })).status).toBe(403)
      expect((await store.load()).revision).toBe(revision)
      expect((await post('install', undefined, { authorization: '' })).status).toBe(401)
      expect((await post('login', undefined, { origin: 'https://foreign.example' })).status).toBe(403)
      expect(await (await post('check')).json()).toEqual({ state: 'signedOut' })
      expect(await readFile(join(dir, 'calls'), 'utf8')).not.toContain('login')
      expect(await (await post('login')).json()).toEqual({
        state: 'workspace',
        origin: 'https://speech.example',
        workspaces: [
          { id: 'a', name: 'A' },
          { id: 'b', name: 'B' },
        ],
      })
      expect(await (await get('state?revision=' + revision + '&connection=0')).json()).toEqual(state)
      expect(await (await post('choose', 'other')).json()).toEqual({ state: 'error' })
      expect(await (await post('choose', 'b')).json()).toEqual({
        state: 'ready',
        workspace: 'b',
        origin: 'https://speech.example',
      })
      expect(await cli('status')).toMatchObject({ pid, workspace: 'b', promptLogin: false })
      const stale = { connection: state.connection, revision, confirm: true }
      expect((await send('round', { ...stale, mode: 'takes', requestId: 'request' })).status).toBe(409)
      expect((await send('generate', stale)).status).toBe(409)
      expect((await send('generate', { ...stale, batchRole: 'Mio' })).status).toBe(409)
      expect((await send('design', { ...stale, action: 'design' })).status).toBe(409)
      const ready = await (await get('state?revision=' + revision + '&connection=0')).json()
      expect(ready).toMatchObject({
        revision,
        connection: 1,
        promptLogin: false,
        workspace: 'b',
        workspaceName: 'B',
      })
      expect(JSON.stringify(ready)).not.toContain('hidden-test-token')
      expect((await get('state?revision=' + revision + '&connection=1')).status).toBe(204)
      expect(await cli('account', '--org', 'a')).toEqual({
        state: 'ready',
        workspace: 'a',
        origin: 'https://speech.example',
      })
      expect(await cli('account')).toMatchObject({ state: 'workspace' })
    } finally {
      await cli('stop')
    }
  }, 15000)
  it('rejects offline editor sessions and refuses to reopen an ungated server', async () => {
    for (const command of ['start', 'serve'])
      expect(await call([command, '--offline', '--no-open'])).toMatchObject({ code: 2 })
    const server = await serveStudio(store)
    try {
      const config = join(dir, '.aniwaffle-voice-studio')
      await mkdir(config)
      await writeFile(join(config, sha(store.root) + '.session'), server.url)
      expect(await call(['start', '--no-open'])).toMatchObject({
        error: { message: expect.stringContaining('previous version') },
      })
    } finally {
      await server.close()
    }
  })
  it('never relays a failed login response or opens a project after failure', async () => {
    await mockAccount()
    env.MOCK_FAILURE = '1'
    const { get, post } = await start()
    try {
      await expect(stat(join(dir, 'calls'))).rejects.toMatchObject({ code: 'ENOENT' })
      expect(await (await post('login')).json()).toEqual({ state: 'error' })
      expect(await (await get('state')).json()).toEqual({ promptLogin: true, origin: null, connection: 0 })
      expect((await cli('status')).origin).toBeNull()
    } finally {
      await cli('stop')
    }
  })
  it.each(['unauthorized', 'invalid_login', 'not_logged_in'])('locks the editor again after %s', async (code) => {
    await mockAccount()
    await writeFile(join(dir, 'signed-in'), 'ok')
    env.MOCK_REJECT_VOICES = code
    const { get, send } = await start('--online', '--org', 'b')
    try {
      const { revision } = await (await get('state')).json()
      expect(revision).toBeTruthy()
      const denied = await send('voices', {})
      expect(denied.ok).toBe(false)
      expect(await denied.text()).not.toContain('hidden-test-token')
      expect(await (await get('state?revision=' + revision + '&connection=0')).json()).toEqual({
        promptLogin: true,
        origin: null,
        connection: 1,
      })
      expect((await get('audio?id=hi')).status).toBe(403)
      expect((await send('script', { revision, id: 'hi', text: 'Blocked' })).status).toBe(403)
    } finally {
      await cli('stop')
    }
  })
})

describe('dialogue-only projects', () => {
  it('filters explicit kinds, sound events and non-dialogue paths before resolving media', async () => {
    const entries = [
      { id: 'a', kind: 'speech', path: 'hi.wav' },
      { id: 'b', kind: 'narration' },
      { kind: 'SFX', path: '../bad.wav' },
      { kind: 'music' },
      { type: 'sound_effect' },
      { type: 'bgm' },
      { type: 'background_music' },
      { type: 'foley' },
      { type: 'sound_fx' },
      { kind: 'unknown' },
      { path: 'music/foo.ogg' },
    ].map((row) => ({ ...row, text: 'Hello' }))
    await writeFile(join(dir, 'story.json'), JSON.stringify(entries))
    const { plan, warnings } = await cli('map', '-f', 'file=story.json')
    expect(plan.lines).toMatchObject([
      { id: 'a', path: 'hi.wav', kind: 'voice' },
      { id: 'b', path: null, kind: 'voice' },
    ])
    expect(warnings).toHaveLength(9)
  })
  it('preserves historical choices while excluding non-dialogue from playback, handoff and apply', async () => {
    await writeFile(join(dir, 'music-take.wav'), 'music')
    await store.init({
      ...fixture,
      lines: [fixture.lines[0], { ...fixture.lines[1], takes: [{ path: 'music-take.wav', label: 'Old' }] }],
    })
    await store.select(await store.load(), 'bye', 'music-take.wav')
    await store.edit((await store.load()).revision, [{ id: 'bye', kind: 'music' }])
    const { revision } = await cli('list')
    expect(await cli('choose', '--input', JSON.stringify({ id: 'hi', take: 'take.wav', revision }))).toMatchObject({
      choices: [{ id: 'hi' }],
    })
    const state = await cli('list')
    expect(state).toMatchObject({ total: 1, lines: [{ id: 'hi' }], choices: [{ id: 'hi' }] })
    expect(await cli('check')).toMatchObject({ lines: 1, selected: 1 })
    const server = await serveStudio(store)
    try {
      const { origin, hash } = new URL(server.url)
      const get = (path: string) =>
        fetch(origin + '/api/' + path, { headers: { authorization: 'Bearer ' + hash.slice(1) } })
      expect(await (await get('state')).json()).toMatchObject({ lines: [{ id: 'hi' }], choices: [{ id: 'hi' }] })
      expect((await get('audio?id=bye')).status).toBe(404)
    } finally {
      await server.close()
    }
    await requestAgent(store, state.revision, 'apply-preview')
    expect(await cli('wait')).toMatchObject({ choices: [{ id: 'hi' }] })
    const preview = await changeFiles(store, false)
    expect(preview.files).toMatchObject([{ path: 'hi.wav' }])
    await changeFiles(store, false, preview.confirm)
    expect((await store.load()).choices).toMatchObject([{ id: 'bye' }])
    expect(await readFile(join(dir, 'bye.wav'), 'utf8')).toBe('sound of bye.wav')
  })
  it('guards audio shared with a hidden event', async () => {
    await store.init({ ...fixture, lines: [fixture.lines[0], { id: 'event', kind: 'sfx', path: 'hi.wav' }] })
    await store.select(await store.load(), 'hi', 'take.wav')
    await expect(changeFiles(store, false)).rejects.toThrow('Shared audio')
  })
})
