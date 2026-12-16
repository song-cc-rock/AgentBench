const { app, clipboard, safeStorage, shell } = require('electron')
const { randomBytes, randomUUID, createHmac, createHash, createPublicKey, publicEncrypt } = require('node:crypto')
const fs = require('node:fs')
const { BlockList, isIP } = require('node:net')
const os = require('node:os')
const path = require('node:path')
const { WebSocketServer, WebSocket } = require('ws')

const origin = 'chrome-extension://hkmpcfclibikoofpifabpgclegmoonep'
const peers = new Set()
let server, secret, failure, pending
let setupUntil = 0

function sign(text) {
  return createHmac('sha256', secret).update(text).digest('base64')
}

// 只有配置面板打开时才受理首次配对。核对数字来自扩展的一次性公钥。
function enroll(ws, encoded) {
  if (pending || Date.now() >= setupUntil || typeof encoded !== 'string' || encoded.length > 512) return ws.close()
  const der = Buffer.from(encoded, 'base64')
  const key = createPublicKey({ key: der, format: 'der', type: 'spki' })
  if (key.asymmetricKeyType !== 'rsa' || key.asymmetricKeyDetails.modulusLength !== 2048) return ws.close()
  const code = String(createHash('sha256').update(der).digest().readUInt32BE() % 1000000).padStart(6, '0')
  pending = { ws, key, code, id: randomUUID() }
  const expiry = setTimeout(() => ws.terminate(), 60000)
  ws.once('close', () => {
    clearTimeout(expiry)
    if (pending?.ws === ws) pending = null
  })
  ws.send(JSON.stringify({ type: 'pending', code }))
}

// 已配对的扩展每次重连都必须完成双向校验。
function pair(ws) {
  const challenge = randomUUID()
  const timeout = setTimeout(() => ws.terminate(), 6000)
  let nonce, heartbeat
  ws.on('error', () => ws.terminate())
  ws.on('close', () => {
    clearTimeout(timeout)
    clearInterval(heartbeat)
    peers.delete(ws)
  })
  ws.on('message', raw => {
    try {
      const msg = JSON.parse(raw)
      if (peers.has(ws)) {
        if (msg.type === 'access') ws.tapd = msg.tapd === true
        if (msg.id) ws.emit('reply', msg)
      } else if (pending?.ws === ws) {
        ws.terminate()
      } else if (!nonce && msg.type === 'enroll') {
        clearTimeout(timeout)
        enroll(ws, msg.key)
      } else if (!nonce && typeof msg.nonce === 'string' && msg.nonce.length === 36) {
        nonce = msg.nonce
        ws.send(JSON.stringify({ challenge, proof: sign('bench:' + nonce + challenge) }))
      } else if (nonce && msg.proof === sign('extension:' + challenge + nonce)) {
        clearTimeout(timeout)
        ws.tapd = typeof msg.tapd === 'boolean' ? msg.tapd : undefined
        ws.browser = msg.browser === 'Edge' ? 'Edge' : 'Chrome'
        ws.profile = randomUUID()
        peers.add(ws)
        heartbeat = setInterval(() => ws.send('{"type":"ping"}'), 18000)
      } else ws.terminate()
    } catch { ws.terminate() }
  })
}

function startBrowser(create = false) {
  if (server) return
  const file = path.join(app.getPath('userData'), 'browser-link.bin')
  if (!create && !fs.existsSync(file)) return
  try {
    if (fs.existsSync(file)) secret = safeStorage.decryptString(fs.readFileSync(file))
    else {
      secret = randomBytes(16).toString('hex')
      fs.writeFileSync(file, safeStorage.encryptString(secret), { flag: 'wx' })
    }
    server = new WebSocketServer({
      host: '127.0.0.1', port: 18746, maxPayload: 256 * 1024,
      verifyClient: info => info.origin === origin
    })
    server.on('connection', pair)
    server.on('error', () => { failure = '浏览器连接端口不可用，请关闭其他 AgentBench 窗口后重新启动。' })
  } catch { failure = '无法读取本机加密的浏览器连接码。' }
}

async function browserSettings(action) {
  if (action === 'folder') {
    const root = app.isPackaged ? process.resourcesPath : path.join(__dirname, '..')
    if (await shell.openPath(path.join(root, 'browser-extension'))) throw new Error('无法打开扩展目录。')
  }
  if (action === 'copy' || action === 'setup') startBrowser(true)
  if (failure) throw new Error(failure)
  if (action === 'setup') setupUntil = Date.now() + 6000
  if (action === 'close') {
    setupUntil = 0
    pending?.ws.close()
  }
  if (action?.approve) {
    if (pending?.id !== action.approve || Date.now() >= setupUntil || pending.ws.readyState !== WebSocket.OPEN) {
      throw new Error('配对请求已过期，请重新点击扩展中的连接按钮。')
    }
    const { key, ws } = pending
    const encrypted = publicEncrypt({ key, oaepHash: 'sha256' }, Buffer.from(secret))
    pending = null
    ws.send(JSON.stringify({ type: 'grant', data: encrypted.toString('base64') }))
    ws.close()
  }
  if (action === 'copy') clipboard.writeText(secret)
  const clients = [...peers]
  return {
    connected: clients.length > 0, tapd: clients.some(ws => ws.tapd),
    legacy: clients.some(ws => ws.tapd === undefined),
    pending: pending && { code: pending.code, id: pending.id }
  }
}

