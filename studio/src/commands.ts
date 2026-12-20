import { runRound } from './rounds'
import { dialogueOnly } from './dialogue'
import { StudioAccount, type AccountOptions } from './bridge'
import { batchLines, voiceFor } from './casting'
import { loadGame, waitForAgent, reply } from './handoff'
import { fork } from 'node:child_process'
import { readFile, mkdir, writeFile, rm } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { StudioError } from './error'
import { discover, mapScript } from './discovery'
import { renpy } from './renpy'
import { importFile } from './import'
import { changeFiles } from './changes'
import { assertRevision, check, sceneReview, sha, str, StudioProject } from './project'
import { serveStudio } from './server'
import { generate, type StudioApi } from './speech'

const inputs: Record<string, string[]> = {
  doctor: [],
  wait: ['timeout'],
  reply: ['id', 'revision', 'message'],
  renpy: [],
  discover: [],
  map: ['file', 'fields', 'rows', 'mode', 'translations'],
  serve: [],
  start: [],
  status: [],
  stop: [],
  account: [],
  scan: [],
  check: [],
  init: ['version', 'mode', 'project', 'cast', 'lines', 'sourceLanguage'],
  language: ['language', 'revision'],
  cast: ['revision', 'role', 'voiceId', 'label', 'preview'],
  keep: ['revision', 'id', 'path'],
  favorite: ['id', 'take', 'role', 'voice', 'enabled', 'revision'],
  round: ['id', 'voices', 'voice', 'mode', 'count', 'vary', 'confirm', 'revision'],
  batch: ['role'],
  edit: ['revision', 'changes'],
  list: ['id', 'query', 'offset', 'limit'],
  choose: ['id', 'take', 'revision'],
  import: ['revision', 'id', 'file', 'label', 'text'],
  generate: ['id', 'label', 'audition', 'batchRole', 'text', 'voiceId', 'draftId', 'confirm', 'revision'],
  apply: ['confirm'],
  undo: ['confirm'],
}
export const studioCommands = Object.keys(inputs)

interface Options {
  dir?: string
  config: string
  env: NodeJS.ProcessEnv
  playtest?: boolean
  account: AccountOptions
  api?: StudioApi
  json: boolean
  open?: (url: string) => void
  log: (s: string) => void
}

