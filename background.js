import { buildConfig, parseVless, extractKeys, countryOf, label, KEYS_URL, SOCKS_PORT } from './lib.js'

const HOST = 'com.vlessgate.xray'
const PROBE = 'https://cp.cloudflare.com/generate_204'
const IDLE = { status: 'off', server: null, since: null, latency: null, error: null, detail: null }

const native = msg =>
  new Promise(resolve =>
    chrome.runtime.sendNativeMessage(HOST, msg, reply => {
      if (chrome.runtime.lastError) resolve({ ok: false, missing: true, error: chrome.runtime.lastError.message })
      else resolve(reply || { ok: false, error: 'empty reply' })
    })
  )

const getState = async () => (await chrome.storage.local.get('state')).state || IDLE
const getSettings = async () => ({ ruDirect: true, ...(await chrome.storage.local.get('settings')).settings })

function drawIcon(on) {
  const images = {}
  for (const s of [16, 32, 48]) {
    const canvas = new OffscreenCanvas(s, s)
    const g = canvas.getContext('2d')
    const ink = on ? '#f2f2f2' : '#0b0b0b'
    const paper = on ? '#0b0b0b' : '#f2f2f2'
    g.fillStyle = paper
    g.strokeStyle = on ? '#f2f2f2' : '#0b0b0b'
    g.lineWidth = s * 0.09
    g.beginPath()
    g.roundRect(g.lineWidth / 2, g.lineWidth / 2, s - g.lineWidth, s - g.lineWidth, s * 0.22)
    g.fill()
    g.stroke()
    g.strokeStyle = ink
    g.lineWidth = s * 0.1
    g.lineCap = 'round'
    g.beginPath()
    g.arc(s / 2, s / 2 + s * 0.03, s * 0.24, -Math.PI / 2 + 0.7, -Math.PI / 2 - 0.7 + Math.PI * 2)
    g.moveTo(s / 2, s * 0.22)
    g.lineTo(s / 2, s * 0.5)
    g.stroke()
    images[s] = g.getImageData(0, 0, s, s)
  }
  return images
}

function paint(state) {
  chrome.action.setIcon({ imageData: drawIcon(state.status === 'on') })
  const title =
    state.status === 'on'
      ? `GATE — подключено: ${state.server?.country ?? ''} ${state.server?.name ?? ''}`
      : state.status === 'connecting'
        ? 'GATE — подключение…'
        : 'GATE — отключено'
  chrome.action.setTitle({ title })
}

async function setState(patch) {
  const next = { ...(await getState()), ...patch }
  await chrome.storage.local.set({ state: next })
  paint(next)
  return next
}

const pac = ruDirect =>
  `function FindProxyForURL(url, host) {
  if (isPlainHostName(host) || /\\.local$/.test(host) || /^(localhost|127\\.|10\\.|192\\.168\\.|172\\.(1[6-9]|2\\d|3[01])\\.)/.test(host)) return "DIRECT";
  ${ruDirect ? 'if (/\\.(ru|su|xn--p1ai)$/.test(host)) return "DIRECT";' : ''}
  return "SOCKS5 127.0.0.1:${SOCKS_PORT}";
}`

async function applyProxy(on) {
  if (!on) {
    await chrome.proxy.settings.clear({ scope: 'regular' })
    return
  }
  const { ruDirect } = await getSettings()
  await chrome.proxy.settings.set({
    value: { mode: 'pac_script', pacScript: { data: pac(ruDirect) } },
    scope: 'regular'
  })
}

async function probe() {
  for (let i = 0; i < 2; i++) {
    const t = performance.now()
    try {
      await fetch(`${PROBE}?t=${Date.now()}`, { mode: 'no-cors', cache: 'no-store', signal: AbortSignal.timeout(7000) })
      return Math.round(performance.now() - t)
    } catch {}
  }
  return null
}

async function teardown() {
  await applyProxy(false)
  await native({ cmd: 'stop' })
}

async function connect(link, meta = {}) {
  if ((await getState()).status === 'connecting') return { ok: false }

  let v
  try {
    v = parseVless(link)
  } catch {
    await setState({ ...IDLE, error: 'BAD_KEY' })
    return { ok: false }
  }

  const server = { link, name: v.name || v.host, country: countryOf(v.flagName), proto: label(v), ...meta }
  await setState({ ...IDLE, status: 'connecting', server })

  const started = await native({ cmd: 'start', config: buildConfig(v, SOCKS_PORT), port: SOCKS_PORT })
  if (!started.ok) {
    await applyProxy(false)
    await setState({
      ...IDLE,
      server,
      error: started.missing ? 'HOST_MISSING' : started.code || 'FAILED',
      detail: started.missing ? null : started.error || null
    })
    return { ok: false }
  }

  await applyProxy(true)
  const latency = await probe()
  if (latency == null) {
    await teardown()
    await setState({ ...IDLE, server, error: 'NO_REPLY' })
    return { ok: false }
  }

  await setState({ status: 'on', since: Date.now(), latency, error: null, detail: null })
  return { ok: true }
}

async function disconnect() {
  await teardown()
  await setState({ ...IDLE })
  return { ok: true }
}

async function refreshKeys() {
  try {
    const res = await fetch(`${KEYS_URL}?t=${Date.now()}`, { cache: 'no-store' })
    if (!res.ok) throw new Error(String(res.status))
    const keys = extractKeys(await res.json())
    await chrome.storage.local.set({ keys, keysAt: Date.now() })
    return { ok: true, count: keys.length }
  } catch {
    return { ok: false }
  }
}

async function reconcile() {
  const state = await getState()
  if (state.status === 'off') return paint(state)
  const hostState = state.status === 'on' ? await native({ cmd: 'status' }) : { running: false }
  if (hostState.running) {
    await applyProxy(true)
    return paint(state)
  }
  await teardown()
  await setState({ ...IDLE })
}

const handlers = {
  connect: m => connect(m.link, m.meta),
  disconnect,
  refresh: refreshKeys,
  hostcheck: () => native({ cmd: 'ping' })
}

chrome.runtime.onMessage.addListener((message, _sender, respond) => {
  const handler = handlers[message?.type]
  if (!handler) return false
  handler(message).then(respond)
  return true
})

chrome.runtime.onInstalled.addListener(() => {
  chrome.alarms.create('keys', { periodInMinutes: 30 })
  chrome.alarms.create('watch', { periodInMinutes: 1 })
  reconcile()
  refreshKeys()
})

chrome.runtime.onStartup.addListener(() => {
  chrome.alarms.create('keys', { periodInMinutes: 30 })
  chrome.alarms.create('watch', { periodInMinutes: 1 })
  reconcile()
})

chrome.alarms.onAlarm.addListener(async alarm => {
  if (alarm.name === 'keys') return refreshKeys()
  if (alarm.name !== 'watch') return
  const state = await getState()
  if (state.status !== 'on') return
  const hostState = await native({ cmd: 'status' })
  if (hostState.running) return
  await teardown()
  await setState({ ...IDLE, server: state.server, error: 'DEAD' })
})

chrome.storage.onChanged.addListener(async (changes, area) => {
  if (area !== 'local' || !changes.settings) return
  if ((await getState()).status === 'on') applyProxy(true)
})
