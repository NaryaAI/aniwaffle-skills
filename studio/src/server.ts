import { runRound } from './rounds'
import { dialogueOnly } from './dialogue'
import { loginRejected, type StudioAccount } from './bridge'
import type { LoginState } from './types'
import { loadGame, playtest, currentRequest, requestAgent } from './handoff'
import { randomBytes } from 'node:crypto'
import { readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { isTheme, type Theme } from './theme'
import { StudioError } from './error'
import { importTake, maxImportBytes } from './import'
import { catalog, design, generate, type StudioApi } from './speech'
import { check, contentType, visualType, record, sha, str, type StudioProject } from './project'

async function body(req: IncomingMessage, upload: boolean): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    check(size < 64000 + (upload ? maxImportBytes : 0), 'Request too large.')
    chunks.push(chunk)
  }
  if (upload) {
    const response = new Response(new Uint8Array(Buffer.concat(chunks)), {
      headers: { 'Content-Type': req.headers['content-type']! },
    })
    const form = await response.formData()
    const file = form.get('file')
    check(file && typeof file !== 'string', 'Choose an audio file.')
    return {
      id: form.get('id'),
      revision: form.get('revision'),
      text: form.get('text') ?? undefined,
      name: file.name,
      bytes: Buffer.from(await file.arrayBuffer()),
    }
  }
  return record(JSON.parse(Buffer.concat(chunks).toString('utf8')))
}
function send(res: ServerResponse, status: number, data: unknown, type = 'application/json') {
  res.writeHead(status, {
    'Content-Type': type,
    'Cache-Control': 'no-store',
    'Referrer-Policy': 'no-referrer',
    'X-Content-Type-Options': 'nosniff',
    'Cross-Origin-Resource-Policy': 'same-origin',
    'Content-Security-Policy':
      "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; frame-src 'self'; media-src blob:; img-src 'self' blob: data:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
  })
  res.end(type === 'application/json' ? JSON.stringify(data) : data)
}
const html = (theme: Theme) =>
  '<!doctype html><html data-view="file" data-theme="' +
  theme +
  '" lang="en"><head><meta name="color-scheme" content="light dark"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Aniwaffle Game Dubbing Studio</title><link rel="icon" href="data:,"><link rel="stylesheet" href="/studio.css"></head><body><div id="root"></div><script src="/studio.js"></script></body></html>'

// The loopback port changes on restart. Keep the preference in the local
// Studio config directory, independent of the game and the browser origin.
async function readTheme(config?: string): Promise<Theme> {
  const saved = config && (await readFile(join(config, 'theme'), 'utf8').catch(() => null))
  return isTheme(saved) ? saved : 'dark'
}
async function saveTheme(config: string, theme: Theme) {
  const tmp = join(config, 'theme.' + randomBytes(12).toString('hex'))
  await writeFile(tmp, theme, { mode: 0o600, flag: 'wx' })
  try {
    await rename(tmp, join(config, 'theme'))
  } finally {
    await rm(tmp, { force: true })
  }
}