async function session(file: string, stop = false) {
  const url = await readFile(file, 'utf8').catch((e) => {
    if (e.code !== 'ENOENT') throw e
    return null
  })
  if (!url || !/^http:\/\/127\.0\.0\.1:\d+\/#\w{64}$/.test(url)) return null
  const { origin, hash } = new URL(url)
  const response = await fetch(origin + (stop ? '/api/stop' : '/api/session'), {
    method: stop ? 'POST' : 'GET',
    headers: { Authorization: 'Bearer ' + hash.slice(1), Origin: origin, 'Content-Type': 'application/json' },
    redirect: 'error',
    signal: AbortSignal.timeout(2000),
  }).catch(() => null)
  if (!response || response.status === 401 || response.status === 404) return null
  if (!response.ok) throw new Error('Studio is busy. Finish the current operation first.')
  return {
    ...((await response.json()) as {
      pid: number
      requiresLogin?: boolean
      origin: string | null
      workspace?: string
      playtest?: boolean
    }),
    url,
  }
}

// A coding agent must be able to continue the same conversation after opening
// the page. Detach only after the child has bound its port and reported readiness.
async function background(root: string, options: Options) {
  const { api, account } = options
  const origin = api?.apiOrigin || account.origin,
    org = api?.organizationId || account.org
  const args = [
    'serve',
    '--dir',
    root,
    '--json',
    '--no-open',
    ...(options.playtest ? ['--playtest'] : []),
    ...(api ? ['--online'] : []),
    ...(origin ? ['--origin', origin] : []),
    ...(org ? ['--org', org] : []),
  ]
  const child = fork(fileURLToPath(import.meta.url), args, {
    env: options.env,
    detached: true,
    execArgv: [],
    stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
  })
  return new Promise<{ url: string; pid: number }>((ok, fail) => {
    const timeout = setTimeout(() => {
      child.kill()
      fail(new Error('Studio startup timed out.'))
    }, 30000)
    const failed = (e: Error) => {
      clearTimeout(timeout)
      fail(e)
    }
    child.once('error', failed)
    child.once('exit', () =>
      failed(new Error('Studio could not start. Run studio.mjs serve in the foreground for details.')),
    )
    child.once('message', (m: { url: string; pid: number }) => {
      clearTimeout(timeout)
      child.disconnect()
      child.unref()
      ok(m)
    })
  })
}

async function run(command: string, body: Record<string, unknown>, opts: Options) {
  check(
    Object.keys(body).every((k) => inputs[command]!.includes(k)),
    'Unknown input for ' + command,
  )
  const store = await StudioProject.open(opts.dir)
  const file = join(opts.config, sha(store.root) + '.session')
  if (command === 'status' || command === 'stop') {
    const active = await session(file, command === 'stop')
    return command === 'stop' ? { stopped: !!active } : active ? { running: true, ...active } : { running: false }
  }
  if (command === 'serve' || command === 'start') {
    const existing = await session(file)
    if (existing) {
      check(
        existing.requiresLogin === true,
        'A previous version of Studio is running. Save open edits, then run studio.mjs stop for this game and start again.',
      )
      check(
        !!existing.playtest === !!opts.playtest &&
          (!opts.api || (existing.origin === opts.api.apiOrigin && existing.workspace === opts.api.organizationId)) &&
          (!opts.account.org || existing.workspace === opts.account.org) &&
          (!opts.account.origin || existing.origin === opts.account.origin),
        'Studio is already open with different connection settings. Run studio.mjs stop before switching.',
      )
      opts.open?.(existing.url)
      return { ...existing, running: true, reused: true, sceneReview: sceneReview(await store.load()) }
    }
    if (command === 'start') {
      const initial = await store.load()
      if (opts.playtest) await loadGame(store)
      const active = await background(store.root, opts)
      opts.open?.(active.url)
      return { ...active, running: true, reused: false, sceneReview: sceneReview(initial) }
    }
    const server = await serveStudio(
      store,
      opts.api,
      opts.config,
      opts.playtest,
      new StudioAccount(opts.account, opts.api),
    )
    let stop: () => void
    const signal = new Promise<void>((done) => {
      stop = done
    })
    process.once('SIGINT', stop!)
    process.once('SIGTERM', stop!)
    try {
      await mkdir(dirname(file), { mode: 0o700, recursive: true })
      await rm(file, { force: true })
      await writeFile(file, server.url, { mode: 0o600, flag: 'wx' })
      const data = { url: server.url, pid: process.pid }
      opts.log(
        opts.json
          ? JSON.stringify({ ok: true, event: 'studio_serving', data })
          : 'Aniwaffle Game Dubbing Studio · ' + server.url + '\nPress Ctrl-C to stop.',
      )
      process.send?.(data)
      opts.open?.(server.url)
      await Promise.race([signal, server.stopped])
    } finally {
      process.off('SIGINT', stop!)
      process.off('SIGTERM', stop!)
      await server.close()
      if ((await readFile(file, 'utf8').catch(() => null)) === server.url) await rm(file, { force: true })
    }
    return { stopped: true }
  }
  if (command === 'apply' || command === 'undo') {
    const work = () => changeFiles(store, command === 'undo', body.confirm)
    return body.confirm === undefined ? work() : store.mutate(work)
  }
  if (command === 'wait') return waitForAgent(store, body.timeout)
  if (command === 'reply') return reply(store, body)
  if (command === 'init') return store.init(body)
  if (command === 'cast') return store.castVoice(body)
  if (command === 'language') return store.setLanguage(body.revision, body.language)
  if (command === 'edit') return store.edit(body.revision, body.changes)
  if (command === 'discover') return discover(store)
  if (command === 'map') return mapScript(store, body)
  if (command === 'renpy') return renpy(store)
  if (command === 'scan') return store.inventory()
  const state = dialogueOnly(await store.load())
  if (command === 'favorite') return store.favorite(body)
  if (command === 'round') return runRound(opts.api, store, state, body)
  if (command === 'keep') return store.keepAudition(state, body)
  if (command === 'batch') {
    const role = str(body.role, 'role', 256).trim()
    check(
      state.lines.some((l) => l.kind === 'voice' && l.role.trim() === role),
      'Unknown voice role.',
    )
    const lines = batchLines(state, role).map(({ id, text }) => ({ id, text }))
    return { role, revision: state.revision, voiceId: state.cast.find((m) => m.role === role)?.voiceId ?? null, lines }
  }
  if (command === 'check') return store.validate(state)
  if (command === 'list') {
    const q = str(body.query, 'query', 256, true).toLowerCase()
    const offset = body.offset ?? 0,
      limit = body.limit ?? 100
    check(
      typeof offset === 'number' &&
        Number.isSafeInteger(offset) &&
        offset >= 0 &&
        typeof limit === 'number' &&
        Number.isSafeInteger(limit) &&
        limit > 0 &&
        limit <= 500,
      'Use offset >= 0 and limit 1–500.',
    )
    const rows = state.lines.filter(
      (l) =>
        (body.id === undefined || l.id === body.id) &&
        [l.id, l.path, l.role, l.scene, l.text, l.source].join(' ').toLowerCase().includes(q),
    )
    return {
      ...state,
      total: rows.length,
      lines: rows.slice(offset, offset + limit).map((l) => ({ ...l, effectiveVoiceId: voiceFor(state, l) })),
      nextOffset: rows.length > offset + limit ? offset + limit : null,
    }
  }
  if (command === 'import') return importFile(store, state, body)
  assertRevision(state, body.revision)
  if (command === 'choose') {
    await store.select(state, str(body.id, 'id', 1024), body.take === null ? null : str(body.take, 'take', 1024))
    const latest = dialogueOnly(await store.load())
    return { revision: latest.revision, choices: latest.choices }
  }
  check(command === 'generate' && opts.api, 'Run aniwaffle login to generate speech.')
  return generate(opts.api, store, state, body)
}

export async function runStudio(command: string, body: Record<string, unknown>, opts: Options) {
  try {
    return await run(command, body, opts)
  } catch (error) {
    if (error instanceof StudioError) throw error
    throw new StudioError({
      code: 'studio_error',
      message: error instanceof Error ? error.message : 'Studio failed.',
      status: 400,
      retryable: false,
    })
  }
}
