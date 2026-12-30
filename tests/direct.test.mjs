import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { cpSync, mkdtempSync, readFileSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { check, read } from '../skills/aniwaffle-direct/scripts/check.mjs'

const source = new URL('../skills/aniwaffle-direct/', import.meta.url)

test('Direct matches the approved writing guide and both vocabulary sections', () => {
  const blocks = {}
  for (const name of ['SKILL.md', 'references/english.md', 'references/japanese.md']) {
    const text = readFileSync(new URL(name, source), 'utf8').replaceAll('\r\n', '\n')
    assert.equal(text.match(/<!-- direct:(?:begin|end) -->/g)?.length, 2, name)
    const section = text.match(/<!-- direct:begin -->\n([\s\S]+?)\n<!-- direct:end -->/)
    assert.ok(section, name)
    blocks[name] = section[1]
  }
  const expected = readFileSync(new URL('./direct-guide.sha256', import.meta.url), 'utf8').trim()
  assert.equal(createHash('sha256').update(JSON.stringify(blocks)).digest('hex'), expected,
    'Check the writing guide and both reference sections against the approved copy.')
})

test('Claude and Codex discover Direct by the same name', () => {
  const marketplace = JSON.parse(readFileSync(new URL('../.claude-plugin/marketplace.json', import.meta.url)))
  const plugin = marketplace.plugins.find(p => p.name === 'aniwaffle')
  assert.ok(plugin.skills.includes('./skills/aniwaffle-direct'))
  const manifest = readFileSync(new URL('SKILL.md', source), 'utf8')
  assert.match(manifest.split(/^---\r?$/m)[1], /^name: aniwaffle-direct$/m)
  assert.match(readFileSync(new URL('agents/openai.yaml', source), 'utf8'), /^\s*default_prompt: .*\$aniwaffle-direct\b/m)
})

test('the standalone skill validates the guide and both languages through a linked install', t => {
  const home = mkdtempSync(join(tmpdir(), 'direct install '))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const installed = join(home, 'aniwaffle-direct')
  cpSync(source, installed, { recursive: true })
  const linked = join(home, 'linked skill')
  symlinkSync(installed, linked, process.platform === 'win32' ? 'junction' : 'dir')

  function run(original, script, ...args) {
    return spawnSync(process.execPath, [join(linked, 'scripts', 'check.mjs'), '--stdin', ...args], {
      cwd: home, input: original + '\n--- directed ---\n' + script + '\n', encoding: 'utf8',
    })
  }

  for (const file of ['SKILL.md', 'references/english.md', 'references/japanese.md']) {
    const markdown = readFileSync(join(linked, file), 'utf8').replaceAll('\r\n', '\n')
    const blocks = [...markdown.matchAll(/^```text\n([\s\S]*?)\n```/gm)]
    assert.ok(blocks.length, file)
    for (const [, block] of blocks) for (const line of block.split('\n')) {
      const result = run(read(line).words, line)
      assert.equal(result.status, 0, result.stdout + result.stderr)
      assert.match(result.stdout, /^READY/)
    }
  }
  const rejected = run('Hold on.', '<Voice low and steady>Hold on!')
  assert.equal(rejected.status, 1)
  assert.match(rejected.stdout, /FIX .*dialogue changed/)
  assert.equal(run('待って。', '[ため息]待って。', '--timed', '--replace-cues').status, 1)
})

test('preserves the dialogue, cue order and literal brackets', () => {
  const original = '[ため息]待って。'
  assert.equal(check('待って。[ため息]', { original }).ok, false)
  assert.equal(check('[小さな咳]待って。', { original, replaceCues: true }).ok, true)
  assert.equal(check('<voice soft and low>Press \\[A].', { original: 'Press [A].' }).ok, true)
  assert.equal(check('<happy>Hi</happy>', { original: 'Hi' }).ok, false)
  assert.equal(check('<left:near>Hi', { original: 'Hi' }).ok, false)
})

test('fixed timing allows new directions but locks sound order, text and position', () => {
  const options = { original: '<quietly>[sigh][cough]Wait.', timed: true, replaceCues: true }
  assert.equal(check('<firm but gentle>[sigh][cough]Wait.', options).ok, true)
  for (const script of ['Wait.', 'Wait.[sigh][cough]', '[cough][sigh]Wait.', '[laugh][cough]Wait.', '[sigh][cough]Wait.[sniff]']) {
    assert.equal(check(script, options).ok, false, script)
  }
  assert.equal(check('<声を落として、ゆっくりと>待って。', { original: '待って。', timed: true }).ok, true)
  assert.equal(check('[ため息]待って。', { original: '待って。', timed: true }).ok, false)
  assert.equal(check('\\[sigh]Hi.', { original: '[sigh]Hi.', timed: true, replaceCues: true }).ok, false)
})
