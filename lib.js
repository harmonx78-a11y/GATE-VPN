export const KEYS_URL = 'https://tiagorrg.github.io/vless-checker/keys.json'
export const SOCKS_PORT = 10808

const FLAG = /[\u{1F1E6}-\u{1F1FF}]{2}/u
const FLAG_G = /[\u{1F1E6}-\u{1F1FF}]{2}/gu

const NAMES = {
  LT: ['lithuania', 'литва', 'литов'],
  EE: ['estonia', 'эстони'],
  LV: ['latvia', 'латви'],
  FI: ['finland', 'финлянд'],
  DE: ['germany', 'германи', 'deutschland'],
  SE: ['sweden', 'швец'],
  NL: ['netherlands', 'нидерланд', 'holland', 'голланд'],
  PL: ['poland', 'польш'],
  RU: ['russia', 'росси', 'moscow', 'москв'],
  FR: ['france', 'франц'],
  GB: ['united kingdom', 'britain', 'англи', 'london'],
  US: ['united states', 'usa', 'сша', 'америк'],
  TR: ['turkey', 'турци'],
  KZ: ['kazakhstan', 'казахстан'],
  AM: ['armenia', 'армени'],
  GE: ['georgia', 'грузи'],
  CH: ['switzerland', 'швейцар'],
  AT: ['austria', 'австри'],
  CZ: ['czech', 'чех'],
  NO: ['norway', 'норвег'],
  DK: ['denmark', 'дани'],
  ES: ['spain', 'испани'],
  IT: ['italy', 'итали'],
  CA: ['canada', 'канад'],
  JP: ['japan', 'япони'],
  SG: ['singapore', 'сингапур'],
  HK: ['hong kong', 'гонконг']
}

const PING_FIELDS = ['ping', 'latency', 'delay', 'rtt', 'ms', 'time']
const WHITE = /white|бел|cidr/i

export function countryOf(...texts) {
  for (const t of texts) {
    const m = String(t ?? '').match(FLAG)
    if (m) return [...m[0]].map(c => String.fromCharCode(c.codePointAt(0) - 0x1f1e6 + 65)).join('')
  }
  for (const t of texts) {
    const s = String(t ?? '').toLowerCase()
    for (const [code, names] of Object.entries(NAMES)) if (names.some(n => s.includes(n))) return code
  }
  for (const t of texts) {
    const s = String(t ?? '').trim()
    if (/^[A-Z]{2}$/.test(s)) return s
  }
  return 'XX'
}

const decode = s => {
  try {
    return decodeURIComponent(s)
  } catch {
    return s
  }
}

export function parseVless(link) {
  const u = new URL(link.trim())
  if (u.protocol !== 'vless:' || !u.username) throw new Error('bad key')
  const q = k => u.searchParams.get(k) || ''
  const type = (q('type') || 'tcp').toLowerCase()
  const tag = decode(u.hash.slice(1))
  return {
    id: decode(u.username),
    host: u.hostname.replace(/^\[|\]$/g, ''),
    port: Number(u.port) || 443,
    name: tag.replace(FLAG_G, '').trim(),
    flagName: tag,
    type: type === 'raw' ? 'tcp' : type === 'splithttp' ? 'xhttp' : type,
    security: (q('security') || 'none').toLowerCase(),
    encryption: q('encryption') || 'none',
    flow: q('flow'),
    sni: q('sni') || q('peer'),
    fp: q('fp') || 'chrome',
    alpn: q('alpn'),
    pbk: q('pbk'),
    sid: q('sid'),
    spx: q('spx'),
    path: q('path'),
    hostHeader: q('host'),
    serviceName: q('serviceName'),
    mode: q('mode'),
    headerType: q('headerType'),
    insecure: ['1', 'true'].includes(q('allowInsecure') || q('insecure'))
  }
}

export function label(v) {
  if (v.security === 'reality') return 'REALITY'
  return v.security === 'tls' ? `${v.type.toUpperCase()}+TLS` : v.type.toUpperCase()
}

