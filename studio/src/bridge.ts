import { execFile } from 'node:child_process'
import { homedir } from 'node:os'
import { delimiter, isAbsolute } from 'node:path'
import { StudioError } from './error'
import { check, record, str } from './project'

type Command =
  | 'status'
  | 'voices list'
  | 'tts generate'
  | 'voices design-capabilities'
  | 'voices design'
  | 'voices preview-design'
  | 'voices save-design'
  | 'voices design-status'
type Data = Record<string, unknown>
export interface StudioApi {
  apiOrigin: string
  organizationId?: string
  designSupported: boolean
  run: (command: Command, input: Data, output?: string) => Promise<Data>
}

// Never build a shell command from dialogue. Only invoke the user's public CLI.
// Send dialogue over stdin to keep scripts out of the process list.
function invoke(env: NodeJS.ProcessEnv, command: Command, args: string[], input: Data = {}): Promise<Data> {
  return new Promise((resolve, reject) => {
    const child = execFile(
      'aniwaffle',
      [...command.split(' '), '--json', ...args],
      {
        cwd: homedir(),
        env: { ...env, PATH: (env.PATH ?? '').split(delimiter).filter(isAbsolute).join(delimiter) },
        timeout: command === 'tts generate' || command === 'voices preview-design' ? 180000 : 30000,
        maxBuffer: 8 * 1024 * 1024,
        windowsHide: true,
      },
      (err, stdout, stderr) => {
        if (err?.code === 'ENOENT') {
          reject(
            new StudioError({
              code: 'cli_missing',
              status: 503,
              retryable: false,
              message: 'Install @aniwaffle/cli and run aniwaffle login, or use Studio offline.',
            }),
          )
          return
        }
        try {
          const response = record(JSON.parse(stdout.trim() || stderr.trim()))
          if (!err && response.ok === true) return resolve(record(response.data))
          const code =
            typeof (response.error as Data)?.code === 'string' ? String((response.error as Data).code) : 'cli_failed'
          // Avoid forwarding subprocess stderr, credentials or full remote responses to the page.
          reject(
            new StudioError({
              code: /^[a-z_0-9]{1,64}$/.test(code) ? code : 'cli_failed',
              status: 502,
              retryable: false,
              message:
                code === 'unauthorized'
                  ? 'Run aniwaffle login and check your workspace.'
                  : 'aniwaffle ' + command + ' failed. Check your CLI version, permissions and workspace.',
            }),
          )
        } catch {
          reject(
            new StudioError({
              code: 'cli_failed',
              status: 502,
              retryable: false,
              message: 'No valid result from aniwaffle ' + command + '. Check existing outputs before retrying.',
            }),
          )
        }
      },
    )
    child.stdin?.on('error', () => {}).end(JSON.stringify(input))
  })
}

export async function capabilities(env: NodeJS.ProcessEnv) {
  const supported = (name: Command) =>
    invoke(env, name, ['--help']).then(
      (r) => typeof r.usage === 'string',
      () => false,
    )
  const [tts, voices, design] = await Promise.all([
    supported('tts generate'),
    supported('voices list'),
    supported('voices design-capabilities'),
  ])
  return { offline: true, tts, voices, design }
}

export async function connect(env: NodeJS.ProcessEnv, org?: string, origin?: string): Promise<StudioApi> {
  const status = await invoke(env, 'status', origin ? ['--origin', origin] : [])
  const apiOrigin = str(status.apiOrigin, 'CLI API origin', 2048)
  const url = new URL(apiOrigin)
  check(
    url.origin === apiOrigin &&
      (url.protocol === 'https:' || url.hostname === '127.0.0.1' || url.hostname === 'localhost'),
    'Invalid CLI origin.',
  )
  const organizationId = org || env.WAFFLE_ORGANIZATION_ID || status.selectedOrganizationId
  check(
    typeof organizationId === 'string' && organizationId.trim(),
    'Select a workspace with aniwaffle organizations use or --org ID.',
  )
  const features = await capabilities(env)
  check(features.tts && features.voices, 'Your aniwaffle CLI needs tts generate and voices list.')
  const args = ['--origin', apiOrigin, '--org', organizationId]
  return {
    apiOrigin,
    organizationId,
    designSupported: features.design,
    run(command, input, output) {
      return invoke(env, command, output ? [...args, '--output', output] : args, input)
    },
  }
}
