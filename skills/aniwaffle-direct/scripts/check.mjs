#!/usr/bin/env node
// Check a directed Waffle Anime script. No network, no packages, no account. Node.js 18+.
//   node check.mjs --stdin < (the original, a line "--- directed ---", the script)
//   node check.mjs --script directed.txt --original original.txt
import { existsSync, readFileSync, realpathSync } from 'node:fs'

const HELP = `Check a directed Waffle Anime script.

  --stdin              read the original, a line "--- directed ---" and the script from standard input
  --new                with --stdin: only a script, there is no original
  --script FILE        the script with <directions> and [sounds]
  --original FILE      the writer's text; every character of the dialogue must still be there
  --replace-cues       directions and sounds already in the original may be changed or removed
  --timed              preserve all sounds and their positions, even with --replace-cues

Exit code 0: ready. 1: something to fix. 2: wrong use of this command.`

// One cue, as Waffle Anime reads it: <direction> or [sound], on one line. A backslash makes < [ \\ literal.
const BODY = String.raw`(?:[^<>[\]\\\r\n]|\\[\\<>]|\\(?![\\<>]))*`
const CUE = new RegExp(String.raw`<${BODY}>|\[${BODY}\]`, 'y')
const MAX = 500
const POSITION = /^(?:center|(?:left|right):(?:near|far))$/
const KANA = /[\p{Script=Hiragana}\p{Script=Katakana}]/u
const CJK = /[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}]/u

