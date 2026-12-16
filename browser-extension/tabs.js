// 完整地址只在本轮扩展进程内保留。相同路径的不同标签或不同查询不能共用选择凭证。
let benchTabs = new Map()
const TAPD_WORK = 'https://www.tapd.cn/tapd_fe/my/work'
const temporaryTabs = new Set()
const webOrigins = ['http://*/*', 'https://*/*']

async function authorizedOrigin(url, { sites, allSites }) {
  const origins = [url.protocol + '//' + url.hostname + '/*']
  if (!Array.isArray(sites) || !sites.includes(url.origin)) {
    // 跨站读取同时要求用户打开了开关，且浏览器仍保留全部网站权限。
    if (allSites !== true) return false
    origins.push(...webOrigins)
  }
  return chrome.permissions.contains({ origins }).catch(() => false)
}

async function tapdAuthorized() {
  const access = await chrome.storage.local.get(['sites', 'allSites']).catch(() => ({}))
  return authorizedOrigin(new URL(TAPD_WORK), access)
}

async function allowedTab(tab, access) {
  if (!Number.isInteger(tab?.id) || tab.id < 0 || tab.incognito || tab.discarded || !tab.url) return
  const url = URL.parse(tab.url)
  if (!url || !/^https?:$/.test(url.protocol) || url.username || url.password || url.hostname.includes('*')) return
  if (await authorizedOrigin(url, access)) return url
}

