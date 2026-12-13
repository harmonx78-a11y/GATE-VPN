const KEY = /^vless:\/\/\S+$/

const keyOf = node => (node.matches('input,textarea') ? node.value : node.textContent).trim()

function attach(node, link) {
  node.dataset.gate = '1'
  const button = document.createElement('button')
  button.textContent = 'ПОДКЛЮЧИТЬ'
  button.style.cssText =
    'margin:0 0 0 8px;padding:4px 9px;border:1px solid #0b0b0b;background:#0b0b0b;color:#f2f2f2;' +
    'font:700 10.5px/1.2 ui-monospace,Consolas,monospace;letter-spacing:.12em;cursor:pointer;vertical-align:middle'
  button.addEventListener('click', async event => {
    event.preventDefault()
    event.stopPropagation()
    button.textContent = 'ПОДКЛЮЧЕНИЕ…'
    button.disabled = true
    const res = await chrome.runtime.sendMessage({ type: 'connect', link })
    button.textContent = res?.ok ? 'ПОДКЛЮЧЕНО' : 'ОШИБКА'
    setTimeout(() => {
      button.textContent = 'ПОДКЛЮЧИТЬ'
      button.disabled = false
    }, 2500)
  })
  node.after(button)
}

function scan() {
  for (const node of document.querySelectorAll('input,textarea,body *')) {
    if (node.dataset.gate || node.firstElementChild) continue
    const link = keyOf(node)
    if (KEY.test(link)) attach(node, link)
  }
}

let timer
new MutationObserver(() => {
  clearTimeout(timer)
  timer = setTimeout(scan, 300)
}).observe(document.documentElement, { childList: true, subtree: true })

scan()
