// Records a web page while it is used step by step, in Chrome, without any package.
import { spawn } from 'node:child_process'
import { existsSync, readdirSync } from 'node:fs'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { Stop, ffmpeg, leveling } from './ffmpeg.mjs'

const SOUND_RATE = 48000
const LONG_WAIT = 1.2                // seconds of waiting for a page that stay in the video; the rest is cut out
export const KEYS = { Enter: 13, Escape: 27, Tab: 9, Backspace: 8, Delete: 46, ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40, PageUp: 33, PageDown: 34, Home: 36, End: 35, Space: 32 }
export const DO = ['click', 'hover', 'type', 'press', 'scroll', 'open']

function findChrome() {
  const { CHROME_PATH: own, PROGRAMFILES: pf = '', 'PROGRAMFILES(X86)': pf86 = '', LOCALAPPDATA: local = '', PATH = '' } = process.env, home = homedir()
  if (own) { if (existsSync(own)) return own; throw new Stop(`CHROME_PATH names ${own}, which does not exist.`) }
  const names = process.platform === 'win32' ? [pf, pf86, local].flatMap(d => ['Google/Chrome/Application/chrome.exe', 'Microsoft/Edge/Application/msedge.exe'].map(p => join(d, p)))
    : process.platform === 'darwin' ? ['', home].flatMap(d => ['Google Chrome', 'Chromium', 'Microsoft Edge'].map(n => `${d}/Applications/${n}.app/Contents/MacOS/${n}`))
    : PATH.split(delimiter).flatMap(d => ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser', 'microsoft-edge'].map(n => join(d, n)))
  // The browsers that Playwright downloads work as well.
  const store = { win32: join(local, 'ms-playwright'), darwin: join(home, 'Library/Caches/ms-playwright') }[process.platform] ?? join(home, '.cache/ms-playwright')
  if (existsSync(store)) for (const d of readdirSync(store).filter(d => /^chromium/.test(d)).sort().reverse()) for (const sub of readdirSync(join(store, d))) for (const n of ['chrome', 'chrome.exe', 'chrome-headless-shell', 'chrome-headless-shell.exe', 'Chromium.app/Contents/MacOS/Chromium', 'Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing']) names.push(join(store, d, sub, n))
  const found = names.find(n => existsSync(n))
  if (!found) throw new Stop('Recording needs Google Chrome, Chromium or Edge. Install one, or set CHROME_PATH.')
  return found
}

/** Starts Chrome and talks to it through two pipes, so no port is opened. */
async function startChrome(url, { show = false, profile, lang, scale } = {}) {
  const own = !profile, dir = profile ?? await mkdtemp(join(tmpdir(), 'screencast-'))
  await mkdir(dir, { recursive: true })
  const child = spawn(findChrome(), [`--user-data-dir=${dir}`, '--remote-debugging-pipe', '--no-first-run', '--no-default-browser-check', '--hide-scrollbars', '--mute-audio', '--disable-features=Translate',
    ...(show ? [] : ['--headless', `--force-device-scale-factor=${scale}`]), ...(lang ? [`--lang=${lang}`, `--accept-lang=${lang}`] : []), ...(process.env.CHROME_NO_SANDBOX === '1' ? ['--no-sandbox'] : []), url], { stdio: ['ignore', 'ignore', 'pipe', 'pipe', 'pipe'] })
  const waiting = new Map(), heard = {}
  let id = 0, rest = '', session, trouble = '', gone = false
  const early = () => new Stop(/No usable sandbox|without --no-sandbox/.test(trouble) ? 'This Chrome cannot use its sandbox here. Install Google Chrome from its own package, or set CHROME_NO_SANDBOX=1 if you only record pages you trust.'
    : `Chrome closed early. ${trouble.trim().split('\n').at(-1)}`)
  const closed = new Promise(ok => child.once('close', () => {
    gone = true
    for (const [, no] of waiting.values()) no(early())
    ok()
  }))
  child.on('error', e => { trouble = e.message })
  child.stderr.on('data', d => { trouble = (trouble + d).slice(-20000) })
  child.stdio[3].on('error', () => {})
  child.stdio[4].setEncoding('utf8').on('data', d => {
    const parts = (rest + d).split('\0')
    rest = parts.pop()
    for (const p of parts) {
      const m = JSON.parse(p)
      if (m.id) { const [ok, no] = waiting.get(m.id) ?? []; waiting.delete(m.id); m.error ? no?.(new Error(m.error.message)) : ok?.(m.result) }
      else if (m.sessionId === session) heard[m.method]?.(m.params)
    }
  })
  const send = (method, params = {}, to = session) => new Promise((ok, no) => {
    if (gone) return no(early())
    waiting.set(++id, [ok, no])
    child.stdio[3].write(JSON.stringify({ id, method, params, sessionId: to }) + '\0')
  })
  const stop = async () => {
    if (!gone) send('Browser.close', {}, undefined).catch(() => {})
    await Promise.race([closed, sleep(4000, null, { ref: false })])
    if (!gone) child.kill('SIGKILL')
    if (own) await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => {})
  }
  try {
    let page
    for (let n = 0; !page && n < 100; n++) { page = (await send('Target.getTargets')).targetInfos.find(t => t.type === 'page'); if (!page) await sleep(100) }
    if (!page) throw new Stop('Chrome did not open a page.')
    session = (await send('Target.attachToTarget', { targetId: page.targetId, flatten: true })).sessionId
  } catch (e) { await stop(); throw e }
  return { send, stop, closed, on: (method, f) => { heard[method] = f } }
}

