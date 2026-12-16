const { BrowserWindow } = require('electron')
const { randomUUID } = require('node:crypto')
const { setTimeout: delay } = require('node:timers/promises')

// 在独立脚本环境中只读取已渲染的文字，不拼接网址、指令或模型输出。
function snapshot() {
  const visible = el => el?.checkVisibility({ opacityProperty: true, visibilityProperty: true })
  const title = document.title.trim()
  const text = visible(document.body) ? document.body.innerText.trim() : ''
  const heading = document.querySelector('h1')
  const gate = /^(?:请先登录|(?:用户)?登录(?:$|[\s|·-])|安全验证|访问受限|禁止访问|页面不存在|网页无法访问|sign in\b|log ?in\b|access denied|just a moment|not found|(?:401|403|404|5\d\d)\b)/i
  if ([...document.querySelectorAll('input[type=password]')].some(visible) ||
      [title, visible(heading) && heading.innerText.trim(), text.split('\n', 1)[0]].some(line => gate.test(line))) {
    return { error: '网页要求登录、验证或提示访问错误，未读取正文。' }
  }
  const pending = /^(?:(?:正在)?(?:数据|页面|内容)?加载(?:中)?(?:[，,]?\s*请稍候)?|请稍候|loading|please wait)[.。…\s]*$/i
  const main = document.querySelector('main')
  if (!text || pending.test(text) || (visible(main) && pending.test(main.innerText.trim()))) return { loading: true }
  // innerText 保留表格的行和制表符。长页面另留一段给首个可见表格。
  const full = (title ? title + '\n\n' : '') + text
  const partial = full.length > 5500
  const table = partial && [...document.querySelectorAll('table')].find(visible)?.innerText.trim()
  const extra = table ? '\n\n表格摘录\n' + table.slice(0, 1350) : ''
  return { details: full.slice(0, 5500 - extra.length) + extra, partial }
}

async function readPage(urlString, signal) {
  const target = URL.parse(urlString)
  if (!target || !['http:', 'https:'].includes(target.protocol) || target.username || target.password) {
    throw new Error('请确认网页地址不含账号、密码且使用 HTTP 或 HTTPS。')
  }
  if (signal?.aborted) throw new Error('已取消。')
  const win = new BrowserWindow({
    show: false, width: 1280, height: 900,
    webPreferences: {
      partition: 'page-' + randomUUID(), contextIsolation: true, sandbox: true,
      nodeIntegration: false, disableDialogs: true, devTools: false
    }
  })
  const page = win.webContents
  const session = page.session
  const { promise: interrupted, reject: stop } = Promise.withResolvers()
  const timer = setTimeout(stop, 20000)
  signal?.addEventListener('abort', stop, { once: true })
  let status, data, networkError
  let redirected = false
  function block(event) {
    event.preventDefault()
    if (event.isMainFrame) redirected = true
  }
  try {
    session.setPermissionCheckHandler(() => false)
    session.setPermissionRequestHandler((_, __, allow) => allow(false))
    session.on('will-download', event => event.preventDefault())
    page.setWindowOpenHandler(() => ({ action: 'deny' }))
    page.on('login', (event, _, __, reply) => { event.preventDefault(); reply() })
    page.on('will-frame-navigate', block)
    page.on('will-redirect', block)
    page.on('did-navigate', (_, __, code) => { status = code })
    page.on('did-fail-load', (_, code, description, _url, mainFrame) => {
      if (mainFrame) networkError = code === -102 ? 'ERR_CONNECTION_REFUSED' : description
    })
    // 主文档只加载用户确认的地址，附属请求只允许同源只读访问。
    session.webRequest.onBeforeRequest(({ url, method, resourceType }, reply) => {
      const dest = URL.parse(url)
      const allow = dest?.origin === target.origin && dest.protocol === target.protocol &&
        !dest.username && !dest.password && ['GET', 'HEAD'].includes(method) &&
        resourceType !== 'subFrame' &&
        (resourceType !== 'mainFrame' || dest.href.split('#')[0] === target.href.split('#')[0])
      reply({ cancel: !allow })
    })
    await Promise.race([page.loadURL(target.href), interrupted])
    if (!(status >= 200 && status < 300)) throw new Error()
    // 单页应用可能在加载事件后才获取正文。最多等待约 5 秒，仍受总超时及取消约束。
    const script = { code: '(' + snapshot.toString() + ')()' }
    for (let attempt = 0; attempt < 20; attempt++) {
      await Promise.race([delay(250), interrupted])
      data = await Promise.race([page.executeJavaScriptInIsolatedWorld(1001, [script]), interrupted])
      if (redirected || !data) throw new Error()
      if (!data.loading) break
    }
  } catch (err) {
    if (signal?.aborted) throw new Error('已取消。')
    if (!err) throw new Error('网页读取超时，请稍后重试。')
    if (win.isDestroyed()) throw new Error('网页读取已中断。')
    if (redirected || (status >= 300 && status < 400)) throw new Error('已阻止网页跳转，请确认最终网址后重试。')
    if (status >= 400) throw new Error('网页返回 HTTP ' + status + '，未读取正文。')
    if (status >= 200 && status < 300) throw new Error('网页已加载，但提取可见正文失败。')
    // Chromium 的原始异常可能包含完整地址，只回显标准网络错误码。
    const code = /^(?:net::)?(ERR_[A-Z0-9_]+)$/.exec(networkError || err.code)?.[1]
    if (code === 'ERR_CONNECTION_REFUSED') throw new Error('网页连接被拒绝，请检查服务是否已启动。')
    if (code?.endsWith('TIMED_OUT')) throw new Error('网页连接超时，请稍后重试。')
    throw new Error('网页加载失败，请检查网址与网络。' + (code ? '（' + code + '）' : ''))
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', stop)
    if (!win.isDestroyed()) win.destroy()
    await Promise.allSettled([session.clearStorageData(), session.closeAllConnections()])
  }
  if (data.loading) throw new Error('等待网页正文超时，页面仍在加载或没有可见内容。')
  if (data.error) throw new Error(data.error)
  const details = data.details.replaceAll(target.href, '［本页网址］')
  const partial = data.partial
  return { details, partial, summary: '已读取单页可见内容 ' + details.length + ' 字' + (partial ? '，内容已截取。' : '。') }
}

module.exports = { readPage }
