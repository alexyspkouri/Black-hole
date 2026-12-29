// Starts a private headless Chrome/Edge, hands a tiny DevTools client to fn, then closes only that browser.
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, rmSync } from 'node:fs'
import { resolve } from 'node:path'

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

export async function withBrowser(fn) {
  const exe = [
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    '/usr/local/bin/google-chrome',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
  ].find(existsSync)
  if (!exe) throw new Error('No Chrome or Edge found')

  const profile = resolve('.tmp', `chrome-${process.pid}`)
  mkdirSync(profile, { recursive: true })
  const port = 9300 + (process.pid % 500)
  const child = spawn(exe, ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check', '--hide-scrollbars', '--disable-extensions', '--disable-background-networking', 'about:blank'], { stdio: 'ignore' })
  try {
    let tabs
    for (let i = 0; i < 60 && !tabs; i++) {
      await sleep(200)
      tabs = await fetch(`http://127.0.0.1:${port}/json`).then((r) => r.json()).catch(() => null)
    }
    const ws = new WebSocket(tabs.find((t) => t.type === 'page').webSocketDebuggerUrl)
    await new Promise((r) => ws.addEventListener('open', r))
    let id = 0
    const wait = new Map()
    const logs = []
    ws.addEventListener('message', (m) => {
      const d = JSON.parse(m.data)
      if (d.id) wait.get(d.id)?.(d.result ?? d)
      if (d.method === 'Runtime.consoleAPICalled' && ['error', 'warning'].includes(d.params.type)) logs.push(d.params.args.map((a) => a.value ?? a.description).join(' ').slice(0, 1500))
      if (d.method === 'Runtime.exceptionThrown') logs.push('EXCEPTION ' + (d.params.exceptionDetails.exception?.description ?? d.params.exceptionDetails.text))
    })
    const send = (method, params = {}) => new Promise((r) => { wait.set(++id, r); ws.send(JSON.stringify({ id, method, params })) })
    const js = async (expression) => {
      const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
      if (r.exceptionDetails) logs.push('EVAL ' + JSON.stringify(r.exceptionDetails.exception?.description))
      return r.result?.value
    }
    await send('Runtime.enable')
    await send('Page.enable')
    const open = async (url, w, h, mobile) => {
      logs.length = 0
      await send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: mobile ? 2 : 1, mobile })
      await send('Emulation.setTouchEmulationEnabled', { enabled: mobile })
      await send('Page.navigate', { url })
      const t0 = Date.now()
      let ready = false
      while (!ready && Date.now() - t0 < 45000) {
        await sleep(60)
        ready = await js('!!(window.__lab && !document.querySelector(".loading") && window.__lab.lab.renderer?.gl.info.render.frame > 3)')
      }
      if (!ready) logs.push('page never became ready')
      return Date.now() - t0
    }
    await fn({ send, js, logs, open })
    await send('Browser.close').catch(() => {})
  } finally {
    await sleep(500)
    if (child.exitCode === null) child.kill()
    await sleep(300)
    rmSync(profile, { recursive: true, force: true, maxRetries: 8, retryDelay: 250 })
  }
}