export function buildConfig(v, port = SOCKS_PORT) {
  const stream = { network: v.type, security: v.security }

  if (v.security === 'tls') {
    stream.tlsSettings = {
      serverName: v.sni || v.hostHeader || v.host,
      fingerprint: v.fp,
      alpn: v.alpn ? v.alpn.split(',') : undefined,
      allowInsecure: v.insecure || undefined
    }
  }

  if (v.security === 'reality') {
    stream.realitySettings = {
      serverName: v.sni,
      fingerprint: v.fp,
      publicKey: v.pbk,
      shortId: v.sid,
      spiderX: v.spx
    }
  }

  if (v.type === 'ws') {
    stream.wsSettings = {
      path: v.path || '/',
      headers: v.hostHeader ? { Host: v.hostHeader } : undefined
    }
  } else if (v.type === 'grpc') {
    stream.grpcSettings = { serviceName: v.serviceName, multiMode: v.mode === 'multi' }
  } else if (v.type === 'httpupgrade') {
    stream.httpupgradeSettings = { path: v.path || '/', host: v.hostHeader || undefined }
  } else if (v.type === 'xhttp') {
    stream.xhttpSettings = { path: v.path || '/', host: v.hostHeader || undefined, mode: v.mode || 'auto' }
  } else if (v.type === 'tcp' && v.headerType === 'http') {
    stream.tcpSettings = {
      header: {
        type: 'http',
        request: {
          path: [v.path || '/'],
          headers: { Host: v.hostHeader ? v.hostHeader.split(',') : [v.host] }
        }
      }
    }
  }

  return {
    log: { loglevel: 'warning' },
    inbounds: [
      {
        tag: 'in',
        listen: '127.0.0.1',
        port,
        protocol: 'socks',
        settings: { auth: 'noauth', udp: true }
      }
    ],
    outbounds: [
      {
        tag: 'proxy',
        protocol: 'vless',
        settings: {
          vnext: [
            {
              address: v.host,
              port: v.port,
              users: [{ id: v.id, encryption: v.encryption, flow: v.flow || undefined }]
            }
          ]
        },
        streamSettings: stream
      },
      { tag: 'direct', protocol: 'freedom' },
      { tag: 'block', protocol: 'blackhole' }
    ]
  }
}

const pingOf = meta => {
  for (const f of PING_FIELDS) {
    const n = Number(meta?.[f])
    if (meta?.[f] != null && Number.isFinite(n) && n > 0) return Math.round(n)
  }
  return null
}

function walk(node, path, out) {
  if (typeof node === 'string') {
    for (const link of node.match(/vless:\/\/[^\s"'<>]+/g) || []) out.push({ link, path, meta: {} })
  } else if (Array.isArray(node)) {
    node.forEach(n => walk(n, path, out))
  } else if (node && typeof node === 'object') {
    const link = Object.values(node).find(v => typeof v === 'string' && /^vless:\/\/\S+$/.test(v.trim()))
    if (link) out.push({ link: link.trim(), path, meta: node })
    else Object.entries(node).forEach(([k, v]) => walk(v, [...path, k], out))
  }
}

export function extractKeys(json) {
  const raw = []
  walk(json, [], raw)
  const seen = new Set()
  const list = []
  for (const { link, path, meta } of raw) {
    if (seen.has(link)) continue
    let v
    try {
      v = parseVless(link)
    } catch {
      continue
    }
    seen.add(link)
    const ctx = [...path, meta.mode, meta.list, meta.source, meta.category].map(x => String(x ?? '')).join(' ')
    list.push({
      link,
      name: v.name || v.host,
      host: v.host,
      port: v.port,
      proto: label(v),
      country: countryOf(v.flagName, meta.country, meta.country_code, meta.name, ...path),
      mode: WHITE.test(ctx) ? 'white' : 'vpn',
      ping: pingOf(meta)
    })
  }
  return list.sort((a, b) => (a.ping ?? 1e9) - (b.ping ?? 1e9))
}