/** Opens a normal window so that a person can sign in. Their session stays in the profile folder. */
export async function signIn(url, profile) {
  const chrome = await startChrome(url, { show: true, profile })
  await chrome.closed
  return { profile }
}

// Notes every sound that the page plays in an <audio> or <video>, also one that is never added to the page: what, when, and from where in the file.
const EARS = String.raw`(() => {
  if (window.__heard) return
  const heard = window.__heard = { list: [], files: {}, id: Math.random().toString(36).slice(2) }, open = new Map(), known = new WeakSet(), now = () => (performance.timeOrigin + performance.now()) / 1000
  const keep = src => heard.files[src] ??= fetch(src).then(r => r.ok ? r.blob() : null).then(b => b && new Promise(ok => { const f = new FileReader(); f.onload = () => ok(f.result.slice(f.result.indexOf(',') + 1)); f.readAsDataURL(b) })).catch(() => null)
  const end = m => { const s = open.get(m); if (s) { s.to = now(); open.delete(m) } }
  const begin = m => {
    end(m)
    const src = m.currentSrc || m.src
    if (!src || m.muted || !m.volume) return
    const s = { src, at: now(), from: m.currentTime, rate: m.playbackRate, volume: m.volume, to: null }
    open.set(m, s)
    heard.list.push(s)
    keep(src)
  }
  const know = m => { if (known.has(m)) return; known.add(m); m.addEventListener('playing', () => begin(m)); for (const e of ['pause', 'ended', 'waiting', 'seeking', 'emptied', 'ratechange', 'volumechange']) m.addEventListener(e, () => { const on = open.has(m); end(m); if (on && /change/.test(e)) begin(m) }) }
  const play = HTMLMediaElement.prototype.play
  HTMLMediaElement.prototype.play = function () { know(this); return play.apply(this, arguments) }
  document.addEventListener('playing', e => { if (e.target instanceof HTMLMediaElement && !known.has(e.target)) { know(e.target); begin(e.target) } }, true)
})()`

