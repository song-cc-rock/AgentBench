const byId = id => document.getElementById(id)
const authorize = byId('authorize')
const authorizeTapd = byId('authorize-tapd')
const allSwitch = byId('all-sites')
const allWeb = { origins: ['http://*/*', 'https://*/*'] }
const tapd = 'https://www.tapd.cn'
const message = byId('message')
const pairForm = byId('pair-form')
const keyInput = byId('pair-key')
const validKey = /^[a-f0-9]{32}$/
const validCode = /^\d{6}$/
let current
let sites = []
let allSites = false
let paired = false
let pairing = false

function siteOrigin(address) {
  const url = URL.parse(address)
  if (url && ['http:', 'https:'].includes(url.protocol) && !url.hostname.includes('*')) return url.origin
}

// 浏览器的主机权限不区分端口，工作台按完整来源分别授权。
function pattern(origin) {
  const url = new URL(origin)
  return url.protocol + '//' + url.hostname + '/*'
}

function drawPairing(code) {
  const waiting = !paired && validCode.test(code)
  const granted = paired && (allSites || sites.includes(tapd))
  byId('tapd-setup').hidden = granted
  byId('pair-code').textContent = waiting ? code : ''
  byId('pair-check').hidden = !waiting
  byId('guide').hidden = paired || waiting
  authorizeTapd.disabled = waiting || pairing || granted
  authorizeTapd.textContent = waiting ? '等待工作台确认' : pairing ? '正在连接…'
    : granted ? 'TAPD 已授权' : paired ? '授权 TAPD' : '连接并授权 TAPD'
  byId('reconnect').textContent = !pairForm.hidden ? '收起' : paired ? '重新配对' : '手动配对'
}

function drawSites(code = byId('pair-code').textContent) {
  allSwitch.checked = allSites
  allSwitch.disabled = !paired || pairing
  byId('site-options').hidden = !paired || allSites
  const list = byId('sites')
  list.replaceChildren()
  byId('empty').hidden = sites.length > 0
  authorize.disabled = !paired || !current || sites.includes(current)
  authorize.textContent = sites.includes(current) ? '此站点已授权' : '授权此站点'
  drawPairing(code)
  for (const origin of sites) {
    const item = document.createElement('li')
    const label = document.createElement('span')
    label.textContent = origin
    const remove = document.createElement('button')
    remove.textContent = '撤销'
    remove.dataset.origin = origin
    remove.onclick = () => revoke(origin)
    item.append(label, remove)
    list.append(item)
  }
}

async function saveSites(next) {
  await chrome.storage.local.set({ sites: next })
  sites = next
  drawSites()
}

async function revoke(origin) {
  message.textContent = ''
  try {
    await saveSites(sites.filter(site => site !== origin))
    const host = pattern(origin)
    if (!sites.some(site => pattern(site) === host)) {
      await chrome.permissions.remove({ origins: [host] })
    }
  } catch {
    message.textContent = '撤销未完全生效，请检查扩展的站点权限。'
  }
}

async function grant(origin) {
  if (!origin || pairing || allSites || (!paired && origin !== tapd) || (paired && sites.includes(origin))) return
  message.textContent = ''
  pairing = true
  allSwitch.disabled = true
  authorizeTapd.disabled = true
  authorize.disabled = true
  let code = ''
  const permission = { origins: [pattern(origin)] }
  let added = false
  try {
    // 必须在用户点击时申请权限，首次连接由后台在桌面确认后写入授权站点。
    const quick = !paired
    const [existing, allowed] = await Promise.all([
      quick && chrome.permissions.contains(permission),
      chrome.permissions.request(permission)
    ])
    if (!allowed) message.textContent = '未授予此站点权限。'
    else if (!quick) await saveSites([...sites, origin])
    else {
      added = !existing
      const reply = await chrome.runtime.sendMessage({ type: 'pair', added })
      if (validCode.test(reply?.code)) code = reply.code
      else message.textContent = reply?.error || '请在工作台打开「浏览器配置」后重试。'
    }
  } catch {
    // 后台未收到配对请求时，弹窗负责收回刚申请的权限。
    if (added && !sites.some(site => pattern(site) === permission.origins[0])) {
      await chrome.permissions.remove(permission).catch(() => {})
    }
    message.textContent = '连接或授权失败，请检查工作台和扩展权限。'
  } finally {
    pairing = false
    drawSites(code)
  }
}