/** Dialogue and cues in order. `at` is the cue's place in the dialogue, counted in characters. */
export function read(script) {
  const cues = [], problems = []
  let words = ''
  for (let i = 0; i < script.length;) {
    const char = script[i]
    if (char === '\\' && /[\\[<]/.test(script[i + 1] ?? '')) { words += script[i + 1]; i += 2; continue }
    if (char !== '<' && char !== '[') { words += char; i += 1; continue }
    CUE.lastIndex = i
    const token = CUE.exec(script)?.[0]
    if (!token) {
      problems.push(`${where(script, i)}: "${char}" opens a cue that never closes on this line. To speak it, write \\${char}`)
      words += char; i += 1; continue
    }
    const body = char === '<' ? token.slice(1, -1).replace(/^\\\//, '/') : token.slice(1, -1)
    const text = body.replace(/\\([\\<>])/g, '$1')
    cues.push({ kind: char === '<' ? 'direction' : 'sound', closing: token.startsWith('</'), text, token, at: words.length, index: i })
    i += token.length
  }
  return { words, cues, problems }
}

function where(script, index) {
  const lines = script.slice(0, index).split('\n')
  return `line ${lines.length}, character ${[...lines.at(-1)].length + 1}`
}

/** One or two English words, or a Japanese wording of the same size: a piece of a direction, not a whole one. */
const short = text => CJK.test(text) ? [...text].length <= 6 : text.split(/\s+/).length <= 2

/** A final newline is the editor's, not the writer's. */
const file = text => text.replace(/^\uFEFF/, '').replace(/\r?\n$/, '')

function difference(before, after) {
  const a = [...before], b = [...after]
  let i = 0
  while (i < a.length && i < b.length && a[i] === b[i]) i++
  const near = list => JSON.stringify(list.slice(Math.max(0, i - 8), i + 12).join(''))
  return `${where(before, a.slice(0, i).join('').length)}: the original has ${near(a)}, the script has ${near(b)}`
}

export function check(scriptText, { original, replaceCues = false, timed = false } = {}) {
  const script = file(scriptText)
  const { words, cues, problems } = read(script)
  const errors = [...problems], warnings = []
  const language = KANA.test(words) || (!words.trim() && cues.some(cue => KANA.test(cue.text))) ? 'ja' : 'en'

  for (const [n, cue] of cues.entries()) {
    const spot = `${where(script, cue.index)}: ${cue.token}`
    if (!cue.text.trim()) errors.push(`${spot} is empty`)
    else if (cue.closing) errors.push(`${spot} is a closing tag. A direction simply lasts until the next one`)
    else if (cue.kind === 'direction' && POSITION.test(cue.text)) errors.push(`${spot} places a voice in Waffle Stereo. Waffle Anime is mono`)
    else if (/^(?:note|nv):/.test(cue.text)) errors.push(`${spot}: write only the description, as <direction> or [sound]`)
    if (/[{}]/.test(cue.text)) errors.push(`${spot} has braces in the description`)
    if ([...cue.text].length > MAX) errors.push(`${spot.slice(0, 80)}… is longer than ${MAX} characters`)
    if (language === 'ja' ? !CJK.test(cue.text) : CJK.test(cue.text)) warnings.push(`${spot} is not in the language of the dialogue`)
    if (cue.kind === 'direction' && !cue.closing && cue.text.trim() && short(cue.text.trim())) warnings.push(`${spot} is only a word or two. Say more of what is heard, such as the voice, the pace or the ending`)
    if (cue.kind === 'direction' && !cue.closing) {
      const next = cues.slice(n + 1).find(other => other.kind === 'direction' && !other.closing)
      const heard = words.slice(cue.at, next?.at).trim() || cues.slice(n + 1, next ? cues.indexOf(next) : undefined).some(other => other.kind === 'sound')
      if (!heard) warnings.push(`${spot} has nothing to change before the next direction or the end`)
    }
    if (cue.kind === 'sound' && /[\p{Script=Latin}'’]/u.test(words[cue.at - 1] ?? '') && /\p{Script=Latin}/u.test(words[cue.at] ?? '')) warnings.push(`${spot} is inside a word`)
  }
  if (!words.trim() && !cues.some(cue => cue.kind === 'sound' && cue.text.trim())) errors.push('Nothing to hear: add dialogue or a sound')

  let kept
  if (original !== undefined) {
    const source = file(original)
    const parsed = read(source)
    // The writer's text may be plain (its brackets are dialogue) or already directed (its brackets are cues).
    // In a timed script, escaping an existing sound would turn it into spoken text.
    const plain = words === source && !(timed && parsed.cues.length)
    if (!plain && words !== parsed.words) errors.push(`The dialogue changed. ${difference(parsed.cues.length ? parsed.words : source, words)}`)
    else kept = true
    const existing = plain ? [] : parsed.cues
    const locked = replaceCues ? existing.filter(cue => timed && cue.kind === 'sound') : existing
    if (kept && locked.length) {
      let from = 0
      for (const cue of locked) {
        const found = cues.findIndex((other, n) => n >= from && other.at === cue.at && other.kind === cue.kind && other.text === cue.text && other.closing === cue.closing)
        if (found < 0) { errors.push(`${cue.token} was in the original and is gone, moved or changed`); break }
        from = found + 1
      }
    }
    if (timed && cues.filter(cue => cue.kind === 'sound').length > existing.filter(cue => cue.kind === 'sound').length) errors.push('The timing is fixed, so no sound may be added')
  } else if (timed) errors.push('--timed needs --original')

  return { ok: !errors.length, language, words, directions: cues.filter(cue => cue.kind === 'direction').length, sounds: cues.filter(cue => cue.kind === 'sound').length, kept: kept ?? null, errors, warnings }
}

function main(args) {
  const files = {}, flags = new Set()
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--script' || args[i] === '--original') files[args[i].slice(2)] = args[++i]
    else if (['--replace-cues', '--timed', '--stdin', '--new'].includes(args[i])) flags.add(args[i])
    else { console.log(HELP); return args[i] === '--help' || args[i] === '-h' ? 0 : 2 }
  }
  const stdin = flags.has('--stdin')
  if (stdin === Boolean(files.script) || (stdin && files.original) || (flags.has('--new') && !stdin)) { console.log(HELP); return 2 }
  let script, original
  try {
    if (stdin) {
      const parts = readFileSync(0, 'utf8').split(/^--- directed ---\r?\n/m)
      if (parts.length !== (flags.has('--new') ? 1 : 2)) { console.error('Expected the original, one line "--- directed ---" and the script. With --new, only the script'); return 2 }
      script = parts.pop()
      original = parts[0]
    } else script = readFileSync(files.script, 'utf8')
    if (files.original) original = readFileSync(files.original, 'utf8')
  } catch (error) { console.error(error.message); return 2 }
  const result = check(script, { original, replaceCues: flags.has('--replace-cues'), timed: flags.has('--timed') })
  for (const error of result.errors) console.log(`FIX   ${error}`)
  for (const warning of result.warnings) console.log(`LOOK  ${warning}`)
  if (result.ok) console.log(`READY ${result.directions} directions, ${result.sounds} sounds${result.kept ? ', every word unchanged' : ''}`)
  return result.ok ? 0 : 1
}

// Skill installers can link the directory into an agent's search path.
const entry = process.argv[1]
if (entry && existsSync(entry) && realpathSync(entry) === realpathSync(new URL(import.meta.url))) {
  process.exitCode = main(process.argv.slice(2))
}