function call(ws, command, signal) {
  signal.throwIfAborted()
  if (ws.readyState !== WebSocket.OPEN) throw new Error('浏览器已断开。')
  const id = randomUUID()
  return new Promise((resolve, reject) => {
    function finish(error, data) {
      clearTimeout(timer)
      ws.off('reply', reply)
      ws.off('close', close)
      signal.removeEventListener('abort', abort)
      if (error) reject(new Error(error))
      else resolve(data)
    }
    function reply(msg) {
      if (msg.id === id) finish(msg.error, msg.data)
    }
    function abort() {
      if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'cancel', id }))
      finish(signal.aborted ? '已取消。' : '浏览器响应超时，请重新打开扩展。')
    }
    const close = () => finish('浏览器已断开，请检查扩展连接。')
    const timer = setTimeout(abort, command.type === 'list' ? 5000 : 45000)
    ws.on('reply', reply)
    ws.once('close', close)
    signal.addEventListener('abort', abort, { once: true })
    ws.send(JSON.stringify({ ...command, id }))
  })
}

// 站点授权只决定能否读取。本机服务的内容仍需确认后才发给模型。
function isRemotePage(address) {
  const url = URL.parse(address)
  if (!url || !['http:', 'https:'].includes(url.protocol) || url.username || url.password) return false
  const host = url.hostname.replace(/^\[|\]$|\.$/g, '')
  const family = isIP(host)
  if (!family) {
    const machine = os.hostname().toLowerCase().split('.')[0]
    return host.includes('.') && !host.endsWith('.localhost') && host.split('.')[0] !== machine
  }
  const local = new BlockList()
  local.addSubnet('127.0.0.0', 8)
  local.addAddress('0.0.0.0')
  local.addAddress('::', 'ipv6')
  local.addAddress('::1', 'ipv6')
  for (const addresses of Object.values(os.networkInterfaces())) {
    for (const { address, family } of addresses) local.addAddress(address, family.toLowerCase())
  }
  return !local.check(host, family === 6 ? 'ipv6' : 'ipv4')
}

async function findPage(prompt, address, request, signal) {
  const target = URL.parse(address)
  const tapd = /tapd/i.test(prompt)
  const workUrl = 'https://www.tapd.cn/tapd_fe/my/work'
  const background = tapd && (!target || target.href === workUrl) && !/当前页|当前标签|已打开|这个页面/.test(prompt)
  const candidates = []
  while (true) {
    signal.throwIfAborted()
    // 只发送固定动作。扩展在本地决定地址，模型无法指定临时页的目标。
    if (background) {
      const ready = [...peers].filter(ws => ws.tapd)
      if (!ready.length) {
        await request({ kind: 'browser', missingTab: peers.size > 0 })
        continue
      }
      let client = ready[0]
      if (ready.length > 1) {
        const tabs = ready.map((ws, i) => ({
          id: ws.profile, title: ws.browser + ' · TAPD 我的工作', position: '连接 ' + (i + 1), url: workUrl
        }))
        const id = await request({ kind: 'tabs', tabs, allowPublic: false, background: true })
        client = ready.find(ws => ws.profile === id)
        if (!client) throw new Error('请选择要使用的浏览器。')
      }
      return { url: workUrl, read: () => call(client, { type: 'tapd' }, signal) }
    }
    for (const ws of peers) {
      const tabs = await call(ws, { type: 'list' }, signal)
      for (const tab of tabs) {
        const url = URL.parse(tab.url)
        if (!url) continue
        if (target && tab.url !== target.origin + target.pathname) continue
        if (!target && tapd && !/(^|\.)tapd\./i.test(url.hostname) && !/\btapd\b/i.test(tab.title)) continue
        candidates.push({ ...tab, ws })
      }
    }
    if (candidates.length) break
    if (!tapd) return null
    // 在同一次工具调用里等待用户配对或授权。独立窗口没有 TAPD 登录态。
    await request({ kind: 'browser', missingTab: peers.size > 0 })
  }
  // 指令未指定站点，或存在多个候选页时，不能替用户猜测项目。
  let item = candidates[0]
  if (candidates.length > 1 || (!tapd && !target) || target?.search || target?.hash) {
    const tabs = candidates.map(({ id, title, url, position }) => ({ id, title, url, position }))
    const id = await request({ kind: 'tabs', tabs, allowPublic: !tapd })
    if (id === '' && !tapd) return null
    item = candidates.find(tab => tab.id === id)
    if (!item) throw new Error('请选择已授权的标签页。')
  }
  return { url: item.url, read: () => call(item.ws, { type: 'read', tab: item.id, url: item.url }, signal) }
}

module.exports = { startBrowser, browserSettings, findPage, isRemotePage }
