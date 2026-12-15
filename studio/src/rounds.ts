import { randomUUID } from 'node:crypto'
import { auditionFor, roleOf, speeds, voiceFor } from './casting'
import { assertRevision, check, list, parseVoice, type StudioProject } from './project'
import { generate, RoundStopped, type StudioApi } from './speech'
import type { Project, Round, Voice } from './types'

type Input = Record<string, unknown>
type Step = Voice & { reuse?: string; speed?: number }
export function planRound(state: Project, input: Input) {
  const line = state.lines.find((l) => l.id === input.id && l.kind === 'voice')
  check(line && line.text.trim(), 'Save a line of dialogue first.')
  const mode = input.mode
  check(mode === 'voices' || mode === 'takes', 'Use voices or takes.')
  const text = line.text
  let steps: Step[]
  if (mode === 'voices') {
    check(
      roleOf(line) && input.voice === undefined && input.count === undefined && input.vary === undefined,
      'Choose a named role and distinct voices.',
    )
    const voices = list(input.voices, 'voices', 5).map(parseVoice)
    check(
      voices.length >= 3 && new Set(voices.map((v) => v.id)).size === voices.length,
      'Choose 3 to 5 different voices.',
    )
    steps = voices.map((v) => {
      const reuse = auditionFor(line, v.id)?.path
      check(reuse || !v.id.startsWith('local:'), 'No matching local audition.')
      return { ...v, reuse }
    })
  } else {
    // Choosing a voice for this recording never rewrites a line override or a role.
    const oneOff = input.voice === undefined ? undefined : parseVoice(input.voice)
    const id = oneOff?.id ?? voiceFor(state, line)
    check(id && !id.startsWith('local:'), 'Choose a workspace voice first.')
    const count = input.count === undefined ? 3 : input.count
    check(typeof count === 'number' && Number.isInteger(count) && count >= 2 && count <= 5, 'Choose 2 to 5 takes.')
    check(
      input.voices === undefined && (input.vary === undefined || typeof input.vary === 'boolean'),
      'Expected a pace option and the assigned voice.',
    )
    const label =
      oneOff?.label ||
      state.cast.find((m) => m.voiceId === id)?.label ||
      line.takes.find((t) => t.voiceId === id)?.label ||
      id
    steps = speeds(count, input.vary !== false).map((speed) => ({ id, label, speed }))
  }
  const calls = steps.filter((s) => !s.reuse).length
  return {
    id: line.id,
    role: line.role,
    text,
    mode,
    steps,
    calls,
    characters: calls * Array.from(text).length,
    revision: state.revision,
  } as const
}

export async function runRound(
  api: StudioApi | undefined,
  store: StudioProject,
  state: Project,
  input: Input,
  shouldStop = () => false,
) {
  const plan = planRound(state, input)
  if (input.confirm === undefined || input.confirm === false) return { ...plan, preview: true }
  check(input.confirm === true, 'Confirm the round first.')
  assertRevision(state, input.revision)
  check(!plan.calls || api, 'Connect to a workspace before generating.')
  const line = state.lines.find((l) => l.id === plan.id)!
  const round: Round = { key: randomUUID(), mode: plan.mode, paths: [], requested: plan.steps.length }
  if (shouldStop()) return { ...plan, round, stopped: true, completed: 0 }
  const paths = new Map<number, string>()
  let revision = state.revision
  for (const [index, step] of plan.steps.entries()) {
    if (step.reuse) {
      await store.bytes(step.reuse)
      paths.set(index, step.reuse)
    }
  }
  const ordered = () =>
    Array.from(paths.keys())
      .sort((a, b) => a - b)
      .map((n) => paths.get(n)!)
  if (paths.size) {
    round.paths = ordered()
    revision = await store.saveRound(line, round, revision)
  }
  for (const [index, step] of plan.steps.entries()) {
    if (step.reuse) continue
    const current = await store.load()
    assertRevision(current, revision)
    if (shouldStop()) break
    const result = await generate(
      api!,
      store,
      current,
      {
        id: line.id,
        text: plan.text,
        label: step.label,
        voiceId: step.id,
        audition: plan.mode === 'voices',
        confirm: true,
      },
      { round, position: [...paths.keys()].filter((i) => i < index).length, speed: step.speed, shouldStop },
    ).catch((error) => {
      if (error instanceof RoundStopped) return null
      throw error
    })
    if (!result) break
    paths.set(index, result.take.path)
    round.paths = ordered()
    revision = result.revision
  }
  return { ...plan, revision, round, stopped: paths.size < plan.steps.length, completed: paths.size }
}
