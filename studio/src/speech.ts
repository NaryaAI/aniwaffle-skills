import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { StudioError } from './error'
import type { StudioApi } from './bridge'
export type { StudioApi } from './bridge'
import { check, list, record, str, type StudioProject } from './project'
import { batchLines, voiceFor } from './casting'
import type { Project, Voice, Round } from './types'

type Input = Record<string, unknown>

// Only explicitly supported operations cross the loopback boundary. The caller
// cannot supply an endpoint, credential, model, file destination or workspace.
export async function catalog(api: StudioApi): Promise<Voice[]> {
  const result = record(await api.run('voices list', {}))
  return list(result.voices, 'voices')
    .map(record)
    .filter((v) => v.enabled !== false)
    .map((v) => {
      // Same precedence as the Aniwaffle web voice picker. Older CLI
      // versions expose preset variants without an explicit isBuiltIn.
      const preset =
        typeof v.isBuiltIn === 'boolean'
          ? v.isBuiltIn
          : Array.isArray(v.variants) && v.variants.some((variant) => variant?.origin === 'preset')
      return {
        id: str(v.id, 'voice id', 256),
        label: str(v.label, 'label', 256),
        source: preset ? 'builtin' : 'workspace',
      }
    })
}

export async function design(api: StudioApi, action: string, input: Input) {
  if (!api.designSupported && action === 'capabilities') return { available: false, languages: [] }
  check(api.designSupported, 'Voice Design is unavailable with this CLI.')
  if (action === 'capabilities') {
    try {
      return await api.run('voices design-capabilities', {})
    } catch (error) {
      if (error instanceof StudioError && (error.code === 'not_found' || error.code === 'forbidden'))
        return { available: false, languages: [] }
      throw error
    }
  }
  if (action === 'design') return api.run('voices design', { language: input.language, description: input.description })
  const draftId = str(input.draftId, 'draftId', 40)
  if (action === 'save') return api.run('voices save-design', { draftId, name: input.name })
  if (action === 'status') return api.run('voices design-status', { draftId })
  throw new Error('Unknown design action.')
}

// Free and Starter workspaces accept 24 kHz only. Ask for 48 kHz, and once a
// workspace refuses it, stay at 24 kHz. A refused request makes no speech.
const only24k = new WeakSet<StudioApi>()
async function synthesize(api: StudioApi, line: Input, output: string) {
  const run = (outputFormat: string) => api.run('tts generate', { ...line, outputFormat }, output)
  if (only24k.has(api)) return run('pcm_24000')
  try {
    return await run('pcm_48000')
  } catch (error) {
    if (!(error instanceof StudioError && error.code === 'capability_disabled')) throw error
    const result = await run('pcm_24000')
    only24k.add(api)
    return result
  }
}

// Cancellation can arrive while waiting for the local generation lock.
export class RoundStopped extends Error {}

export async function generate(
  api: StudioApi,
  store: StudioProject,
  project: Project,
  input: Input,
  step?: { round: Round; position: number; speed?: number; shouldStop: () => boolean },
) {
  const line = project.lines.find((l) => l.id === input.id)
  check(line, 'Unknown line.')
  check(input.audition === undefined || typeof input.audition === 'boolean', 'Expected a boolean for audition.')
  check(input.confirm === true, 'Generation can use credits. Confirm this request first.')
  const draftId = input.draftId === undefined ? undefined : str(input.draftId, 'draftId', 40)
  check(!draftId || api.designSupported, 'Voice Design is unavailable with this CLI.')
  if (input.batchRole !== undefined) {
    const role = str(input.batchRole, 'batchRole', 256)
    check(
      !draftId &&
        !input.audition &&
        batchLines(project, role).includes(line) &&
        input.voiceId === voiceFor(project, line) &&
        input.text === line.text,
      'Batch changed. Review the remaining lines.',
    )
  }
  const text = str(input.text ?? line.text, 'text', draftId ? 80 : 5000)
  const voiceId = draftId ? undefined : str(input.voiceId ?? voiceFor(project, line), 'voiceId', 256)
  check(!voiceId?.startsWith('local:'), 'Local sample only. Choose an Aniwaffle voice for synthesis.')
  const label = str(input.label, 'label', 256, true)
  const path = '.aniwaffle/takes/' + randomUUID() + '.wav'
  const output = await store.file(path, true)
  const round = step ? { ...step.round, paths: [...step.round.paths] } : undefined
  if (step && round) round.paths.splice(step.position, 0, path)
  const speed = step?.speed
  const take = {
    path,
    text,
    voiceId,
    ...(speed ? { speed } : {}),
    label: label || voiceId || 'Voice Design · ' + draftId!.slice(-6),
  }
  return store.withGeneration(
    line,
    take,
    input.audition === true,
    project.revision,
    async () => {
      if (step?.shouldStop()) throw new RoundStopped()
      let info: Input
      try {
        info = record(
          draftId
            ? await api.run('voices preview-design', { draftId, text }, output)
            : await synthesize(api, { voiceId, text, ...(speed ? { speed } : {}) }, output),
        )
      } catch (failure) {
        if (!(await store.bytes(path).catch(() => null))) throw failure
        throw new StudioError({
          code: 'studio_output_unconfirmed',
          status: 409,
          retryable: false,
          message: 'The CLI left a recording at ' + path + '. Inspect the WAV and usage before retrying.',
        })
      }
      const bytes = await store.bytes(path).catch(() => null)
      if (
        !bytes ||
        bytes.length <= 44 ||
        bytes.toString('ascii', 0, 4) !== 'RIFF' ||
        bytes.toString('ascii', 8, 12) !== 'WAVE' ||
        bytes.readUInt32LE(4) !== bytes.length - 8
      ) {
        throw new StudioError({
          code: 'studio_output_invalid',
          status: 502,
          retryable: false,
          message: 'No complete WAV at ' + path + '. Check usage before retrying.',
        })
      }
      // The platform request has already completed. Retry only local index contention.
      for (const wait of [0, 60, 180, 450]) {
        if (wait) await delay(wait)
        try {
          const revision = await store.saveTake(line, take, project.revision, input.audition === true, round)
          return {
            id: line.id,
            take,
            durationMs: info.durationMs,
            requestId: info.requestId,
            revision,
          }
        } catch (error) {
          if (error instanceof StudioError && error.code === 'studio_busy') continue
          break
        }
      }
      throw new StudioError({
        code: 'studio_take_saved',
        status: 409,
        retryable: false,
        message:
          'Speech already generated at ' +
          path +
          '. Do not regenerate. Run list and use edit to attach the file if missing.',
        requestId: typeof info.requestId === 'string' ? info.requestId : undefined,
      })
    },
    round,
  )
}