// Lives in every page: finds targets, glides, and draws the pointer that a recording would otherwise not show.
const HELPER = String.raw`(() => {
  if (window.top !== window || window.__tell) return
  const seen = e => { const r = e.getBoundingClientRect(), s = getComputedStyle(e); return r.width > 1 && r.height > 1 && s.visibility !== 'hidden' && s.opacity !== '0' }
  const words = e => [e.innerText, e.getAttribute('aria-label'), e.placeholder, e.title, e.alt, e.type === 'submit' || e.type === 'button' ? e.value : ''].map(t => (typeof t === 'string' ? t : '').replace(/\s+/g, ' ').trim())
  const find = on => {
    if (!on.startsWith('text=')) return [...document.querySelectorAll(on)].find(seen)
    const want = on.slice(5).replace(/\s+/g, ' ').trim().toLowerCase(), press = 'a,button,input,select,textarea,label,summary,[role=button],[role=tab]'
    const all = [...document.body.querySelectorAll('*')].filter(e => !/^(SCRIPT|STYLE)$/.test(e.tagName)), inside = e => { const r = e.getBoundingClientRect(); return r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth }
    for (const same of [t => t.toLowerCase() === want, t => t.toLowerCase().includes(want)]) {
      const hits = all.filter(e => words(e).some(same) && seen(e)), inner = hits.filter(e => !hits.some(o => o !== e && e.contains(o)))
      // What can be pressed comes first, then what is in the picture, then the order of the page.
      const e = [[1, 1], [1, 0], [0, 1], [0, 0]].map(([p, v]) => inner.find(e => (!p || e.closest(press)) && (!v || inside(e)))).find(Boolean)
      if (e) return e.closest(press) ?? e
    }
  }
  const box = e => { const r = e.getBoundingClientRect(); return [r.left, r.top, r.width, r.height] }
  const aim = ([x, y, w, h]) => [x + Math.min(w / 2, w - 4), y + h / 2]
  const scroller = e => { for (let p = e; p && p !== document.body; p = p.parentElement) if (p.scrollHeight > p.clientHeight + 4 && /auto|scroll/.test(getComputedStyle(p).overflowY)) return p; return document.scrollingElement }
  const glide = (box, by, ms) => new Promise(ok => {
    const from = box.scrollTop, start = performance.now()
    const go = now => { const k = Math.min(1, (now - start) / Math.max(1, ms)); box.scrollTo({ top: from + by * k * k * (3 - 2 * k), behavior: 'instant' }); k < 1 ? requestAnimationFrame(go) : ok() }
    requestAnimationFrame(go)
  })
  window.__tell = {
    find: on => { const e = find(on); return e ? box(e) : null },
    // Brings a target into view: only as far as needed for a click, to the upper part of the picture for a scroll.
    async show(on, ms, top) {
      let e, was, same = 0
      // Something that still moves, such as a page that scrolls by itself, would be missed by the click.
      for (let n = 0; n < 40 && same < 2; n++) {
        const now = (e = find(on)) && box(e).join()
        same = now && now === was ? same + 1 : 0
        was = now
        await new Promise(ok => setTimeout(ok, 50))
      }
      if (!e) return null
      const over = () => { const [x, y] = aim(box(e)), hit = document.elementFromPoint(x, y); return !hit || e.contains(hit) || hit.contains(e) || hit.closest('label')?.control === e ? null : (words(hit).find(Boolean) || hit.tagName.toLowerCase()).slice(0, 60) }
      // From the innermost box that scrolls out to the page: a list inside a dialog hides what is further down in it.
      for (let s = e, page; !page;) {
        s = scroller(s.parentElement ?? s); page = s === document.scrollingElement
        const r = e.getBoundingClientRect(), v = page ? { top: 0, bottom: innerHeight } : s.getBoundingClientRect()
        const from = v.bottom < 0 || v.top > innerHeight ? v.top : Math.max(0, v.top), to = v.bottom < 0 || v.top > innerHeight ? v.bottom : Math.min(innerHeight, v.bottom), H = to - from, room = Math.max(0, (H - r.height) / 2)
        const by = top ? r.top - from - Math.min(room, H * .12) : r.top < from || r.bottom > to || over() ? r.top - from - room : 0
        const left = Math.max(-s.scrollTop, Math.min(by, s.scrollHeight - s.clientHeight - s.scrollTop))
        if (Math.abs(left) > 3) await glide(s, left, ms)
      }
      return { box: box(e), aim: aim(box(e)), over: top ? null : over() }
    },
    // What a person does before typing over something.
    clear(on) { const e = find(on), t = e && (e.matches('input,textarea,[contenteditable]') ? e : e.control ?? e.querySelector('input,textarea,[contenteditable]')); if (!t) return; t.focus(); t.select ? t.select() : getSelection().selectAllChildren(t) },
    heard: () => ({ id: window.__heard?.id, list: window.__heard?.list ?? [] }),
    async file(src) { return await window.__heard?.files[src] ?? null },
    async by(px, ms) { await glide(scroller(document.elementFromPoint(innerWidth / 2, innerHeight / 2) ?? document.body), px, ms) },
    list: () => [...new Set([...document.querySelectorAll('a,button,[role=button],[role=tab],input,select,textarea,summary')].filter(e => seen(e)).map(e => words(e).find(Boolean)?.slice(0, 50)).filter(Boolean))].slice(0, 40),
    point(x, y, down) {
      if (!this.arrow?.isConnected) {
        const a = this.arrow = document.createElement('div')
        // Inside its own root, where the styles of the page do not reach.
        a.attachShadow({ mode: 'open' }).innerHTML = '<svg width="26" height="30" viewBox="0 0 26 30" style="position:absolute;left:0;top:0"><path d="M3 2v22l6-5 4 9 4-2-4-9h8z" fill="#111" stroke="#fff" stroke-width="2"/></svg>'
        a.popover = 'manual'
        a.setAttribute('aria-hidden', 'true')
        a.style.cssText = 'all:initial;position:fixed;inset:auto;left:0;top:0;width:0;height:0;overflow:visible;z-index:2147483647;pointer-events:none;display:block'
        document.documentElement.append(a)
      }
      const a = this.arrow
      try { if (down || !a.matches(':popover-open')) { a.hidePopover?.(); a.showPopover?.() } } catch {}
      a.style.transform = 'translate(' + (x - 3) + 'px,' + (y - 2) + 'px)'
      if (down) {
        const c = document.createElement('div')
        c.style.cssText = 'all:initial;pointer-events:none;position:absolute;left:-19px;top:-20px;width:44px;height:44px;box-sizing:border-box;border-radius:50%;border:3px solid #ff7a1a;background:#ff7a1a33'
        a.shadowRoot.prepend(c)
        c.animate([{ transform: 'scale(.3)', opacity: 1 }, { transform: 'scale(1.25)', opacity: 0 }], { duration: 520, easing: 'ease-out' }).onfinish = () => c.remove()
      }
    },
  }
  // A link to a new tab would leave the recording.
  addEventListener('click', e => { const a = e.target.closest?.('a[target]'); if (a) a.target = '_self' }, true)
})()`

