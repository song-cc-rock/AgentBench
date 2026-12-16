importScripts('reader.js', 'tabs.js')

let socket, pairing, connected = false
const endpoint = 'ws://127.0.0.1:18746'
const tasks = new Map()
chrome.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' })

async function signature(secret, text) {
  const bytes = new TextEncoder()
  const key = await crypto.subtle.importKey('raw', bytes.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const digest = await crypto.subtle.sign('HMAC', key, bytes.encode(text))
  return btoa(String.fromCharCode(...new Uint8Array(digest)))
}

// 另开临时连接，只验证桌面端对随机挑战的签名，保留原有连接。
function verifyKey(pairKey) {
  return new Promise(resolve => {
    const ws = new WebSocket(endpoint)
    const nonce = crypto.randomUUID()
    const timeout = setTimeout(() => { resolve(false); ws.close() }, 6000)
    ws.onopen = () => ws.send(JSON.stringify({ nonce }))
    ws.onclose = () => { clearTimeout(timeout); resolve(false) }
    ws.onmessage = async event => {
      try {
        const { challenge, proof } = JSON.parse(event.data)
        resolve(!!challenge && proof === await signature(pairKey, 'bench:' + nonce + challenge))
      } catch { resolve(false) }
      ws.close()
    }
  })
}

// 配对只由扩展弹窗发起。私钥留在工作线程，桌面端确认后才写入本地设置。
async function requestKey(reply) {
  const keys = await crypto.subtle.generateKey({
    name: 'RSA-OAEP', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256'
  }, false, ['encrypt', 'decrypt'])
  const der = await crypto.subtle.exportKey('spki', keys.publicKey)
  const digest = await crypto.subtle.digest('SHA-256', der)
  const code = String(new DataView(digest).getUint32(0) % 1000000).padStart(6, '0')
  const data = await new Promise(resolve => {
    const ws = new WebSocket(endpoint)
    const timeout = setTimeout(() => ws.close(), 25000)
    ws.onopen = () => ws.send(JSON.stringify({ type: 'enroll', key: btoa(String.fromCharCode(...new Uint8Array(der))) }))
    ws.onclose = () => {
      clearTimeout(timeout)
      resolve(null)
    }
    ws.onmessage = event => {
      try {
        const msg = JSON.parse(event.data)
        if (msg.type === 'pending' && msg.code === code && !pairing.code) {
          pairing.code = code
          return reply({ code })
        }
        if (msg.type === 'grant' && pairing.code === code) resolve(msg.data)
      } catch { resolve(null) }
      ws.close()
    }
  })
  if (!data) return
  const bytes = Uint8Array.from(atob(data), c => c.charCodeAt(0))
  return new TextDecoder().decode(await crypto.subtle.decrypt('RSA-OAEP', keys.privateKey, bytes))
}

async function enroll(added, reply) {
  if (pairing) return reply(pairing.code ? { code: pairing.code } : { error: '正在配对，请稍候。' })
  pairing = {}
  const site = new URL(TAPD_WORK)
  const permission = { origins: [site.protocol + '//' + site.hostname + '/*'] }
  try {
    if ((await chrome.storage.local.get('pairKey')).pairKey) return reply({ error: '已有连接，请检查工作台状态。' })
    const pairKey = await requestKey(reply)
    if (!pairing.code) return reply({ error: '请先在 AgentBench 打开「浏览器配置」，再点击连接。' })
    if (!/^[a-f0-9]{32}$/.test(pairKey) || (await chrome.storage.local.get('pairKey')).pairKey) return
    const allowed = await chrome.permissions.contains(permission)
    await chrome.storage.local.set({ pairKey, sites: allowed ? [site.origin] : [], allSites: false })
  } catch {
    if (!pairing.code) reply({ error: '连接失败，请重新尝试。' })
  } finally {
    // 桌面端发送授权后会立即断开，等解密和存储完成才判断本次权限是否仍被使用。
    try {
      if (added) {
        const { sites = [] } = await chrome.storage.local.get('sites')
        const used = sites.some(value => {
          const url = URL.parse(value)
          return url?.hostname === site.hostname && url.protocol === site.protocol
        })
        if (!used) await chrome.permissions.remove(permission)
      }
    } finally { pairing = null }
  }
}

async function reportAccess() {
  const tapd = await tapdAuthorized()
  if (connected && socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ type: 'access', tapd }))
}

