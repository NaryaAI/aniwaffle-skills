import { spawn } from 'node:child_process'
import { readFile, realpath } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { pathToFileURL } from 'node:url'
import { capabilities, connect, studioEnv, StudioAccount } from './bridge'
import { runStudio, studioCommands } from './commands'
import { StudioError } from './error'
import { check, record } from './project'

const usage = `Aniwaffle Game Dubbing Studio · Node.js 20.3+
node scripts/studio.mjs <command> [--dir GAME] [--json] [--input JSON | --input @FILE] [-f name=value]

start       Open the local editor and return its private URL. Add --no-open for headless use.
serve       Serve in the foreground. Sign in to open the editor. Use --online to require a ready CLI at startup.
            Add --playtest for a reviewed .aniwaffle/playtest.html in a sandboxed frame.
wait        Read a local preview request and verified choices. Optional -f timeout=30
reply       Answer the current request with id, revision and message
status      Get the current local session
stop        Close the session for this project
account     Check sign-in and workspace without starting a login or returning credentials
doctor      Check the optional aniwaffle CLI commands with --help (no login)
discover    Detect engine clues and sample dialogue assets, visuals, scripts and archives
map         Propose lines from Yarn, JSON, CSV or TSV with field mappings and translations
scan        Find likely dialogue clips without writing a manifest
renpy       Extract a proposed plan and warnings from literal Ren'Py scripts
init        Create .aniwaffle/manifest.json from the scan or a version 1 plan
check       Validate recordings and scenes. See sceneReview for missing cue IDs and next steps
list        Read lines and revision. Filter with id, query, offset, limit
language    Switch the project dub using language and revision from list
cast        Set a role default with revision, role, voiceId and optional label. Use null to clear
round       Compare 3–5 voices or readings of one saved line. Preview first. See references/casting.md
favorite    Star a role voice or a line recording with revision and enabled
batch       Preview eligible lines for one role without generating or spending
keep        Reuse a matching audition as a take with revision, id and path
edit        Apply revision + changes[] to mapped script lines
import      Copy one recording using revision, id, file and optional text or label
choose      Select a take by revision, id and take path. Use JSON null to clear
generate    Use revision, id, confirm=true. Inherits casting. Optional voiceId, draftId or audition=true
apply       Preview loose-file replacements. Confirm using -f confirm=HASH
undo        Preview restoration of the last batch. Confirm using -f confirm=HASH

Speech uses the signed-in aniwaffle CLI. Use --org ID to pin a workspace. Generation can use credits.
No game scripts run in Node. No subcommand reads stdin. See SKILL.md for the manifest contract.`

function openUrl(url: string) {
  const [cmd, args] =
    process.platform === 'darwin'
      ? (['open', [url]] as const)
      : process.platform === 'win32'
        ? (['rundll32.exe', ['url.dll,FileProtocolHandler', url]] as const)
        : (['xdg-open', [url]] as const)
  const child = spawn(cmd, args, { detached: true, stdio: 'ignore' })
  child.on('error', () => {}).unref()
}
export async function runCli({
  argv,
  env = process.env,
  writeOut = console.log,
  writeErr = console.error,
}: {
  argv: string[]
  env?: NodeJS.ProcessEnv
  writeOut?: (s: string) => void
  writeErr?: (s: string) => void
}) {
  const json = argv.includes('--json')
  const result = (data: unknown) =>
    writeOut(
      json ? JSON.stringify({ ok: true, data }) : typeof data === 'string' ? data : JSON.stringify(data, null, 2),
    )
  try {
    const { positionals, values: v } = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        dir: { type: 'string' },
        org: { type: 'string' },
        origin: { type: 'string' },
        input: { type: 'string' },
        field: { type: 'string', short: 'f', multiple: true },
        json: { type: 'boolean' },
        offline: { type: 'boolean' },
        online: { type: 'boolean' },
        playtest: { type: 'boolean' },
        'no-open': { type: 'boolean' },
        help: { type: 'boolean', short: 'h' },
      },
    })
    const cmd = positionals[0]
    if (!cmd || cmd === 'help' || v.help) {
      result(json ? { usage } : usage)
      return 0
    }
    check(positionals.length === 1 && studioCommands.includes(cmd), 'Unknown command. Run studio.mjs --help.')
    const session = cmd === 'start' || cmd === 'serve'
    check(!session || !v.offline, 'Studio requires sign-in. Remove --offline to continue.')
    check(!v.playtest || session, '--playtest requires start or serve.')
    check(!v.online || session || cmd === 'generate', 'Use --online with start or serve.')
    check(!v.offline || (!v.online && cmd !== 'generate' && cmd !== 'doctor'), 'Conflicting offline options.')
    check(!v['no-open'] || session, '--no-open requires start or serve.')
    const raw = v.input ?? '{}'
    const body = record(JSON.parse(raw.startsWith('@') ? await readFile(raw.slice(1), 'utf8') : raw))
    for (const field of v.field ?? []) {
      const pos = field.indexOf('='),
        key = field.slice(0, pos),
        value = field.slice(pos + 1)
      check(
        pos > 0 && !Object.hasOwn(body, key) && !Object.hasOwn(Object.prototype, key),
        'Expected unique -f name=value.',
      )
      try {
        body[key] = JSON.parse(value)
      } catch {
        body[key] = value
      }
    }
    const config = join(env.HOME || env.USERPROFILE || homedir(), '.aniwaffle-voice-studio')
    const options = { env: studioEnv(env, config), config, org: v.org, origin: v.origin }
    if (cmd === 'account') {
      check(!v.offline, 'Account checks require a connection.')
      result(await new StudioAccount(options).request())
      return 0
    }
    if (cmd === 'doctor') {
      result(await capabilities(options.env))
      return 0
    }
    if (cmd === 'generate') check(body.confirm === true, 'Generation can use credits. Confirm first.')
    const paidRound = cmd === 'round' && body.confirm === true && !!v.org
    check(!v.offline || !paidRound, 'Offline rounds can only reuse local audio. Omit --org.')
    const api = v.online || cmd === 'generate' || paidRound ? await connect(options.env, v.org, v.origin) : undefined
    result(
      await runStudio(cmd, body, {
        dir: v.dir,
        playtest: v.playtest,
        env,
        config,
        account: options,
        api,
        json,
        open: v['no-open'] ? undefined : openUrl,
        log: writeErr,
      }),
    )
    return 0
  } catch (e) {
    const error =
      e instanceof StudioError
        ? e
        : new StudioError({
            code: 'invalid_input',
            status: 400,
            retryable: false,
            message: e instanceof Error ? e.message : 'Invalid input.',
          })
    writeErr(
      json
        ? JSON.stringify({
            ok: false,
            error: { code: error.code, message: error.message, retryable: error.retryable, requestId: error.requestId },
          })
        : error.message,
    )
    return error.status === 409 ? 5 : error.status >= 500 ? 1 : 2
  }
}
if (process.argv[1] && pathToFileURL(await realpath(process.argv[1])).href === import.meta.url)
  process.exitCode = await runCli({ argv: process.argv.slice(2) })
