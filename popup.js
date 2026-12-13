const $ = selector => document.querySelector(selector)
const send = message => chrome.runtime.sendMessage(message)

const LABELS = { off: 'ОТКЛЮЧЕНО', connecting: 'ПОДКЛЮЧЕНИЕ', on: 'ПОДКЛЮЧЕНО' }
const GLYPHS = '█▓▒░/\\|<>-_01'
const MAX_ROWS = 120

const NOTICES = {
  HOST_MISSING: ['Хост Xray не установлен. В папке host выполни:', 'python install.py', 'Затем полностью перезапусти браузер.'],
  XRAY_MISSING: ['Не найден xray-core. Выполни ещё раз:', 'python install.py'],
  FAILED: ['Xray не запустился.'],
  NO_REPLY: ['Сервер не отвечает. Выбери другой.'],
  DEAD: ['Процесс Xray остановился. Подключись заново.'],
  BAD_KEY: ['Ключ не распознан.'],
  NOKEYS: ['Ключей пока нет. Нажми обновить.'],
  NOCLIP: ['В буфере нет ключа vless://']
}

const store = {
  keys: [],
  state: { status: 'off' },
  mode: 'vpn',
  country: 'ALL',
  selected: null,
  loading: true,
  local: null
}

const saveUi = () => chrome.storage.local.set({ ui: { mode: store.mode, country: store.country, selected: store.selected } })

function scramble(el, text) {
  clearInterval(el._timer)
  let step = 0
  el._timer = setInterval(() => {
    el.textContent = [...text].map((ch, i) => (i < step ? ch : GLYPHS[(Math.random() * GLYPHS.length) | 0])).join('')
    if (++step > text.length) {
      clearInterval(el._timer)
      el.textContent = text
    }
  }, 30)
}

const pad = n => String(n).padStart(2, '0')
const clock = ms => {
  const s = Math.max(0, Math.floor(ms / 1000))
  return `${pad(Math.floor(s / 3600))}:${pad(Math.floor((s % 3600) / 60))}:${pad(s % 60)}`
}

const level = ms => (ms == null ? 0 : ms < 80 ? 4 : ms < 150 ? 3 : ms < 300 ? 2 : 1)

function el(tag, props = {}, ...children) {
  const node = document.createElement(tag)
  for (const [k, v] of Object.entries(props)) {
    if (k === 'class') node.className = v
    else if (k === 'text') node.textContent = v
    else if (k.startsWith('on')) node.addEventListener(k.slice(2), v)
    else node.setAttribute(k, v)
  }
  node.append(...children)
  return node
}

const inMode = () => store.keys.filter(k => k.mode === store.mode)
const inView = () => inMode().filter(k => store.country === 'ALL' || k.country === store.country)

function renderNotice() {
  const box = $('#notice')
  const code = store.local || store.state.error
  const lines = NOTICES[code]
  if (!lines) {
    box.hidden = true
    return
  }
  box.replaceChildren(
    el('div', { text: lines[0] + (code === 'FAILED' && store.state.detail ? ` ${store.state.detail.slice(-160)}` : '') }),
    ...(lines[1] ? [el('code', { text: lines[1] })] : []),
    ...(lines[2] ? [el('div', { text: lines[2] })] : [])
  )
  box.hidden = false
}

function showLocal(code) {
  store.local = code
  renderNotice()
  clearTimeout(showLocal.t)
  showLocal.t = setTimeout(() => {
    store.local = null
    renderNotice()
  }, 4000)
}

function currentServer() {
  const s = store.state
  if (s.server && s.status !== 'off') return s.server
  const pick = store.keys.find(k => k.link === store.selected) || inView()[0]
  return pick || s.server
}

let lastStatus = null
function renderHero() {
  const { status, latency } = store.state
  const wasOn = document.body.classList.contains('on')
  const isOn = status === 'on'

  if (wasOn !== isOn) {
    document.body.classList.add('sw')
    setTimeout(() => document.body.classList.remove('sw'), 900)
  }
  document.body.classList.toggle('on', isOn)
  document.body.dataset.status = status

  if (lastStatus !== status) scramble($('#status'), LABELS[status])
  lastStatus = status

  const server = currentServer()
  $('#server').textContent = server ? `${server.country} · ${server.name} · ${server.proto}` : 'сервер не выбран'
  $('#latency').textContent = isOn && latency ? `${latency} ms` : '— ms'
  tick()
  renderNotice()
}

function tick() {
  const { status, since } = store.state
  $('#timer').textContent = status === 'on' && since ? clock(Date.now() - since) : '00:00:00'
}

function renderTabs() {
  document.querySelectorAll('.tabs button').forEach(b => b.classList.toggle('cur', b.dataset.mode === store.mode))
  $('.ink').style.transform = `translateX(${store.mode === 'vpn' ? 0 : 100}%)`
}

function renderChips() {
  const counts = {}
  inMode().forEach(k => (counts[k.country] = (counts[k.country] || 0) + 1))
  const codes = Object.keys(counts).sort((a, b) => counts[b] - counts[a])
  if (store.country !== 'ALL' && !counts[store.country]) store.country = 'ALL'

  const chip = (code, text, count) =>
    el(
      'button',
      {
        class: `chip${store.country === code ? ' cur' : ''}`,
        onclick: () => {
          store.country = code
          saveUi()
          renderChips()
          renderList()
        }
      },
      text,
      el('sup', { text: String(count) })
    )

  $('#chips').replaceChildren(
    chip('ALL', 'ВСЕ', inMode().length),
    ...codes.map(c => chip(c, c === 'XX' ? 'ПРОЧИЕ' : c, counts[c]))
  )
}