const at = (step, n) => `step ${n}${step.do ? ` (${step.do}${step.on ? ` ${step.on}` : ''})` : ''}`

/**
 * Goes through the steps of a script. With `film`, moves like a person, waits for the voice and records; without it, hurries.
 * `lengths[i]` is how long line i is spoken. Returns when each step started, where it pointed, what covered that spot and a still after each step.
 */
export async function tour({ url, steps, before = [], width, height, lang, profile, lengths = [], film }) {
  const scale = width < 600 ? 2 : Math.min(2, Math.max(1, 1920 / width)), chrome = await startChrome('about:blank', { profile, lang, scale }), { send, on } = chrome
  const shots = [], cuts = [], sounds = new Map(), files = new Map(), done = [], started = () => Date.now() / 1000
  let mouse = [width * .55, height * .55], filming = false
  const call = async (code, patience = 8) => {        // the page may be changing under us, so try again until it answers
    for (const end = started() + patience; ;) {
      try {
        const r = await send('Runtime.evaluate', { expression: code, awaitPromise: true, returnByValue: true })
        if (!r.exceptionDetails) return r.result.value
        if (/SyntaxError/.test(r.exceptionDetails.exception?.className)) throw new Stop(`Chrome does not understand the target: ${r.exceptionDetails.exception.description.split('\n')[0]}`)
      } catch (e) { if (e instanceof Stop) throw e }
      if (started() > end) return null
      await sleep(100)
    }
  }
  const helper = (code, patience) => call(`${HELPER};__tell.${code}`, patience)
  // Nobody wants to watch a page load, so long waits lose their middle.
  const waited = from => { const now = started(); if (filming && now - from > LONG_WAIT + .3) cuts.push([from + LONG_WAIT * .6, now - LONG_WAIT * .4]) }
  const loaded = async () => {
    const from = started()
    await sleep(120)
    while (await call('document.readyState') !== 'complete' && started() - from < 8) await sleep(100)
    waited(from)
  }
  const go = async to => {
    for (let n = 1; ; n++) {
      const { errorText: why } = await send('Page.navigate', { url: to })
      if (!why) return loaded()
      if (n === 3) throw new Stop(`Cannot open ${to}: ${why}`)
      await sleep(1000)
    }
  }
  const move = (x, y, type = 'mouseMoved') => send('Input.dispatchMouseEvent', { type, x, y, ...(type !== 'mouseMoved' && { button: 'left', clickCount: 1 }) })
  // Collected often, because it is gone as soon as another page opens.
  const listen = async () => {
    const { id, list } = await helper('heard()', 1) ?? { list: [] }
    list.forEach((s, i) => sounds.set(id + i, s))
    for (const { src } of list) if (!files.has(src)) {
      const data = await helper(`file(${JSON.stringify(src)})`, 5)
      // A page may play files from elsewhere without being allowed to read them.
      files.set(src, data ? Buffer.from(data, 'base64') : /^https?:/.test(src) ? await fetch(src).then(async r => r.ok ? Buffer.from(await r.arrayBuffer()) : null).catch(() => null) : null)
    }
    return list
  }
  const point = (x, y, down = false) => helper(`point(${x},${y},${down})`)
  const glideTo = async (x, y) => {
    const [a, b] = mouse, far = Math.hypot(x - a, y - b), n = filming && far > 2 ? Math.round(16 + Math.min(26, far / 30)) : 1, begin = Date.now()
    for (let i = 1; i <= n; i++) {
      const k = i / n, e = k * k * (3 - 2 * k), p = [a + (x - a) * e, b + (y - b) * e]
      await Promise.all([move(...p), point(...p)])
      if (n > 1) await sleep(Math.max(0, begin + i * 20 - Date.now()))
    }
    mouse = [x, y]
  }
  const missing = async (step, n, target) => new Stop(`${at(step, n)}: there is no visible "${target}" on ${await call('location.href')}. The page offers: ${(await helper('list()'))?.join(' | ') || 'nothing to click'}`)
  const waitFor = async (step, n, target, patience) => {
    const from = started()
    let box
    while (!(box = await helper(`find(${JSON.stringify(target)})`)) && started() - from < patience) await sleep(120)
    if (!box) throw await missing(step, n, target)
    waited(from)
    return box
  }
  const act = async (step, n) => {
    const said = JSON.stringify(step.on ?? ''), ms = filming ? 1100 : 0
    let there = {}
    const before = film ? (await listen()).length : 0, began = started()
    if (step.do === 'open') await go(new URL(step.url, await call('location.href')).href)
    if (step.on) {
      await waitFor(step, n, step.on, 10)
      there = await helper(`show(${said},${ms},${step.do === 'scroll'})`)
      if (!there) throw await missing(step, n, step.on)
    }
    if (step.do === 'scroll' && !step.on) await helper(`by(${step.by * height},${ms * Math.max(1, Math.abs(step.by))})`)
    if (['click', 'hover', 'type'].includes(step.do)) {
      await glideTo(...there.aim)
      if (step.do !== 'hover') {
        if (filming) await sleep(140)
        await Promise.all([move(...mouse, 'mousePressed'), point(...mouse, true)])
        await sleep(filming ? 70 : 0)
        await move(...mouse, 'mouseReleased')
      }
    }
    if (step.do === 'type') { await helper(`clear(${said})`); if (filming) await sleep(200) }
    if (step.do === 'type') for (const c of step.text) { await send('Input.insertText', { text: c }); if (filming) await sleep(65) }
    if (step.do === 'press') {
      const key = { key: step.key === 'Space' ? ' ' : step.key, code: step.key, windowsVirtualKeyCode: KEYS[step.key], ...(step.key === 'Enter' && { text: '\r' }) }
      await send('Input.dispatchKeyEvent', { type: 'keyDown', ...key })
      await send('Input.dispatchKeyEvent', { type: 'keyUp', ...key })
    }
    if (step.do) await loaded()
    if (step.until) await waitFor(step, n, step.until, 90)
    await point(...mouse)
    if (step.listen && film) {        // stay quiet until the page has finished speaking
      let list = []
      while ((list = await listen()).length <= before && started() - began < 8) await sleep(100)
      if (list.length <= before) there = { ...there, silent: true }
      while (list.some(s => !s.to) && started() - began < 90) { await sleep(100); list = await listen() }
    }
    return there
  }
  try {
    await send('Page.enable')
    // Chrome films its window, not the page. A smaller window would cut the page off, so both get the same size.
    const { windowId } = await send('Browser.getWindowForTarget').catch(() => ({}))
    const [wide, high] = await call('[outerWidth - innerWidth, outerHeight - innerHeight]') ?? [0, 0]
    if (windowId) await send('Browser.setWindowBounds', { windowId, bounds: { width: width + wide, height: height + high } }).catch(() => {})
    await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: scale, mobile: width < 600 })
    await send('Page.addScriptToEvaluateOnNewDocument', { source: `${EARS};addEventListener('DOMContentLoaded',()=>{${HELPER}})` })
    await go(url)
    await sleep(1200)
    for (const [i, s] of before.entries()) await act(s, `${i + 1} of "before"`)
    let zero = 0
    if (film) {
      filming = true
      await point(...mouse)
      on('Page.screencastFrame', f => { send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => {}); shots.push([f.metadata.timestamp || started(), Buffer.from(f.data, 'base64')]) })
      await send('Page.startScreencast', { format: 'jpeg', quality: 92, maxWidth: width * scale, maxHeight: height * scale })
      for (let n = 0; !shots.length && n < 50; n++) { await sleep(40); await point(mouse[0], mouse[1] + n % 2) }
      zero = started()
      await sleep(300)
    }
    for (const [i, step] of steps.entries()) {
      const from = started(), cutBefore = cuts.length, { box, over, silent } = await act(step, i + 1)
      // Whatever was cut out of this step did not give the voice any time.
      const lost = cuts.slice(cutBefore).reduce((s, [a, b]) => s + b - a, 0), needs = Math.max(lengths[i] ? lengths[i] + .35 : step.do ? .5 : 0, 0)
      if (film) await sleep(1000 * (Math.max(0, needs - (started() - from - lost)) + (step.wait ?? 0)))
      else await sleep(350)
      done.push({ from, box, over, silent, still: film ? null : Buffer.from((await send('Page.captureScreenshot', { format: 'jpeg', quality: 80 })).data, 'base64') })
    }
    if (!film) return { done }
    await sleep(600)
    const end = started()
    await listen()
    await send('Page.stopScreencast')
    const inVideo = t => t - zero - cuts.reduce((s, [a, b]) => s + Math.max(0, Math.min(t, b) - a), 0)
    const heard = [...sounds.values()].map(s => ({ ...s, data: files.get(s.src), at: inVideo(s.at), length: inVideo(s.to ?? end) - inVideo(s.at) })).filter(s => s.at + s.length > 0 && s.length > .02)
    await save(shots, inVideo, inVideo(end), heard, film)
    return { done: done.map(d => ({ ...d, at: Math.max(0, inVideo(d.from)) })), pictures: shots.length, sounds: heard.filter(s => s.data).map(s => [Math.max(0, s.at), s.at + s.length]), unheard: [...new Set(heard.filter(s => !s.data).map(s => s.src.slice(0, 120)))] }
  } finally { await chrome.stop() }
}