export async function serveStudio(
  store: StudioProject,
  initialApi?: StudioApi,
  config?: string,
  enablePlaytest = false,
  account?: StudioAccount,
) {
  const game = enablePlaytest ? await loadGame(store) : null
  let pending: { path: string; html: string; timer: NodeJS.Timeout } | undefined
  const clear = () => {
    clearTimeout(pending?.timer)
    pending = undefined
  }
  const token = randomBytes(32).toString('hex')
  // A stop request can overtake the submission, including during the initial
  // disk refresh. Remember the ID even when the paid loop hasn't started yet.
  const cancelledRounds = new Set<string>()
  let busy = false
  let origin = ''
  // Only poll small control files. Rescanning a large asset tree requires an explicit refresh.
  let project = dialogueOnly(await store.load())
  let signatures = ''
  const refresh = async (force = false) => {
    const next = await store.signature(project)
    if (force || signatures !== next) {
      project = dialogueOnly(await store.load())
      signatures = next
    }
    return project
  }
  let stop: () => void
  const stopped = new Promise<void>((resolve) => {
    stop = resolve
  })
  async function handle(req: IncomingMessage, res: ServerResponse) {
    if ('http://' + req.headers.host !== origin) return send(res, 421, { error: 'Unknown host.' })
    if (req.headers.origin && req.headers.origin !== origin) return send(res, 403, { error: 'Wrong origin.' })
    const url = new URL(req.url ?? '/', origin)
    const path = url.pathname
    if (req.method === 'GET' && path === '/')
      return send(res, 200, html(await readTheme(config)), 'text/html; charset=utf-8')
    if (req.method === 'GET' && (path === '/studio.js' || path === '/studio.css')) {
      const script = path === '/studio.js'
      const file = script
        ? new URL('../assets/studio-ui.js', import.meta.url)
        : new URL('../assets/studio-ui.css', import.meta.url)
      return send(res, 200, await readFile(file), script ? 'text/javascript' : 'text/css')
    }
    if (req.method === 'GET' && !account?.prompt && pending && path === pending.path) {
      const snapshot = pending.html
      clear()
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
        'Referrer-Policy': 'no-referrer',
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy':
          "sandbox allow-scripts allow-pointer-lock; default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; media-src blob: data:; font-src data:; connect-src 'none'; frame-ancestors 'self'; base-uri 'none'; form-action 'none'",
      })
      return res.end(snapshot)
    }
    // The fragment stays out of requests, referrers and cross-port cookies.
    if (req.headers.authorization !== 'Bearer ' + token)
      return send(res, 401, { error: 'Open the private link from the CLI.' })
    const upload = path === '/api/import'
    const type = req.headers['content-type'] ?? ''
    if (
      req.method === 'POST' &&
      (req.headers.origin !== origin ||
        !(upload ? type.startsWith('multipart/form-data;') : type === 'application/json'))
    )
      return send(res, 403, { error: 'Expected a same-origin request.' })
    const currentApi = () => (account ? account.api : initialApi)
    if (req.method === 'GET' && path === '/api/session') {
      const api = currentApi()
      return send(res, 200, {
        pid: process.pid,
        accountSetup: true,
        requiresLogin: !!account,
        rounds: true,
        redub: true,
        promptLogin: account?.prompt ?? false,
        playtest: !!game,
        origin: api?.apiOrigin ?? null,
        workspace: api?.organizationId,
      })
    }
    if (req.method === 'POST' && path === '/api/theme' && config) {
      const { theme } = await body(req, false)
      check(isTheme(theme), 'Invalid theme.')
      await saveTheme(config, theme)
      return send(res, 200, { theme })
    }
    if (req.method === 'POST' && path === '/api/stop') {
      if (busy) return send(res, 409, { error: 'Studio is busy.' })
      send(res, 200, { stopped: true })
      account?.cancel()
      stop()
      return
    }
    if (req.method === 'POST' && path === '/api/account' && account) {
      const data = await body(req, false)
      const cancel = () => {
        if (!res.writableEnded) account.cancel()
      }
      res.once('close', cancel)
      try {
        return send(res, 200, await account.request(data.action, data.workspace))
      } finally {
        res.off('close', cancel)
      }
    }
    if (account?.prompt) {
      if (req.method === 'GET' && path === '/api/state')
        return send(res, 200, { promptLogin: true, origin: null, connection: account.version } satisfies LoginState)
      return send(res, 403, { error: 'Sign in to Aniwaffle and choose a workspace to open Studio.' })
    }
    if (req.method === 'GET') {
      const state = await refresh(url.searchParams.has('refresh'))
      if (req.method === 'GET' && path === '/api/handoff')
        return send(res, 200, await currentRequest(store, state.revision))
      if (req.method === 'GET' && path === '/api/state') {
        const api = currentApi()
        if (
          url.searchParams.get('revision') === state.revision &&
          Number(url.searchParams.get('connection')) === (account?.version ?? 0)
        )
          return send(res, 204, null)
        return send(res, 200, {
          ...state,
          connection: account?.version ?? 0,
          promptLogin: false,
          playtest: !!game,
          designSupported: api?.designSupported ?? false,
          origin: api?.apiOrigin ?? null,
          workspace: api?.organizationId,
          workspaceName: api?.workspaceName,
        })
      }
      if (req.method === 'GET' && path === '/api/portrait') {
        const file = state.cast.find((c) => c.role === url.searchParams.get('role'))?.portrait
        if (!file || file !== url.searchParams.get('path')) return send(res, 404, { error: 'Unknown portrait.' })
        return send(res, 200, await store.sceneBytes(file), visualType(file))
      }
      if (req.method === 'GET' && path === '/api/visual') {
        const visual = state.lines.find((line) => line.id === url.searchParams.get('id'))?.visual
        if (!visual || visual.path !== url.searchParams.get('path')) return send(res, 404, { error: 'Unknown scene.' })
        return send(res, 200, await store.sceneBytes(visual.path), visualType(visual.path))
      }
      if (req.method === 'GET' && path === '/api/audio') {
        const line = state.lines.find((l) => l.id === url.searchParams.get('id'))
        const take = url.searchParams.get('take')
        const file = take ? line && [...line.takes, ...line.auditions].find((t) => t.path === take)?.path : line?.path
        if (!file) return send(res, 404, { error: 'Unknown audio.' })
        const bytes = await store.bytes(file)
        res.setHeader('X-Audio-SHA256', sha(bytes))
        return send(res, 200, bytes, contentType(file))
      }
    }
    if (req.method !== 'POST') return send(res, 404, { error: 'Unknown route.' })
    const data = await body(req, upload)
    if (path === '/api/stop-round') {
      const id = str(data.requestId, 'request id', 64)
      if (!cancelledRounds.has(id)) {
        if (cancelledRounds.size >= 64) return send(res, 409, { error: 'Too many pending cancellations.' })
        cancelledRounds.add(id)
        setTimeout(() => cancelledRounds.delete(id), 5 * 60 * 1000).unref()
      }
      return send(res, 200, { ok: true })
    }
    // Reading the catalog on first connection must not block script or take edits.
    if (path === '/api/voices') {
      const api = currentApi()
      if (!api) return send(res, 403, { error: 'Sign in to Aniwaffle to load voices.' })
      const voices = await catalog(api)
      if (api !== currentApi()) return send(res, 409, { error: 'Workspace changed. Reload the catalog.' })
      return send(res, 200, voices)
    }
    if (busy) return send(res, 409, { error: 'Wait for the active operation.' })
    busy = true
    try {
      // Another writer may have committed while this request was uploading.
      const state = await refresh()
      if (data.revision !== state.revision)
        return send(res, 409, { error: 'Project changed. Refresh before continuing.' })
      if (path === '/api/script' || path === '/api/override')
        check(
          state.lines.some((l) => l.id === data.id),
          'Unknown dialogue line.',
        )
      if (path === '/api/handoff') return send(res, 200, await requestAgent(store, state.revision, data.action))
      if (path === '/api/playtest' || path === '/api/export-game') {
        check(game, 'No playtest prepared. Ask the agent for a game copy.')
        const html = await playtest(store, state.revision, game)
        if (path === '/api/export-game') {
          // Carry the sandbox into the downloaded copy. Game markup belongs
          // only to the opaque child origin, even when opened from disk.
          const doc = html
            .replaceAll('&', '&amp;')
            .replaceAll('"', '&quot;')
            .replaceAll('<', '&lt;')
            .replaceAll('>', '&gt;')
          const policy =
            "default-src 'none'; frame-src 'self' about:; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; media-src blob: data:; font-src data:; connect-src 'none'; base-uri 'none'; form-action 'none'"
          const copy = `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${policy}"><title>Aniwaffle · Playtest</title><style>body{margin:0;background:#111}iframe{display:block;width:100vw;height:100vh;border:0}</style><iframe title="Playtest" sandbox="allow-scripts allow-pointer-lock" allow="autoplay; fullscreen" referrerpolicy="no-referrer" srcdoc="${doc}"></iframe>`
          res.setHeader('Content-Disposition', 'attachment; filename="playtest.html"')
          return send(res, 200, Buffer.from(copy), 'application/octet-stream')
        }
        const url = '/playtest/' + randomBytes(32).toString('hex')
        clear()
        pending = { path: url, html, timer: setTimeout(clear, 60000).unref() }
        return send(res, 200, { url })
      }
      if (upload && Buffer.isBuffer(data.bytes))
        return send(res, 200, await importTake(store, state, data, str(data.name, 'name', 256), data.bytes))
      if (path === '/api/favorite') return send(res, 200, await store.favorite(data))
      if (path === '/api/cast') return send(res, 200, await store.castVoice(data))
      if (path === '/api/keep') return send(res, 200, await store.keepAudition(state, data))
      if (path === '/api/override') {
        const id = str(data.id, 'id', 1024)
        const voiceId = data.voiceId === null ? '' : str(data.voiceId, 'voiceId', 256)
        return send(res, 200, await store.edit(state.revision, [{ id, voiceId }], true))
      }
      if (path === '/api/language') return send(res, 200, await store.setLanguage(state.revision, data.language))
      if (path === '/api/script') {
        const id = str(data.id, 'id', 1024)
        check(typeof data.text === 'string', 'Enter dialogue text.')
        return send(res, 200, await store.edit(state.revision, [{ id, text: data.text }], true))
      }
      if (path === '/api/select') {
        const reviewed =
          data.take === null
            ? undefined
            : {
                originalSha256: data.originalSha256 === null ? null : str(data.originalSha256, 'original hash', 64),
                takeSha256: str(data.takeSha256, 'take hash', 64),
              }
        await store.select(
          state,
          str(data.id, 'id', 1024),
          data.take === null ? null : str(data.take, 'take', 1024),
          reviewed,
        )
        return send(res, 200, { saved: true })
      }
      // A second tab can reconnect without changing the project revision. Never
      // send an approved script or design to a different workspace.
      const api = currentApi()
      if (account && data.connection !== account.version)
        return send(res, 409, { error: 'Workspace changed. Review the workspace before continuing.' })
      if (path === '/api/round') {
        const id = str(data.requestId, 'request id', 64)
        try {
          const result = await runRound(
            api,
            store,
            state,
            data,
            () => cancelledRounds.has(id) || res.destroyed || api !== currentApi(),
          )
          return send(res, 200, result)
        } finally {
          cancelledRounds.delete(id)
        }
      }
      if (!api) return send(res, 403, { error: 'Sign in to Aniwaffle to connect this project.' })
      if (path === '/api/generate') return send(res, 200, await generate(api, store, state, data))
      if (path === '/api/design') return send(res, 200, await design(api, str(data.action, 'action', 40), data))
      return send(res, 404, { error: 'Unknown route.' })
    } finally {
      busy = false
    }
  }
  const server = createServer((req, res) => {
    const version = account?.version
    handle(req, res).catch((error) => {
      if (res.headersSent) return res.destroy()
      if (error instanceof StudioError && loginRejected(error.code) && account && account.version === version) {
        account.invalidate()
        clear()
      }
      const status = error instanceof StudioError ? error.status : 400
      send(res, status && status >= 400 && status < 600 ? status : 500, {
        error: error instanceof Error ? error.message : 'Studio failed.',
      })
    })
  })
  server.once('close', clear)
  server.once('close', () => account?.cancel())
  await new Promise<void>((ok, fail) => {
    server.once('error', fail)
    server.listen(0, '127.0.0.1', ok)
  })
  const address = server.address()
  check(address && typeof address !== 'string', 'Cannot start Studio.')
  origin = 'http://127.0.0.1:' + address.port
  return {
    url: origin + '/#' + token,
    stopped,
    close: () =>
      new Promise<void>((done) => {
        account?.cancel()
        server.close(() => done())
      }),
  }
}