async function connect() {
  const { pairKey } = await chrome.storage.local.get('pairKey')
  if (!pairKey || socket) return
  const ws = new WebSocket(endpoint)
  socket = ws
  const nonce = crypto.randomUUID()
  const send = data => { if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(data)) }
  ws.onopen = () => send({ nonce })
  ws.onclose = () => {
    if (socket !== ws) return
    socket = null
    connected = false
    for (const task of tasks.values()) task.abort()
    tasks.clear()
    setTimeout(connect, 3000)
  }
  ws.onmessage = async event => {
    if (ws !== socket) return
    try {
      const msg = JSON.parse(event.data)
      if (!connected) {
        if (!msg.challenge || msg.proof !== await signature(pairKey, 'bench:' + nonce + msg.challenge)) return ws.close()
        const proof = await signature(pairKey, 'extension:' + msg.challenge + nonce)
        const tapd = await tapdAuthorized()
        if (socket !== ws || ws.readyState !== WebSocket.OPEN) return
        send({ proof, tapd, browser: /Edg\//.test(navigator.userAgent) ? 'Edge' : 'Chrome' })
        connected = true
        return
      }
      if (msg.type === 'ping') return send({ type: 'pong' })
      if (msg.type === 'cancel') return tasks.get(msg.id)?.abort()
      if (!['list', 'read', 'tapd'].includes(msg.type)) return
      const task = new AbortController()
      tasks.set(msg.id, task)
      try {
        const data = msg.type === 'list' ? await listTabs() :
          msg.type === 'tapd' ? await collectTapd(task.signal) : await collectTab(msg.tab, msg.url, task.signal)
        send({ id: msg.id, data })
      } catch (error) {
        send({ id: msg.id, error: error.message })
      } finally {
        tasks.delete(msg.id)
      }
    } catch { ws.close() }
  }
}

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (sender.url !== chrome.runtime.getURL('popup.html')) return
  if (msg.type === 'status') { reply({ connected, code: pairing?.code }); connect() }
  if (msg.type === 'pair') {
    enroll(msg.added === true, reply).catch(() => reply({ error: '连接失败，请重新尝试。' }))
    return true
  }
  if (msg.type === 'verify') {
    verifyKey(msg.pairKey).then(valid => reply({ valid }), () => reply({ valid: false }))
    return true
  }
})
chrome.permissions.onRemoved.addListener(async () => {
  for (const task of tasks.values()) task.abort()
  const { sites = [], allSites } = await chrome.storage.local.get(['sites', 'allSites'])
  if (allSites && !await chrome.permissions.contains({ origins: webOrigins })) {
    await chrome.storage.local.set({ allSites: false })
  }
  const remaining = []
  for (const site of sites) {
    const url = new URL(site)
    const origins = [url.protocol + '//' + url.hostname + '/*']
    if (await chrome.permissions.contains({ origins })) remaining.push(site)
  }
  if (remaining.length < sites.length) await chrome.storage.local.set({ sites: remaining })
})
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local') return
  if (changes.sites || changes.allSites || changes.pairKey) for (const task of tasks.values()) task.abort()
  if (changes.sites || changes.allSites) reportAccess()
  if (changes.pairKey) {
    if (socket) socket.close()
    else connect()
  }
})
chrome.alarms.onAlarm.addListener(connect)
chrome.alarms.create('connect', { periodInMinutes: 1 })
connect()