authorize.onclick = () => grant(current)
authorizeTapd.onclick = () => grant(tapd)

allSwitch.onchange = async () => {
  const enable = allSwitch.checked
  message.textContent = ''
  allSwitch.disabled = true
  try {
    if (enable && !await chrome.permissions.request(allWeb)) {
      message.textContent = '未授予所有网站权限，仍按站点授权。'
      return
    }
    // 关闭时先收紧工作台的读取范围，原有逐站授权单独保存。
    await chrome.storage.local.set({ allSites: enable })
    allSites = enable
    if (!enable) await chrome.permissions.remove(allWeb)
  } catch {
    message.textContent = '未能更新全部权限，请检查浏览器的扩展设置。'
  } finally {
    drawSites()
  }
}

async function status() {
  const reply = await chrome.runtime.sendMessage({ type: 'status' }).catch(() => null)
  const connected = !!reply?.connected
  byId('status').textContent = connected ? '桌面端已连接' : '桌面端未连接'
  byId('status').classList.toggle('connected', connected)
  if (!pairing) drawPairing(reply?.code)
}

function showPairForm(visible) {
  pairForm.hidden = !visible
  byId('reconnect').setAttribute('aria-expanded', String(visible))
  keyInput.value = ''
  drawPairing(byId('pair-code').textContent)
  if (visible) keyInput.focus()
}

byId('reconnect').onclick = () => showPairForm(pairForm.hidden)

pairForm.onsubmit = async event => {
  event.preventDefault()
  const save = byId('save-pair')
  if (save.disabled) return
  const pairKey = keyInput.value.trim()
  if (!validKey.test(pairKey)) {
    message.textContent = '请输入 32 位连接码，仅含数字和小写字母 a 至 f。'
    keyInput.focus()
    return
  }
  save.disabled = true
  try {
    const saved = await chrome.storage.local.get('pairKey')
    if (saved.pairKey && saved.pairKey !== pairKey) {
      message.textContent = '正在验证新连接码…'
      const reply = await chrome.runtime.sendMessage({ type: 'verify', pairKey }).catch(() => null)
      if (!reply?.valid) {
        message.textContent = '未更换连接，请核对新连接码并确认工作台已打开。'
        return
      }
      const origins = [...new Set(sites.map(pattern))]
      if (allSites) origins.push(...allWeb.origins)
      await chrome.storage.local.set({ pairKey, sites: [], allSites: false })
      message.textContent = '已更换连接码，请重新授权站点。'
      if (origins.length) {
        await chrome.permissions.remove({ origins }).catch(() => {
          message.textContent = '已更换连接码并清空授权，请检查浏览器中残留的站点权限。'
        })
      }
    } else {
      await chrome.storage.local.set({ pairKey })
      message.textContent = ''
    }
    showPairForm(false)
    await status()
  } catch {
    message.textContent = '连接码保存失败，请重新配对。'
  } finally {
    save.disabled = false
  }
}

async function init() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true })
  current = tab && !tab.incognito ? siteOrigin(tab.url) : undefined
  byId('current-site').textContent = current || '请在普通窗口打开 HTTP 或 HTTPS 网页'
  const saved = await chrome.storage.local.get({ sites: [], pairKey: '', allSites: false })
  paired = validKey.test(saved.pairKey)
  allSites = paired && saved.allSites === true && await chrome.permissions.contains(allWeb)
  for (const site of saved.sites) {
    if (site && siteOrigin(site) === site && await chrome.permissions.contains({ origins: [pattern(site)] })) sites.push(site)
  }
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local' || (!changes.sites && !changes.pairKey && !changes.allSites)) return
    if (changes.sites) sites = changes.sites.newValue || []
    if (changes.allSites) allSites = changes.allSites.newValue === true
    if (changes.pairKey) paired = validKey.test(changes.pairKey.newValue)
    drawSites()
  })
  drawSites()
  await status()
  setInterval(status, 2000)
}

init().catch(() => { message.textContent = '无法读取扩展设置，请重新打开弹窗。' })
