#!/usr/bin/env node
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { OWN, add } from './add.mjs'
import { Stop } from './ffmpeg.mjs'
import { look } from './look.mjs'
import { check, make } from './make.mjs'
import { signIn } from './record.mjs'

const CAST = fileURLToPath(new URL('../assets/narrators', import.meta.url))
const HELP = `An anime character narrates your video from its corner.

  node tell.mjs look VIDEO [--dir FOLDER]   Find every change in the picture and draw sheets of it. Free.
  node tell.mjs check SCRIPT.json           For a video: which lines are too long for their scene.
                                            For a web page: do every step once and draw sheets of the result. Free.
  node tell.mjs make SCRIPT.json            Speak the lines, record the page if there is one, and render the video.
                                            Only new or changed lines are spoken.
  node tell.mjs signin URL --profile FOLDER Open a window where a person signs in before a page is recorded.
  node tell.mjs cast                        List the narrators.
  node tell.mjs add ADDRESS [--id ID] [--name NAME] [--ja VOICE_ID] [--en VOICE_ID]
                                            Use a character made with Mezame on this computer.

Every command prints JSON. Needs Node.js 20.3 or newer and FFmpeg.`

export function cast() {
  return Object.fromEntries([CAST, OWN].flatMap(dir => !existsSync(dir) ? [] : readdirSync(dir).filter(id => existsSync(join(dir, id, 'narrator.json')))
    .map(id => [id, { folder: join(dir, id), ...JSON.parse(readFileSync(join(dir, id, 'narrator.json'), 'utf8')) }])))
}

async function main() {
  const { values, positionals: [command, target] } = parseArgs({ allowPositionals: true, options: Object.fromEntries([...['dir', 'id', 'name', 'ja', 'en', 'to', 'profile'].map(k => [k, { type: 'string' }]), ['help', { type: 'boolean', short: 'h' }]]) })
  if (values.help || !command) return console.log(HELP)
  if (command !== 'cast' && !target) throw new Stop(`${command} needs a file. Run with --help to see how.`)
  const result = command === 'look' ? await look(resolve(target), values.dir && resolve(values.dir))
    : command === 'check' ? await check(resolve(target), cast())
    : command === 'make' ? await make(resolve(target), cast())
    : command === 'cast' ? Object.entries(cast()).map(([id, c]) => ({ id, name: c.name, about: c.about, voices: c.voices, own: c.folder.startsWith(OWN) || undefined }))
    : command === 'signin' ? await signIn(target, resolve(values.profile ?? '.browser'))
    : command === 'add' ? await add(target, values) : null
  if (!result) throw new Stop(`There is no command "${command}". Run with --help to see them.`)
  console.log(JSON.stringify(result, null, 1))
}

main().catch(e => {
  console.error(e instanceof Stop ? e.message : e)
  process.exitCode = 1
})
