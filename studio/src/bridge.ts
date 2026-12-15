import { execFile } from 'node:child_process'
import { homedir } from 'node:os'
import { delimiter, isAbsolute, join } from 'node:path'
import { mkdir } from 'node:fs/promises'
import { promisify } from 'node:util'
import type { AccountStatus } from './types'
import { StudioError } from './error'
import { check, record, str } from './project'

type Command =
  | 'login'
  | 'organizations list'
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
  workspaceName?: string
  designSupported: boolean
  run: (command: Command, input: Data, output?: string) => Promise<Data>
}

export function loginRejected(code: string) {
  return code === 'unauthorized' || code === 'not_logged_in' || code === 'invalid_login'
}

// Never build a shell command from dialogue. Only invoke the user's public CLI.
// Send dialogue over stdin to keep scripts out of the process list.
function invoke(
  env: NodeJS.ProcessEnv,
  command: Command,
  args: string[],
  input: Data = {},
  signal?: AbortSignal,
): Promise<Data> {
  return new Promise((resolve, reject) => {
    const child = execFile(
      'aniwaffle',
      [...command.split(' '), '--json', ...args],
      {
        cwd: homedir(),
        env: { ...env, PATH: (env.PATH ?? '').split(delimiter).filter(isAbsolute).join(delimiter) },
        signal,
        timeout:
          command === 'login'
            ? 15 * 60 * 1000
            : command === 'tts generate' || command === 'voices preview-design'
              ? 180000
              : 30000,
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
              message: 'Install @aniwaffle/cli and run aniwaffle login.',
            }),
          )
          return
        }
        try {
          const response = record(JSON.parse(stdout.trim() || stderr.trim().split('\n').at(-1)!))
          if (!err && response.ok === true) return resolve(record(response.data))
          const code =
            typeof (response.error as Data)?.code === 'string' ? String((response.error as Data).code) : 'cli_failed'
          // Avoid forwarding subprocess stderr, credentials or full remote responses to the page.
          reject(
            new StudioError({
              code: /^[a-z_0-9]{1,64}$/.test(code) ? code : 'cli_failed',
              status: 502,
              retryable: false,
              message: loginRejected(code)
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

async function identity(env: NodeJS.ProcessEnv, org?: string, origin?: string, signal?: AbortSignal) {
  const status = await invoke(env, 'status', origin ? ['--origin', origin] : [], {}, signal)
  const apiOrigin = str(status.apiOrigin, 'CLI API origin', 2048)
  const url = new URL(apiOrigin)
  check(
    url.origin === apiOrigin &&
      (url.protocol === 'https:' || url.hostname === '127.0.0.1' || url.hostname === 'localhost'),
    'Invalid CLI origin.',
  )
  const organizationId = org || env.WAFFLE_ORGANIZATION_ID || status.selectedOrganizationId
  return { apiOrigin, organizationId }
}
async function workspaceApi(env: NodeJS.ProcessEnv, apiOrigin: string, organizationId: unknown): Promise<StudioApi> {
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

export async function connect(env: NodeJS.ProcessEnv, org?: string, origin?: string) {
  const { apiOrigin, organizationId } = await identity(env, org, origin)
  return workspaceApi(env, apiOrigin, organizationId)
}

// Prefer the user's normal CLI. The optional Studio installation lives outside
// both the game and the skill so updating a skill never overwrites a login.
export function studioEnv(env: NodeJS.ProcessEnv, config: string) {
  return { ...env, PATH: [env.PATH, join(config, 'cli', 'node_modules', '.bin')].filter(Boolean).join(delimiter) }
}
export interface AccountOptions {
  env: NodeJS.ProcessEnv
  config: string
  org?: string
  origin?: string
}

export class StudioAccount {
  api?: StudioApi
  private pending?: AbortController
  private options: AccountOptions
  private available?: Extract<AccountStatus, { state: 'workspace' }>
  version = 0
  constructor(options: AccountOptions, api?: StudioApi) {
    this.options = options
    this.api = api
  }
  get prompt() {
    return !this.api
  }
  cancel() {
    this.pending?.abort()
  }
  invalidate() {
    this.api = undefined
    this.version++
  }
  private async inspect(signal: AbortSignal, selected?: string): Promise<AccountStatus> {
    if (!this.api) {
      const { env, org, origin } = this.options
      if (selected)
        check(
          this.available?.workspaces.some((o) => o.id === selected),
          'Choose an available workspace.',
        )
      const { apiOrigin, organizationId } = await identity(env, org, origin, signal)
      signal.throwIfAborted()
      let workspaceName: string | undefined
      if (!organizationId || selected) {
        const data = await invoke(env, 'organizations list', ['--origin', apiOrigin], {}, signal)
        signal.throwIfAborted()
        const workspaces = Array.isArray(data.organizations)
          ? data.organizations.map((value) => {
              const o = record(value)
              const id = str(o.id, 'workspace', 256)
              return { id, name: str(o.name, 'name', 256, true) || id }
            })
          : []
        if (!selected) {
          this.available = { state: 'workspace', origin: apiOrigin, workspaces }
          return this.available
        }
        const workspace = workspaces.find((o) => o.id === selected)
        check(this.available?.origin === apiOrigin && workspace, 'Workspace changed.')
        workspaceName = workspace.name
      }
      const api = await workspaceApi(env, apiOrigin, selected || organizationId)
      signal.throwIfAborted()
      this.api = { ...api, workspaceName }
      this.version++
      this.available = undefined
    }
    return { state: 'ready', origin: this.api.apiOrigin, workspace: this.api.organizationId! }
  }
  private async probe(signal: AbortSignal, selected?: string): Promise<AccountStatus> {
    try {
      return await this.inspect(signal, selected)
    } catch (error) {
      if (error instanceof StudioError) {
        if (error.code === 'cli_missing') return { state: 'missing' }
        if (error.code === 'invalid_login') return { state: 'invalidLogin' }
        if (loginRejected(error.code)) return { state: 'signedOut' }
      }
      if (error instanceof Error && error.message.includes('needs tts generate')) return { state: 'unsupported' }
      return { state: 'error' }
    }
  }
  async request(action: unknown = 'check', workspace?: unknown): Promise<AccountStatus> {
    check(['check', 'login', 'install', 'choose'].includes(String(action)), 'Unknown account action.')
    check(!this.pending, 'Account operation already in progress.')
    const op = (this.pending = new AbortController())
    const { env, config, origin } = this.options
    try {
      if (action === 'choose') return await this.probe(op.signal, str(workspace, 'workspace id', 256))
      let result = await this.probe(op.signal)
      op.signal.throwIfAborted()
      if (action === 'install' && result.state === 'missing') {
        const dir = join(config, 'cli')
        await mkdir(dir, { recursive: true, mode: 0o700 })
        await promisify(execFile)(
          'npm',
          [
            'install',
            '--prefix',
            dir,
            '--no-save',
            '--ignore-scripts',
            '--no-package-lock',
            '--no-fund',
            '--no-audit',
            '--registry=https://registry.npmjs.org/',
            '@aniwaffle/cli@latest',
          ],
          {
            cwd: dir,
            env: { ...env, PATH: (env.PATH ?? '').split(delimiter).filter(isAbsolute).join(delimiter) },
            timeout: 120000,
            signal: op.signal,
          },
        )
        result = await this.probe(op.signal)
      }
      op.signal.throwIfAborted()
      if (
        (action === 'login' || action === 'install') &&
        (result.state === 'signedOut' || result.state === 'invalidLogin')
      ) {
        // The official CLI opens its device flow in the user's browser. Never
        // relay the device code, credentials, CLI output or arbitrary URLs.
        await invoke(env, 'login', origin ? ['--origin', origin] : [], {}, op.signal)
        return await this.probe(op.signal)
      }
      return result
    } catch (error) {
      if (error instanceof StudioError && error.code === 'already_logged_in') return { state: 'invalidLogin' }
      return { state: 'error' }
    } finally {
      this.pending = undefined
    }
  }
}