function renderList() {
  const box = $('#list')
  box.scrollTop = 0

  if (store.loading && !store.keys.length) {
    box.replaceChildren(
      ...Array.from({ length: 8 }, (_, i) => el('div', { class: 'sk', style: `--i:${i}` }, el('b', { style: `width:${40 + ((i * 37) % 50)}%` })))
    )
    return
  }

  const items = inView().slice(0, MAX_ROWS)
  if (!items.length) {
    box.replaceChildren(el('div', { class: 'empty', text: store.keys.length ? 'В этой категории ключей нет.' : 'Список ключей пуст.\nНажми обновить в углу.' }))
    return
  }

  box.replaceChildren(
    ...items.map((k, i) =>
      el(
        'button',
        {
          class: 'row',
          'data-link': k.link,
          style: `--i:${Math.min(i, 22)}`,
          onclick: () => connect(k)
        },
        el('span', { class: 'n', text: pad(i + 1) }),
        el('span', { class: 'cc', text: k.country === 'XX' ? '··' : k.country }),
        el('span', { class: 'nm', text: k.name }),
        el('span', { class: 'pr', text: k.proto }),
        el('span', { class: 'bars', 'data-l': String(level(k.ping)) }, el('i'), el('i'), el('i'), el('i')),
        el('span', { class: 'ms', text: k.ping ? String(k.ping) : '—' })
      )
    )
  )
  markActive()
}

function markActive() {
  const activeLink = store.state.status === 'off' ? null : store.state.server?.link
  document.querySelectorAll('.row').forEach((row, i) => {
    const active = row.dataset.link === activeLink
    row.classList.toggle('active', active)
    row.querySelector('.n').textContent = active ? '■' : pad(i + 1)
  })
}

async function connect(entry) {
  if (store.state.status === 'connecting') return
  store.selected = entry.link
  store.local = null
  saveUi()
  const meta = entry.country ? { name: entry.name, country: entry.country, proto: entry.proto } : {}
  await send({ type: 'connect', link: entry.link, meta })
}

function renderAll() {
  renderTabs()
  renderChips()
  renderList()
  renderHero()
}

async function refresh(force) {
  const btn = $('#refresh')
  btn.classList.add('busy')
  store.loading = true
  if (!store.keys.length) renderList()
  const res = await send({ type: 'refresh' })
  store.loading = false
  btn.classList.remove('busy')
  if (!res?.ok && !store.keys.length) showLocal('NOKEYS')
  if (force && res?.ok) renderList()
}

async function checkHost() {
  const res = await send({ type: 'hostcheck' })
  const node = $('#host')
  const ok = res?.ok && res.xray
  node.className = `host ${ok ? 'ok' : 'bad'}`
  node.textContent = ok ? 'XRAY' : res?.ok ? 'НЕТ XRAY' : 'НЕТ ХОСТА'
}

$('#power').addEventListener('click', () => {
  const { status } = store.state
  if (status === 'connecting') return
  if (status === 'on') return send({ type: 'disconnect' })
  const pick = store.keys.find(k => k.link === store.selected) || inView()[0]
  if (!pick) return showLocal('NOKEYS')
  connect(pick)
})

document.querySelectorAll('.tabs button').forEach(b =>
  b.addEventListener('click', () => {
    store.mode = b.dataset.mode
    store.country = 'ALL'
    saveUi()
    renderTabs()
    renderChips()
    renderList()
    renderHero()
  })
)

$('#refresh').addEventListener('click', () => refresh(true))
$('#notice').addEventListener('click', () => {
  store.local = null
  $('#notice').hidden = true
})

$('#ru').addEventListener('change', e => chrome.storage.local.set({ settings: { ruDirect: e.target.checked } }))

$('#paste').addEventListener('click', async () => {
  try {
    const text = await navigator.clipboard.readText()
    const link = text.match(/vless:\/\/\S+/)?.[0]
    if (!link) return showLocal('NOCLIP')
    connect({ link })
  } catch {
    showLocal('NOCLIP')
  }
})

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local') return
  if (changes.state) {
    store.state = changes.state.newValue || { status: 'off' }
    renderHero()
    markActive()
  }
  if (changes.keys) {
    store.keys = changes.keys.newValue || []
    store.loading = false
    renderChips()
    renderList()
    renderHero()
  }
})

setInterval(tick, 500)

;(async () => {
  const data = await chrome.storage.local.get(['keys', 'keysAt', 'state', 'settings', 'ui'])
  store.keys = data.keys || []
  store.state = data.state || { status: 'off' }
  store.mode = data.ui?.mode || 'vpn'
  store.country = data.ui?.country || 'ALL'
  store.selected = data.ui?.selected || null
  store.loading = !store.keys.length
  $('#ru').checked = data.settings?.ruDirect ?? true
  renderAll()
  checkHost()
  if (!data.keysAt || Date.now() - data.keysAt > 10 * 60 * 1000) refresh(false)
})()