async function listTabs() {
  const access = await chrome.storage.local.get(['sites', 'allSites'])
  const options = new Map()
  const list = []
  for (const tab of await chrome.tabs.query({})) {
    if (temporaryTabs.has(tab.id)) continue
    const url = await allowedTab(tab, access)
    if (!url) continue
    const previous = benchTabs.get(tab.id)
    const id = previous?.href === url.href ? previous.id : crypto.randomUUID()
    options.set(tab.id, { id, href: url.href })
    const title = (tab.title || '').replace(/https?:\/\/\S+|[?#]\S+/gi, '')
      .replace(/(?:authorization|cookie|token|secret|password|api[_-]?key|口令|密码|密钥)\s*[:：=].*|bearer\s+\S+|\bsk-[\w-]{8,}/gi, '[已隐藏]')
      .trim().slice(0, 150)
    const position = (tab.active ? '当前窗口选中 · ' : '') + '标签 ' + (tab.index + 1)
    list.push({ id, title: title || url.hostname, url: url.origin + url.pathname, position })
  }
  benchTabs = options
  return list
}

async function collectTab(id, expectedUrl, signal) {
  const selection = [...benchTabs].find(([, entry]) => entry.id === id)
  if (!selection) throw new Error('标签页选择已失效，请刷新后重新选择。')
  const [tabId, entry] = selection
  const first = new URL(entry.href)
  if (expectedUrl !== first.origin + first.pathname) throw new Error('所选网页地址不一致，请重新选择。')
  return collectPages(tabId, first, signal)
}

async function collectTapd(signal) {
  if (!(await tapdAuthorized())) throw new Error('请先授权 TAPD 站点。')
  const tabs = await chrome.tabs.query({ active: true, windowType: 'normal' })
  const owner = tabs.find(tab => !tab.incognito && tab.windowId >= 0)
  if (!owner) throw new Error('请先打开普通浏览器窗口。')
  if (signal?.aborted) throw new Error('已取消。')
  const created = await chrome.tabs.create({ url: TAPD_WORK, active: false, windowId: owner.windowId })
  const tabId = created.id
  if (!Number.isInteger(tabId) || tabId < 0 || tabs.some(tab => tab.id === tabId)) throw new Error('未能创建 TAPD 后台标签页。')
  // 只管理本次新建的页。用户一旦激活它，即使又切回其他页，也不再读取或关闭。
  let claimed = created.active
  const activated = info => { if (info.tabId === tabId) claimed = true }
  chrome.tabs.onActivated.addListener(activated)
  temporaryTabs.add(tabId)
  try {
    return await collectPages(tabId, new URL(TAPD_WORK), signal, tab => {
      if (tab?.active) claimed = true
      return claimed
    })
  } finally {
    const tab = await chrome.tabs.get(tabId).catch(() => null)
    if (tab && !tab.active && !claimed) await chrome.tabs.remove(tabId).catch(() => {})
    chrome.tabs.onActivated.removeListener(activated)
    temporaryTabs.delete(tabId)
  }
}

async function collectPages(tabId, first, signal, claimed) {
  const check = tab => {
    if (signal?.aborted) throw new Error('已取消。')
    if (claimed?.(tab)) throw new Error('已接管 TAPD 标签页，已停止后台读取并保留该页。')
  }
  const sources = [], seen = new Set()
  let details = '', reason = '', truncated = false

  async function inspect(action, previous) {
    check()
    const tab = await chrome.tabs.get(tabId).catch(() => null)
    check(tab)
    const access = await chrome.storage.local.get(['sites', 'allSites']).catch(() => ({}))
    if (claimed && !sources.length && tab) {
      if (tab.pendingUrl && tab.pendingUrl !== first.href) throw new Error('TAPD 页面已跳转，请在浏览器确认登录状态。')
      if (tab.status === 'loading' && (!tab.url || tab.url === 'about:blank') &&
          !tab.incognito && !tab.discarded && await authorizedOrigin(first, access)) return { loading: true }
      if (tab.url !== first.href) throw new Error('无法访问 TAPD 我的工作，请确认登录状态和站点授权。')
    }
    const url = await allowedTab(tab, access)
    if (!url || url.origin !== first.origin) throw new Error('标签已失效、跨站或未获授权，请重新选择。')
    if ((!sources.length && url.href !== first.href) ||
        (action === 'next' && (url.href !== previous.url.href || tab.status === 'loading'))) {
      throw new Error('检测到未确认的页面跳转，已停止。')
    }
    if (tab.status === 'loading') return { loading: true }
    check()
    const frames = await chrome.scripting.executeScript({
      target: { tabId }, func: inspectPage,
      args: [action, first.origin, url.href, previous?.text || '', first.href, !!claimed]
    }).catch(() => null)
    check()
    const result = frames?.[0]?.result
    if (!result) throw new Error('无法访问标签页，页面可能已关闭或正在跳转。')
    if (result.blocked) throw new Error(result.blocked)
    return { ...result, url }
  }

  async function readStable() {
    let last, repeats = 0
    for (let i = 0; i < 24; i++) {
      if (i) await new Promise(resolve => setTimeout(resolve, 250))
      const current = await inspect('read')
      if (current.loading || !current.text) { last = null; repeats = 0; continue }
      // 有表格时按可见行判重，避免仅页码或导航文字变化就重复计数。
      const key = current.text.split('\n').filter(line => line.includes('\t')).join('\n') || current.text
      if (seen.has(key)) { last = null; repeats = 0; continue }
      repeats = last?.text === current.text && last.url.href === current.url.href && last.next === current.next ? repeats + 1 : 1
      last = current
      if (repeats === 3) {
        seen.add(key)
        return current
      }
    }
    if (sources.length) throw new Error('未确认翻页后出现新内容，可能重复或加载超时。')
    if (claimed) throw new Error('等待 TAPD 工作列表超时，请确认已登录且列表可见。')
    throw new Error('页面尚未加载稳定，请稍后重试。')
  }

  try {
    while (sources.length < 5) {
      const current = await readStable()
      const label = '第 ' + (sources.length + 1) + ' 页'
      const heading = (sources.length ? '\n\n' : '') + label + (current.title ? ' · ' + current.title : '') + '\n'
      const remaining = 16000 - details.length - heading.length
      if (remaining <= 0) { reason = '达到文字上限，未继续读取。'; break }
      details += heading + current.text.slice(0, remaining)
      sources.push(label + ' · ' + current.url.origin + current.url.pathname)
      truncated ||= current.partial || current.text.length > remaining
      if (!current.next) break
      if (sources.length === 5) { reason = '已达 5 页上限，仍有下一页。'; break }
      if (details.length >= 15800) { reason = '接近文字上限，未继续翻页。'; break }
      if (!(await inspect('next', current)).clicked) { reason = '未能确认下一页操作。'; break }
    }
  } catch (error) {
    check()
    if (!sources.length) throw error
    reason = error.message
  }
  check()
  const summary = (claimed ? 'TAPD 后台已读取 ' : '已读取 ') + sources.length + ' 页可见文字。' + (truncated ? '部分文字已截取。' : '') +
    (reason || '未检测到可用的下一页控件。') + '未核实列表总数。'
  return { summary, details, sources, partial: truncated || !!reason }
}