/** Puts what the page played on one track, or returns null when it stayed silent. */
async function soundtrack(heard, seconds, dir) {
  const track = new Float32Array(Math.ceil(seconds * SOUND_RATE) * 2)
  let any = false
  for (const [i, { data, at, from, rate, volume, length }] of heard.entries()) {
    if (!data) continue
    const file = join(dir, `sound-${i}`)
    await writeFile(file, data)
    const [raw] = await ffmpeg(['-ss', from.toFixed(3), '-i', file, '-vn', '-af', `${rate === 1 ? '' : `atempo=${Math.min(4, Math.max(.5, rate))},`}atrim=duration=${length.toFixed(3)}`, '-f', 'f32le', '-ar', SOUND_RATE, '-ac', 2, '-']).catch(() => [Buffer.alloc(0)])
    const pcm = new Float32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + (raw.byteLength & ~7))), start = Math.round(at * SOUND_RATE) * 2
    for (let k = Math.max(0, -start); k < pcm.length && start + k < track.length; k++) track[start + k] += pcm[k] * volume
    any ||= pcm.length > 0
  }
  if (!any) return null
  const file = join(dir, 'sound.pcm'), format = ['-f', 'f32le', '-ar', SOUND_RATE, '-ac', 2]
  await writeFile(file, Buffer.from(track.buffer))
  // As loud as the narrator, so that nobody has to reach for the volume. Something very quiet stays quiet.
  return { from: [...format, '-i', file], gain: Math.min(15, await leveling(file, format)) }
}

