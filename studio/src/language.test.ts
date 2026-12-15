import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { auditionFor, voiceFor } from './casting'
import { changeFiles } from './changes'
import { runCli } from './cli'
import { StudioProject } from './project'

let dir: string
let store: StudioProject
const id = 'greeting'
const role = 'Mio'
const translations = { ja: 'はい', zh: 'OK', en: 'OK', fr: 'Oui' }

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'studio languages '))
  store = await StudioProject.open(dir)
  for (const file of ['original.wav', 'ja.wav', 'zh.wav', 'en.wav', 'mio.png'])
    await writeFile(join(dir, file), 'bytes of ' + file)
  await store.init({
    version: 1,
    cast: [{ role, portrait: 'mio.png', voiceId: 'source' }],
    lines: [
      { id, role, path: 'original.wav', text: 'はい', translations, takes: [{ path: 'ja.wav' }] },
      { id: 'other', role, path: null, text: 'またね' },
    ],
  })
})

afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

async function switchTo(language: string) {
  const result = await store.setLanguage((await store.load()).revision, language)
  const state = await (await StudioProject.open(dir)).load()
  expect(state).toMatchObject({ language, revision: result.revision })
  return state
}

it('preserves source dialogue and portraits while editing scripts, defaults and overrides per language', async () => {
  const source = await store.load()
  expect(source).toMatchObject({
    language: 'ja',
    sourceLanguage: 'ja',
    languages: expect.arrayContaining(['ja', 'en', 'zh', 'fr']),
  })
  const zh = await switchTo('zh')
  expect(zh.lines.map((line) => line.text)).toEqual(['OK', ''])
  expect(voiceFor(zh, zh.lines[0])).toBe('')
  const first = await store.castVoice({ role, revision: zh.revision, voiceId: 'first' })
  const next = await store.castVoice({ role, revision: first.revision, voiceId: 'second' })
  const starred = await store.favorite({ role, revision: next.revision, voice: { id: 'third' }, enabled: true })
  await store.edit(starred.revision, [
    { id, text: '好', voiceId: 'override' },
    { id: 'other', text: '再见' },
  ])
  const fr = await switchTo('fr')
  expect(fr.lines[0].text).toBe('Oui')
  expect(fr.cast[0].favorites).toBeUndefined()
  expect(fr.cast[0].used).toBeUndefined()
  expect(voiceFor(fr, fr.lines[0])).toBe('')
  const ja = await switchTo('ja')
  expect(ja.lines).toEqual(source.lines)
  expect(ja.cast).toEqual(source.cast)
  const restored = await switchTo('zh')
  expect(restored.lines[0]).toMatchObject({ text: '好', originalText: 'OK', translations, path: 'original.wav' })
  expect(restored.lines[1].text).toBe('再见')
  expect(restored.cast[0]).toMatchObject({ portrait: 'mio.png', favorites: [{ id: 'third' }], used: [{ id: 'first' }] })
  expect(voiceFor(restored, restored.lines[0])).toBe('override')
  expect(voiceFor(restored, restored.lines[1])).toBe('second')
})

it('tracks translation updates until the words are edited, without relabeling recordings', async () => {
  const en = await switchTo('en')
  const first = await store.edit(en.revision, [{ id, voiceId: 'override', take: { path: 'en.wav' } }])
  const second = await store.edit(first.revision, [{ id, translations: { ...translations, en: 'All right' } }])
  expect((await store.load()).lines[0]).toMatchObject({
    text: 'All right',
    voiceId: 'override',
    takes: [{ text: 'OK' }],
  })
  const third = await store.edit(second.revision, [{ id, text: 'Fine' }])
  await store.edit(third.revision, [{ id, translations: { ...translations, en: 'Okay then' } }])
  expect((await store.load()).lines[0]).toMatchObject({
    text: 'Fine',
    originalText: 'All right',
    takes: [{ text: 'OK' }],
  })
})

it('separates auditions, rounds, takes, stars and choices for the same words and voice', async () => {
  await store.select(await store.load(), id, 'ja.wav')
  for (const language of ['en', 'zh']) {
    const state = await switchTo(language)
    const line = state.lines[0]
    expect(state.choices).toEqual([])
    expect(line.takes).toEqual([])
    expect(auditionFor(line, 'same')).toBeUndefined()
    const path = language + '.wav'
    const take = { path, text: 'OK', label: 'Sample', voiceId: 'same' }
    const revision = await store.saveTake(line, take, state.revision, true, {
      key: language,
      mode: 'voices',
      paths: [path],
      requested: 3,
    })
    const kept = await store.keepAudition(await store.load(), { revision, id, path })
    await store.favorite({ revision: kept.revision, id, take: path, enabled: true })
    await store.select(await store.load(), id, path)
  }
  for (const language of ['ja', 'en', 'zh']) {
    const { choices, lines } = await switchTo(language)
    const path = language + '.wav'
    expect(choices).toMatchObject([{ id, take: path }])
    expect(lines[0].takes.map((t) => t.path)).toEqual([path])
    expect(lines[0].used).toEqual([path])
    if (language === 'ja') {
      expect(lines[0].auditions).toEqual([])
      expect(lines[0].favorites).toEqual([])
    } else {
      expect(lines[0]).toMatchObject({
        auditions: [{ path }],
        rounds: [{ key: language, paths: [path] }],
        favorites: [path],
      })
    }
  }
})

