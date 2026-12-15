import { dialogueOnly } from './dialogue'
import { randomUUID } from 'node:crypto'
import { readFile, stat } from 'node:fs/promises'
import { setTimeout as delay } from 'node:timers/promises'
import { assertRevision, check, contentType, sha, str, type StudioProject } from './project'
import type { Handoff } from './types'

const ticket = '.aniwaffle/agent-request.json'
const marker = '__ANIWAFFLE_TAKES_V1__'

export async function loadGame(store: StudioProject) {
  const path = await store.file('.aniwaffle/playtest.html')
  check((await stat(path)).size <= 32 * 1024 * 1024, 'Use a standalone playtest under 32 MB.')
  const html = await readFile(path, 'utf8')
  check(
    html.indexOf(marker) >= 0 && html.indexOf(marker) === html.lastIndexOf(marker),
    'Expected exactly one ' + marker + ' in .aniwaffle/playtest.html.',
  )
  return html
}

// Never pass project paths, the Studio URL or credentials to the embedded game.
async function verified(store: StudioProject, revision: unknown, embed = false) {
  const state = dialogueOnly(await store.load())
  assertRevision(state, revision)
  check(state.choices.length, 'Select a take first.')
  const lines = new Map(state.lines.map((l) => [l.id, l]))
  const replacements = []
  let size = 0
  for (const choice of state.choices) {
    const line = lines.get(choice.id)
    const take = line?.takes.find((t) => t.path === choice.take)
    const stale = 'Recording changed. Review ' + choice.id + ' and select it again.'
    check(
      line && line.path === choice.path && take && take.text === choice.text && take.voiceId === choice.voiceId,
      stale,
    )
    check((line.path ? sha(await store.bytes(line.path)) : null) === choice.originalSha256, stale)
    const bytes = await store.bytes(take.path)
    check(sha(bytes) === choice.takeSha256, stale)
    if (embed) {
      size += bytes.length
      check(size <= 48 * 1024 * 1024, 'Ask the agent for an external playtest for selections over 48 MB.')
      replacements.push({ id: line.id, type: contentType(take.path), audio: bytes.toString('base64') })
    }
  }
  assertRevision(await store.load(), revision)
  return { choices: state.choices, replacements }
}

export async function playtest(store: StudioProject, revision: unknown, game: string) {
  const { replacements } = await verified(store, revision, true)
  const json = JSON.stringify(replacements).replaceAll('<', '\\u003c')
  return game.replace(marker, () => json)
}

function action(value: unknown) {
  check(value === 'playtest' || value === 'apply-preview', 'Unknown agent request.')
  return value
}

export async function currentRequest(store: StudioProject, revision: string): Promise<Handoff | null> {
  const data = await store.read(ticket)
  if (!data || data.revision !== revision) return null
  return {
    id: str(data.id, 'request ID', 64),
    action: action(data.action),
    revision,
    message: str(data.message, 'message', 2000, true),
  }
}

// A project has one current request. A newer request supersedes an older one.
// A ticket is a request for a preview only, never authority to apply, run or spend.
export async function requestAgent(store: StudioProject, revision: string, kind: unknown) {
  const task = action(kind)
  await verified(store, revision)
  return store.mutate(async () => {
    assertRevision(await store.load(), revision)
    const request: Handoff = { id: randomUUID(), action: task, revision, message: '' }
    await store.write(ticket, request)
    return request
  })
}

export async function waitForAgent(store: StudioProject, timeout: unknown = 0) {
  check(
    typeof timeout === 'number' && Number.isInteger(timeout) && timeout >= 0 && timeout <= 300,
    'Use timeout in seconds from 0 to 300.',
  )
  const end = Date.now() + 1000 * timeout
  do {
    const data = await store.read(ticket)
    if (data && !data.message) {
      const state = dialogueOnly(await store.load())
      const request = await currentRequest(store, state.revision)
      if (request && !request.message) {
        const { choices } = await verified(store, state.revision)
        return { request, choices }
      }
    }
    if (Date.now() >= end) return { request: null }
    await delay(Math.min(900, end - Date.now()))
  } while (true)
}

export async function reply(store: StudioProject, body: Record<string, unknown>) {
  const revision = str(body.revision, 'revision', 64)
  const message = str(body.message, 'message', 2000)
  await verified(store, revision)
  return store.mutate(async () => {
    assertRevision(await store.load(), revision)
    const request = await currentRequest(store, revision)
    check(request && request.id === body.id && !request.message, 'Request was replaced or already answered.')
    const answer = { ...request, message }
    await store.write(ticket, answer)
    return answer
  })
}