async function save(pictures, inVideo, seconds, heard, file) {
  // A copy, because the last pictures still arrive while the first ones are written.
  const shots = [...pictures].sort((a, b) => a[0] - b[0])
  const dir = await mkdtemp(join(tmpdir(), 'screencast-'))
  try {
    let list = '', n = 0
    const times = shots.map(([t]) => Math.max(0, inVideo(t)))
    for (const [i, [, jpg]] of shots.entries()) {
      const lasts = (times[i + 1] ?? seconds) - times[i]
      if (lasts < .004) continue
      await writeFile(join(dir, `${n}.jpg`), jpg)
      list += `file '${n++}.jpg'\nduration ${lasts.toFixed(4)}\n`
    }
    await writeFile(join(dir, 'list.txt'), `ffconcat version 1.0\n${list}file '${n - 1}.jpg'\n`)
    const sound = await soundtrack(heard, seconds, dir)
    await ffmpeg(['-f', 'concat', '-i', join(dir, 'list.txt'), ...(sound ? [...sound.from, '-af', `volume=${sound.gain.toFixed(2)}dB,alimiter=limit=0.9:level=0`, '-c:a', 'aac', '-b:a', '192k'] : []), '-vf', 'fps=30,scale=trunc(iw/2)*2:trunc(ih/2)*2:out_color_matrix=bt709:out_range=tv,format=yuv420p', '-t', seconds.toFixed(3),
      '-c:v', 'libx264', '-preset', 'veryfast', '-crf', 16, '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv', '-movflags', '+faststart', file])
  } finally { await rm(dir, { recursive: true, force: true }) }
}