it('rejects stale switches and late edits or recordings even when both translations are identical', async () => {
  const en = await switchTo('en')
  const zh = await switchTo('zh')
  expect(zh.revision).not.toBe(en.revision)
  const conflict = { code: 'studio_revision_conflict' }
  await expect(store.setLanguage(en.revision, 'ja')).rejects.toMatchObject(conflict)
  await expect(store.edit(en.revision, [{ id, text: 'Late' }])).rejects.toMatchObject(conflict)
  const take = { path: 'en.wav', text: 'OK', label: 'Late' }
  await expect(store.saveTake(en.lines[0], take, en.revision)).rejects.toMatchObject(conflict)
  await expect(store.setLanguage(zh.revision, 'unknown')).rejects.toThrow()
  expect(await store.load()).toEqual(zh)
})

it('uses updated translations for unedited scripts and keeps intentional rewrites', async () => {
  const zh = await switchTo('zh')
  await store.edit(zh.revision, [{ id: 'other', text: '再见' }])
  const ja = await switchTo('ja')
  await store.edit(ja.revision, [
    { id, translations: { ...translations, zh: '好' } },
    { id: 'other', translations: { ja: 'またね', zh: '拜拜' } },
  ])
  expect((await switchTo('zh')).lines.map((line) => line.text)).toEqual(['好', '再见'])
})

it.each(['apply', 'undo'])('protects takes in inactive languages during %s', async (action) => {
  await store.select(await store.load(), id, 'ja.wav')
  if (action === 'undo') {
    const preview = await changeFiles(store, false)
    await changeFiles(store, false, preview.confirm)
  }
  const en = await switchTo('en')
  await store.edit(en.revision, [{ id: 'other', take: { path: 'original.wav' } }])
  await switchTo('ja')
  await expect(changeFiles(store, action === 'undo')).rejects.toThrow('Shared audio')
})

it('protects source auditions in the recording index while applying another language', async () => {
  const source = await store.load()
  const audition = { path: 'original.wav', label: 'Sample', text: source.lines[1].text }
  await store.saveTake(source.lines[1], audition, source.revision, true)
  const zh = await switchTo('zh')
  await store.edit(zh.revision, [{ id, take: { path: 'zh.wav' } }])
  await store.select(await store.load(), id, 'zh.wav')
  await expect(changeFiles(store, false)).rejects.toThrow('Shared audio')
})

async function cli(command: string, input: object = {}) {
  let result = ''
  const code = await runCli({
    argv: [command, '--dir', dir, '--json', '--input', JSON.stringify(input)],
    env: { HOME: dir, PATH: '' },
    writeOut: (line) => (result = line),
    writeErr: (line) => (result = line),
  })
  expect(code, result).toBe(0)
  return JSON.parse(result).data
}

it('previews, applies and undoes the active dub without clearing the source approval', async () => {
  await store.select(await store.load(), id, 'ja.wav')
  const source = await cli('list')
  const { revision } = await cli('language', { revision: source.revision, language: 'en' })
  const edited = await store.edit(revision, [{ id, take: { path: 'en.wav' } }])
  await cli('choose', { revision: edited.revision, id, take: 'en.wav' })
  const preview = await cli('apply')
  expect(preview).toMatchObject({ preview: true, files: [{ id, take: 'en.wav', script: 'OK', recorded: 'OK' }] })
  const original = () => store.bytes('original.wav').then((b) => b.toString())
  expect(await original()).toBe('bytes of original.wav')
  await switchTo('ja')
  await expect(changeFiles(store, false, preview.confirm)).rejects.toThrow('Plan changed')
  await switchTo('en')
  await cli('apply', { confirm: preview.confirm })
  expect(await original()).toBe('bytes of en.wav')
  expect((await cli('list')).choices).toEqual([])
  const undo = await cli('undo')
  expect(undo.preview).toBe(true)
  await cli('undo', { confirm: undo.confirm })
  expect(await original()).toBe('bytes of original.wav')
  expect((await switchTo('ja')).choices).toEqual(source.choices)
  expect((await switchTo('en')).lines[0].used).toEqual(['en.wav'])
})
